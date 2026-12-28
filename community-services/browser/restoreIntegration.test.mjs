import test from "node:test";
import assert from "node:assert/strict";
import {createHash,randomUUID} from "node:crypto";
import JSZip from "jszip";
import {createBrowserGateway,BROWSER_STAGING_ORIGIN as origin} from "./gateway.mjs";

const api = "https://api.erafield.net";
const portable = "/v1/me/cloud/portable/";
const digest = bytes => createHash("sha256").update(bytes).digest("hex");
const noStore = {headers:{"cache-control":"no-store"}};

async function savedCampaign(name, note = name) {
  const manifest = {schema:"erafield-portable-save/1",campaignId:randomUUID(),baseRevisionId:null,gameVersion:"0.2.3"};
  const data = {actions:[],advisor:[],chat:[],events:[],game:{round:3},prompts:{},world:{note}};
  const scenario = {schema:"open-historia-scenario-bundle/2",version:2,mode:"full",
    scenario:{id:"synthetic-map",name},data,assets:{}};
  const bundle = {
    schema:"open-historia-game-bundle/1",exportedAt:"2026-12-26T00:00:00Z",
    game:{name,accentColor:"",createdAt:"",features:{},description:"",eyebrow:"",
      heroSubtitle:"",heroTitle:"",subtitle:"",updatedAt:""},
    data,scenarioRef:{scenarioId:scenario.scenario.id,scenarioName:name}
  };
  const snapshots = [{id:"synthetic-checkpoint",round:2}];
  const zip = new JSZip();
  for (const [file, value] of Object.entries({
    "cloud.json":manifest,"game.json":bundle,"scenario.json":scenario,"snapshots.json":snapshots
  })) zip.file(file, JSON.stringify(value));
  const bytes = await zip.generateAsync({type:"uint8array",compression:"STORE"});
  return {bytes, expected:JSON.stringify({phase:"downloaded",value:{manifest,bundle,scenario,snapshots}})};
}

function zipResponse(body, sha256, headers = {}) {
  return new Response(body, {headers:{"content-type":"application/zip","x-content-sha256":sha256,...headers}});
}

function harness(t) {
  const users = new Map(), storage = new Map(), storageReads = [], responses = [];
  const gateway = createBrowserGateway({
    origin,gameVersion:"0.2.3",
    authFactory:() => {
      let session;
      return {
        signInWithOAuth:async ({options}) => {
          const url = new URL("https://dojiwnpjggufhpimpzmz.supabase.co/auth/v1/authorize");
          url.searchParams.set("redirect_to", options.redirectTo);
          return {data:{url:url.href}};
        },
        exchangeCodeForSession:async code => {
          session = users.get(code).session;
          return {data:{session}};
        },
        getSession:async () => ({data:{session}}),
        signOut:async () => ({})
      };
    },
    request:async req => {
      const {origin:host,pathname} = new URL(req.url);
      const token = req.headers.get("authorization")?.slice("Bearer ".length);
      const user = [...users.values()].find(user => user.session.access_token === token);
      assert.equal(host, api);
      assert.equal(req.headers.has("cookie"), false);
      assert.equal(req.redirect, "error");
      assert.ok(user);
      if (pathname === "/v1/me/session") return Response.json({
        schemaVersion:1,accountId:user.id,emailVerified:true,profileComplete:true,mfaSatisfied:true
      }, noStore);
      if (pathname === "/v1/me/profile") return Response.json({
        schemaVersion:1,phase:"complete",username:"RestoreQA"
      }, noStore);
      if (pathname === portable.slice(0, -1)) return Response.json({used:0,revisions:[]}, noStore);
      assert.ok(pathname.startsWith(portable));
      assert.equal(req.method, "GET");
      assert.equal(req.headers.get("accept"), "application/zip");
      assert.equal(req.headers.get("accept-encoding"), "identity");
      const id = pathname.slice(portable.length);
      storageReads.push({id,owner:user.id});
      const row = storage.get(id);
      if (user.id !== row?.owner) return new Response(null, {status:404});
      return row.read(req);
    }
  });
  const send = async (action, body, {cookie = "",epoch = "",signal,headers = {}} = {}) => {
    const response = await gateway(new Request(origin+"/play-services/"+action, {
      method:"POST",signal,body:JSON.stringify(body),
      headers:{origin,cookie,"x-erafield-web":"1","content-type":"application/json","x-erafield-epoch":epoch,...headers}
    }));
    if (action === "restore" && response.ok) responses.push(response);
    return response;
  };
  t.after(() => Promise.allSettled(responses.map(response => response.body?.cancel())));
  async function login() {
    const id = randomUUID();
    users.set(id, {id,session:{access_token:"test."+id+".offline",user:{id}}});
    const start = await send("login", {provider:"discord"});
    assert.equal(start.status, 200);
    const {location} = await start.json();
    const callback = new URL(new URL(location).searchParams.get("redirect_to"));
    callback.searchParams.set("code", id);
    const loggedIn = await gateway(new Request(callback, {headers:{cookie:start.headers.getSetCookie()[0].split(";")[0]}}));
    assert.equal(loggedIn.headers.get("location"), origin+"/play/#signed-in");
    const cookie = loggedIn.headers.getSetCookie()[1].split(";")[0];
    const {presentationEpoch:epoch} = await (await send("session", {}, {cookie})).json();
    assert.match(epoch, /^[a-f0-9]{32}$/);
    return {id,epoch,send:(action, body, options) => send(action, body, {cookie,epoch,...options})};
  }
  function revision(owner, bytes, read = sha256 => zipResponse(bytes, sha256)) {
    const id = randomUUID(), sha256 = digest(bytes);
    storage.set(id, {owner,read:req => read(sha256, req)});
    return {id,sha256};
  }
  return {login,revision,send,storageReads};
}

