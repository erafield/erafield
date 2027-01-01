// Public, immutable artwork only. Never persist membership, staff views or permissions.
const valid = image => typeof image === "string" && image.length <= 12288 &&
  /^iVBORw0KGgo[A-Za-z0-9+/]+={0,2}$/.test(image);

let database;
function openArtStore() {
  if (!globalThis.indexedDB) return Promise.resolve(null);
  return database ??= new Promise(resolve => {
    const req = indexedDB.open("erafield-badge-art", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("images",{autoIncrement:true}).createIndex("id","id",{unique:true});
    req.onerror = req.onblocked = () => resolve(null);
    req.onsuccess = () => {
      req.result.onversionchange = () => {req.result.close(); database = null;};
      resolve(req.result);
    };
  });
}
async function stored(id) {
  const db = await openArtStore();
  if (!db) return;
  return new Promise(resolve => {
    const req = db.transaction("images").objectStore("images").index("id").get(id);
    req.onerror = () => resolve(null);
    req.onsuccess = () => resolve(req.result?.image);
  });
}
async function persist(id,image) {
  const db = await openArtStore();
  if (!db) return;
  const store = db.transaction("images","readwrite").objectStore("images");
  store.add({id,image});
  const req = store.getAllKeys();
  req.onsuccess = () => req.result.slice(0,-96).forEach(key => store.delete(key));
}

// One outstanding artwork read at a time. Yield between icons so that an
// interaction on a busy directory page doesn't queue behind the whole page.
export function makeBadgeCache(read = stored, save = persist) {
  const images = new Map(), pending = new Map(), catalogs = new Map();
  let tail = Promise.resolve();
  function fetchOnce(key,load) {
    if (!pending.has(key)) pending.set(key,load().finally(() => pending.delete(key)));
    return pending.get(key);
  }
  return {
    catalog(call,revision) {
      if (catalogs.has(revision)) return Promise.resolve(catalogs.get(revision));
      return fetchOnce("catalog/"+revision, async () => {
        const reply = await call({operation:"badgeCatalog",manage:false});
        if (!reply.ok) return reply;
        const {revision:actual,items} = reply.value;
        const result = {ok:true,value:items};
        catalogs.set(actual,result);
        if (catalogs.size > 3) catalogs.delete(catalogs.keys().next().value);
        return result;
      });
    },
    image(call,id) {
      if (images.has(id)) return Promise.resolve(images.get(id));
      return fetchOnce("image/"+id,async () => {
        let image;
        // A blocked or suspended IndexedDB must not prevent an icon from
        // loading. A late cache hit can safely lose to the immutable source.
        let timer;
        try {
          image = await Promise.race([read(id),new Promise(resolve => {timer = setTimeout(resolve,200);})]);
        } catch { /* Storage may be disabled. */ }
        finally {clearTimeout(timer);}
        if (!valid(image)) {
          const fetch = async () => {
            await new Promise(resolve => setTimeout(resolve,0));
            const reply = await call({operation:"badgeArt",artId:id});
            return reply.ok && reply.value.image;
          };
          const request = tail.then(fetch);
          tail = request.catch(() => null);
          image = await request;
          if (!valid(image)) return null;
          void Promise.resolve().then(() => save(id,image)).catch(() => {});
        }
        images.set(id,image);
        if (images.size > 64) images.delete(images.keys().next().value);
        return image;
      });
    }
  };
}

export const communityBadgeCache = makeBadgeCache();
