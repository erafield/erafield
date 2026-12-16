// Verify generated loading artwork before building either renderer.
import fs from "node:fs";
import path from "node:path";
import {createHash} from "node:crypto";
import {fileURLToPath} from "node:url";
const sha=b=>createHash("sha256").update(b).digest("hex");
export function verifyLoadingCoverageCache(root=path.resolve(fileURLToPath(new URL("../",import.meta.url)))){
 const dir=path.join(root,"src/Game/Map/vnext"),read=p=>fs.readFileSync(p),m=JSON.parse(read(path.join(dir,"coverage-cache-manifest.json")));
 const fail=reason=>{throw Error("Loading coverage cache: "+reason+"; regenerate with scripts/compile-loading-coverage-cache.mjs");};
 if(m.source?.version!==1||m.source?.sha256!=="65edff4d8e29fcc069c6759e1880cfaa13fffd7e1147265efbc09f81cfeb4a2b"||m.source?.bytes!==70146036||m.source?.regions!==6623)fail("unknown source");
 const required=["src/Game/Map/vnext/campaignCoveragePreview.js","src/Game/Map/vnext/campaignAtlasProjection.js","src/Game/Map/vnext/polityBoundariesWorker.js","src/runtime/ownerNames.js","src/runtime/generated/countryNames.js"];
 if(Object.keys(m.pins??{}).length!==required.length)fail("incomplete algorithm pins");
 for(const p of required)if(sha(read(path.join(root,p)))!==m.pins[p])fail("stale algorithm "+p);
 if(!Array.isArray(m.assets)||!m.assets.length||m.assets.length>1000)fail("asset count");
 const names=new Set(),keys=new Set();let total=0;
 for(const a of m.assets){
  const k=JSON.stringify([a.owner,a.width,a.height]);
  if(typeof a.owner!=="string"||!a.owner||!Number.isInteger(a.width)||!Number.isInteger(a.height)||a.width<1||a.width>2560||a.height<1||a.height>1440||a.width*a.height>3600000||
    !Number.isInteger(a.bytes)||a.bytes<1||a.bytes>1024*1024||!Number.isInteger(a.decodedBytes)||a.decodedBytes<1||a.decodedBytes>4*1024*1024||
    !/^[a-f0-9]{64}$/.test(a.sha256)||a.file!==a.sha256+".bin"||names.has(a.file)||keys.has(k))fail("invalid or duplicate entry");
  names.add(a.file);keys.add(k);const file=path.join(dir,"coverage-cache-data",a.file),st=fs.lstatSync(file);
  if(!st.isFile()||st.isSymbolicLink()||st.size!==a.bytes||sha(read(file))!==a.sha256)fail("asset mismatch "+a.file);
  total+=a.bytes;if(total>64*1024*1024)fail("storage budget");
 }
 const dataDir=path.join(dir,"coverage-cache-data");
 if(fs.lstatSync(dataDir).isSymbolicLink()||fs.readdirSync(dataDir).some(n=>!names.has(n)))fail("unexpected cache file");
 const expected="/* Generated from the local authored map. See coverage-cache-manifest.json. */\nexport const CACHE_SOURCE=Object.freeze("+JSON.stringify(m.source)+");\nexport const COVERAGE_ASSETS=Object.freeze([\n"+m.assets.map(a=>"{..."+JSON.stringify(a)+",url:new URL("+JSON.stringify("./coverage-cache-data/"+a.file+"?no-inline")+",import.meta.url).href}").join(",\n")+"\n]);\n";
 if(read(path.join(dir,"coverageCacheManifest.js")).toString("utf8")!==expected)fail("runtime index differs from manifest");
 return {assets:m.assets.length,bytes:total};
}