async function assertFailure(response, status, phase) {
  assert.deepEqual(await response.json(), {phase,assurance:null});
  assert.equal(response.status, status);
  assert.equal(response.headers.get("cache-control"), "no-store");
}

async function assertDownloaded(response, expected) {
  assert.equal(await response.text(), expected);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "application/json");
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  assert.equal(response.headers.get("referrer-policy"), "no-referrer");
  assert.equal(response.headers.get("set-cookie"), null);
}

function latch() {
  let open;
  const wait = new Promise(resolve => { open = resolve; });
  return {wait,open};
}

test("default gateway restores compatible JSON and isolates concurrent accounts", {timeout:15_000}, async t => {
  const f = harness(t);
  const a = await f.login(), b = await f.login();
  const first = await savedCampaign("Synthetic A \u00c9"), second = await savedCampaign("Synthetic B");
  const aRevision = f.revision(a.id, first.bytes), bRevision = f.revision(b.id, second.bytes);
  await assertFailure(await f.send("restore", aRevision), 401, "signed_out");
  await assertFailure(await a.send("restore", aRevision, {epoch:b.epoch}), 409, "session_changed");
  await assertFailure(await a.send("restore", aRevision, {headers:{origin:"https://invalid.example"}}), 403, "forbidden");
  assert.deepEqual(f.storageReads, []);
  await assertFailure(await b.send("restore", aRevision), 404, "not_found");
  await Promise.all([
    a.send("restore", aRevision).then(response => assertDownloaded(response, first.expected)),
    b.send("restore", bRevision).then(response => assertDownloaded(response, second.expected))
  ]);
  assert.deepEqual(f.storageReads[0], {id:aRevision.id,owner:b.id});
  assert.equal(f.storageReads.length, 3);
  assert.deepEqual(new Map(f.storageReads.slice(1).map(({id,owner}) => [id,owner])),
    new Map([[aRevision.id,a.id],[bRevision.id,b.id]]));
});

test("default gateway rejects malformed, mismatched and oversized restores and recovers", {timeout:15_000}, async t => {
  const f = harness(t);
  const user = await f.login();
  const valid = await savedCampaign("Synthetic"), alternate = await savedCampaign("Substituted");
  const cases = [
    f.revision(user.id, Buffer.from("not a ZIP")),
    f.revision(user.id, valid.bytes, sha256 => zipResponse(alternate.bytes, sha256)),
    f.revision(user.id, valid.bytes, () => zipResponse(valid.bytes, digest(alternate.bytes))),
    f.revision(user.id, valid.bytes, sha256 => zipResponse(valid.bytes, sha256, {"content-type":"text/plain"}))
  ];
  let canceled = 0;
  const oversized = f.revision(user.id, valid.bytes, sha256 => zipResponse(
    new ReadableStream({cancel() { canceled++; }}, {highWaterMark:0}),
    sha256, {"content-length":"50000001"}
  ));
  const chunk = new Uint8Array(1_000_000);
  const oversizedStream = f.revision(user.id, valid.bytes, sha256 => zipResponse(new ReadableStream({
    pull(controller) { controller.enqueue(chunk); },
    cancel() { canceled++; }
  }), sha256));
  await assertFailure(await user.send("restore", {...cases[0],sha256:"invalid"}), 503, "unavailable");
  assert.deepEqual(f.storageReads, []);
  for (const revision of cases) await assertFailure(await user.send("restore", revision), 422, "invalid_save");
  await assertFailure(await user.send("restore", oversized), 422, "invalid_save");
  await assertFailure(await user.send("restore", oversizedStream), 422, "invalid_save");
  assert.equal(canceled, 2);
  await assertDownloaded(await user.send("restore", f.revision(user.id, valid.bytes)), valid.expected);
});

test("two admitted restores fill capacity before storage responds", {timeout:15_000}, async t => {
  const f = harness(t);
  const a = await f.login(), b = await f.login(), c = await f.login();
  const save = await savedCampaign("Synthetic load");
  const startedA = latch(), startedB = latch(), release = latch();
  t.after(release.open);
  const hold = started => async sha256 => {
    started.open();
    await release.wait;
    return zipResponse(save.bytes, sha256);
  };
  const aRevision = f.revision(a.id, save.bytes, hold(startedA));
  const bRevision = f.revision(b.id, save.bytes, hold(startedB));
  const cRevision = f.revision(c.id, save.bytes);
  const first = a.send("restore", aRevision), second = b.send("restore", bRevision);
  try {
    await Promise.all([startedA.wait, startedB.wait]);
    await assertFailure(await c.send("restore", cRevision), 429, "busy");
    assert.deepEqual(new Set(f.storageReads.map(read => read.id)), new Set([aRevision.id,bRevision.id]));
    assert.equal(f.storageReads.length, 2);
    const history = await c.send("history", {});
    assert.equal(history.status, 200);
    assert.equal((await history.json()).phase, "history");
  } finally { release.open(); }
  await Promise.all([first,second].map(async pending => assertDownloaded(await pending, save.expected)));
  await assertDownloaded(await c.send("restore", cRevision), save.expected);
});

test("logout during storage prevents restore and frees capacity for another account", {timeout:15_000}, async t => {
  const f = harness(t);
  const user = await f.login(), next = await f.login();
  const save = await savedCampaign("Synthetic logout");
  const started = latch(), release = latch();
  t.after(release.open);
  const revision = f.revision(user.id, save.bytes, async sha256 => {
    started.open();
    await release.wait;
    return zipResponse(save.bytes, sha256);
  });
  const pending = user.send("restore", revision);
  try {
    await started.wait;
    assert.equal((await user.send("logout", {})).status, 200);
  } finally { release.open(); }
  await assertFailure(await pending, 409, "session_changed");
  await assertDownloaded(await next.send("restore", f.revision(next.id, save.bytes)), save.expected);
});

test("aborting a restore response frees its slot while another client is still reading", {timeout:15_000}, async t => {
  const f = harness(t);
  const user = await f.login(), peer = await f.login();
  const large = await savedCampaign("Synthetic slow reader", "sample".repeat(60_000));
  const small = await savedCampaign("Synthetic next");
  const a = f.revision(user.id, large.bytes), b = f.revision(peer.id, large.bytes);
  const next = f.revision(user.id, small.bytes);
  const abort = new AbortController();
  const [first,second] = await Promise.all([
    user.send("restore", a, {signal:abort.signal}),peer.send("restore", b)
  ]);
  assert.equal(first.status, 200);
  assert.equal(second.status, 200);
  await assertFailure(await user.send("restore", next), 429, "busy");
  assert.equal(f.storageReads.length, 2);
  abort.abort();
  await assert.rejects(first.text());
  await assertDownloaded(await user.send("restore", next), small.expected);
  await assertDownloaded(second, large.expected);
});

test("logout fences a restore body that already started streaming", {timeout:15_000}, async t => {
  const f = harness(t);
  const user = await f.login();
  const save = await savedCampaign("Synthetic stale stream", "sample".repeat(60_000));
  const pending = await user.send("restore", f.revision(user.id, save.bytes));
  assert.equal(pending.status, 200);
  const reader = pending.body.getReader();
  try {
    const first = await reader.read();
    assert.equal(first.done, false);
    assert.ok(first.value.byteLength > 0 && first.value.byteLength < Buffer.byteLength(save.expected));
    assert.equal((await user.send("logout", {})).status, 200);
    await assert.rejects(reader.read());
  } finally { reader.releaseLock(); }
});
