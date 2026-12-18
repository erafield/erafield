// Deliberate, isolated native HTTP acceptance; not an Electron launch or
// permission to remove quarantine. The normal source checkout cannot run it.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { once } from "node:events";
import test from "node:test";
import profile from "../electron/erafieldDesktopProfile.cjs";
import gate from "../electron/erafieldDesktopGate.cjs";
import { verifyPrivateRenderer } from "../electron/erafieldRendererIdentity.mjs";
import { verifyDesktopAssets, REQUIRED_SEEDS } from "../scripts/erafield-desktop-assets.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const read = file => JSON.parse(fs.readFileSync(file, "utf8"));
const enabled = process.env.ERAFIELD_RUNTIME_QA === "1";
const origin = "http://127.0.0.1:4180";
const childCode = String.raw`
import net from "node:net";
import http from "node:http";
import https from "node:https";
import dgram from "node:dgram";
import cp from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
import { once } from "node:events";
let attempts = 0;
const deny = () => { attempts++; throw Error("Outbound transport forbidden during native QA"); };
globalThis.fetch = deny;
net.Socket.prototype.connect = deny;
http.request = deny; http.get = deny;
https.request = deny; https.get = deny;
dgram.createSocket = deny;
cp.spawn = deny; cp.spawnSync = deny; cp.exec = deny; cp.execFile = deny;
cp.execSync = deny; cp.execFileSync = deny; cp.fork = deny;
syncBuiltinESMExports();
if (!process.send || process.env.OH_CHANNEL !== "erafield" ||
    process.env.OH_HOST !== "127.0.0.1" || process.env.PORT !== "4180") throw Error("Not a disposable QA process");
const { httpServer } = await import("./server/server.js");
if (!httpServer.listening) await once(httpServer,"listening");
process.send({ address: httpServer.address() });
process.on("message", msg => {
  if (msg !== "stop") return;
  httpServer.closeAllConnections();
  httpServer.close(() => process.send({ attempts }, () => process.exit(attempts ? 1 : 0)));
});
`;

function waitMessage(child, timeout = 20000) {
  return new Promise((resolve,reject) => {
    const timer = setTimeout(()=>finish(new Error("Native QA child response timeout")),timeout);
    const message = value => finish(null,value);
    const exit = code => finish(new Error("Native QA child exited before response: "+code));
    const error = value => finish(value);
    function finish(err,value) {
      clearTimeout(timer);
      child.off("message",message);child.off("exit",exit);child.off("error",error);
      if (err) reject(err); else resolve(value);
    }
    child.once("message",message);child.once("exit",exit);child.once("error",error);
  });
}
async function startNative(t, env) {
  const child = spawn(process.execPath, ["--input-type=module","-e",childCode], {
    cwd: root, env, stdio: ["ignore","pipe","pipe","ipc"], windowsHide:true,
  });
  const exited=once(child,"exit");
  t.after(async()=>{if(child.exitCode===null&&child.signalCode===null){child.kill();await exited;}});
  child.stdout.on("data",b=>process.stdout.write(b));
  child.stderr.on("data",b=>process.stderr.write(b));
  const ready=await waitMessage(child);
  assert.deepEqual(ready.address,{address:"127.0.0.1",family:"IPv4",port:4180});
  return async()=>{
    const reply=waitMessage(child);
    child.send("stop");
    assert.deepEqual(await reply,{attempts:0});
    assert.deepEqual(await exited,[0,null]);
  };
}
async function request(relative, status=200, options={}) {
  assert.ok(relative.startsWith("/")&&!relative.startsWith("//"));
  const res=await fetch(origin+relative,{redirect:"error",signal:AbortSignal.timeout(20000),...options});
  const body=Buffer.from(await res.arrayBuffer());
  assert.equal(res.status,status,relative+": "+body.toString("utf8").slice(0,350));
  return {res,body,json:()=>JSON.parse(body)};
}
const write = (method, body, headers={}) => ({method,headers:{"Content-Type":"application/json",...headers},body:JSON.stringify(body)});

test("normal desktop launch remains quarantined",()=>{
  assert.throws(()=>gate.assertDesktopBootAllowed(),/quarantined/);
});

test("isolated native HTTP: real maps, denied services, campaign creation and process-restart persistence", {
  skip: enabled ? false : "requires explicitly staged local runtime QA inputs",
  timeout: 120000,
}, async t=>{
  const marker=read(path.join(root,"erafield-runtime-qa.json"));
  assert.equal(marker.purpose,"native-http-qa-only");
  assert.match(marker.sourceHead,/^[a-f0-9]{40}$/);
  assert.equal(fs.realpathSync(root),path.resolve(root));
  assert.equal(marker.runtimeAccepted,false);
  assert.ok(!fs.existsSync(path.join(root,"server/data")));
  verifyPrivateRenderer(path.join(root,"dist/index.html"),"desktop");
  const manifestBytes=fs.readFileSync(path.join(root,"scripts/map-assets.json"));
  assert.equal(sha(manifestBytes),marker.manifestSha256);
  const manifest=JSON.parse(manifestBytes);
  for(const p of REQUIRED_SEEDS) assert.equal(sha(fs.readFileSync(path.join(root,p))),marker.seedSha256[p],p);
  const mapRoot=fs.realpathSync(marker.mapRoot);
  assert.ok(path.isAbsolute(mapRoot));
  verifyDesktopAssets({root:mapRoot,manifest});
  const appData=fs.mkdtempSync(path.join(path.dirname(root),"disposable-profile-"));
  const paths=profile.ensureOwnedProfile(appData);
  for(const a of manifest.assets){
    const dst=path.join(paths.root,a.path);
    fs.mkdirSync(path.dirname(dst),{recursive:true});
    fs.copyFileSync(path.join(mapRoot,a.path),dst,fs.constants.COPYFILE_EXCL);
  }
  verifyDesktopAssets({root:paths.root,manifest});
  const env={};
  for(const key of ["SystemRoot","WINDIR","PATH"]) if(process.env[key])env[key]=process.env[key];
  Object.assign(env,{TEMP:appData,TMP:appData,HOME:appData,USERPROFILE:appData,APPDATA:appData,LOCALAPPDATA:appData});
  profile.prepareDesktopProfile({isReady:()=>false,getPath:key=>{assert.equal(key,"appData");return appData;},setName:()=>{},setPath:()=>{},setAppUserModelId:()=>{}},{env});
  let stop=await startNative(t,env);
  const landing=await request("/");
  const channel=read(path.join(root,"package.json")).erafieldChannel;
  assert.ok(channel==="beta" || channel==="stable");
  const title=channel==="beta" ? "erafield Beta" : "erafield";
  assert.equal(landing.body.toString().match(/<title>([^<]+)<\/title>/)?.[1],title);
  assert.ok(landing.body.toString().includes(`name="erafield-release-channel" content="${channel}"`));
  assert.match(landing.body.toString(),/erafield-private-renderer/);
  assert.match(landing.res.headers.get("content-security-policy"),/connect-src 'self' blob: data:;/);
  assert.equal(landing.res.headers.get("x-robots-tag"),"noindex, nofollow");
  const flag=await request("/flags/fr.svg");
  assert.match(flag.res.headers.get("content-type"),/^image\/svg\+xml/);
  assert.match(flag.body.toString(),/<svg\b/);
  const relief=await request("/offline-relief/0/0/0.jpg");
  assert.match(relief.res.headers.get("content-type"),/^image\/jpeg/);
  assert.deepEqual([...relief.body.subarray(0,2)],[255,216]);
  await request("/flags/nonexistent-qa.svg",404);
  await request("/offline-relief/0/7/7.jpg",404);
  assert.ok((await request("/flags/README.md")).body.length);
  assert.ok((await request("/offline-relief/SOURCE.txt")).body.length);
  const gemini=await request("/brands/gemini.png");
  assert.match(gemini.res.headers.get("content-type"),/^image\/png/);
  assert.equal(gemini.body.subarray(0,8).toString("hex"),"89504e470d0a1a0a");
  const commandcode=await request("/brands/commandcode.svg");
  assert.match(commandcode.res.headers.get("content-type"),/^image\/svg\+xml/);
  assert.match(commandcode.body.toString(),/^<svg\b/);
  assert.ok((await request("/brands/README.md")).body.length);
  await request("/brands/missing-qa.png",404);
  assert.deepEqual((await request("/api/app-kind")).json(),{app:"uncounted"});
  assert.equal((await request("/api/app-update")).json().autoUpdate,false);
  const network=(await request("/api/server/network")).json();
  assert.equal(network.host,"127.0.0.1");assert.equal(network.lanEnabled,false);assert.equal(network.lockedByEnv,true);
  for(const route of ["/api/hub/file","/api/music/test","/api/basemaps/official","/api/multiplayer/clock","/api/agent/folder","/engine.html","/api/presence/inbox"]) await request(route,503);
  await request("/api/server/network",503,write("POST",{lanAccess:true}));
  await request("/api/library",403,{headers:{Origin:"http://127.0.0.1:3000"}});
  await request("/api/ai/relay",403,write("POST",{url:"https://api.example.test/v1",method:"POST",payload:{}}));
  const catalog=(await request("/api/scenarios")).json();
  assert.deepEqual(catalog.scenarios.map(s=>s.id),["default"]);
  for(const [key,file] of [["regionsGeojson","regions.geojson"],["citiesGeojson","cities.geojson"]]){
    const result=await request("/api/scenarios/default/assets/"+key);
    assert.equal(sha(result.body),marker.seedSha256["server/seed/default/"+file]);
  }
  const earlier=await request("/api/runtime/earlier-maps/fault-lines-2014-v1");
  assert.equal(sha(earlier.body),marker.seedSha256["server/seed/earlier/fault-lines-2014-v1.geojson"]);
  await request("/api/runtime/earlier-maps/default",404);
  for(const key of ["regions","countries","cities"]){
    const result=await request("/api/runtime/pmtiles/"+key,206,{headers:{Range:"bytes=0-126"}});
    assert.deepEqual(result.body,fs.readFileSync(path.join(paths.assets,key+".pmtiles")).subarray(0,127));
  }
  const before=(await request("/api/games")).json().games.map(g=>g.id);
  await request("/api/games",400,write("POST",{id:"invalid-currency",scenarioId:"default",gamePatch:{economicDisplayCurrency:"JPY"}}));
  assert.deepEqual((await request("/api/games")).json().games.map(g=>g.id),before);
  const created=(await request("/api/games",201,write("POST",{
    id:"erafield-qa",name:"QA only",scenarioId:"default",setActive:true,
    gamePatch:{country:"French Republic",difficulty:"hard",economicDisplayCurrency:"EUR"},
  }))).json();
  const id=created.game.id;
  const detail=(await request("/api/games/"+id)).json();
  assert.equal(detail.data.game.country,"French Republic");
  assert.equal(detail.data.game.gameDate,"2026-01-01");
  assert.equal(detail.data.game.difficulty,"hard");
  assert.equal(detail.data.game.economicDisplayCurrency,"EUR");
  await request("/api/games/"+id,200,write("PUT",{name:"QA persisted",gamePatch:{economicDisplayCurrency:"GBP",round:1}}));
  // Deterministic transport/persistence replay, NOT an AI-generated game turn.
  const keys=["actions","chat","events","game","colors","world"];
  const readGeneration=async()=>Object.fromEntries(await Promise.all(keys.map(async key=>[key,(await request("/api/runtime/json/"+key)).json()])));
  // The inherited empty event seed is {}. The renderer normalizes it before
  // committing a turn. Initialize that same empty array through native HTTP.
  const seededEvents=(await request("/api/runtime/json/events")).json();
  if (!Array.isArray(seededEvents)) {
    assert.deepEqual(seededEvents,{});
    await request("/api/runtime/json/events",200,write("PUT",[]));
  }
  const base=await readGeneration();
  // This exact historical seed contains both a canonical Cape Verde color and
  // a Cabo Verde alias. Native whole-turn writes resolve both to Cape Verde.
  // Validate the one expected alias collapse, not an arbitrary normalized diff.
  const canonicalBase=structuredClone(base);
  if (Object.hasOwn(base.colors,"Cabo Verde")) {
    assert.ok(base.world.polityOverrides["Cape Verde"].aliases.includes("Cabo Verde"));
    assert.deepEqual(base.colors["Cape Verde"],[155,115,120]);
    delete canonicalBase.colors["Cabo Verde"];
  }
  assert.ok(Array.isArray(base.events));
  assert.equal(base.game.round,1);
  const stamp={country:base.game.country,revision:0,round:1,gameDate:base.game.gameDate};
  const snapshot={id:"qa-restore",campaignId:id,round:1,fromDate:"2026-01-01",toDate:"2026-02-01",capturedAt:new Date().toISOString(),state:base};
  await request("/api/games/"+id+"/snapshots",200,write("PUT",[snapshot]));
  const turn={...base,game:{...base.game,round:2,gameDate:"2026-02-01"},events:[...base.events,{id:"qa-deterministic-event",date:"2026-02-01",title:"QA deterministic replay",description:"Transport acceptance only."}],expectedGameId:id,expectedTurnActor:stamp};
  await request("/api/runtime/turn-commit",400,write("PUT",{...turn,expectedGameId:"wrong-campaign"}));
  assert.deepEqual(await readGeneration(),base);
  const committed=(await request("/api/runtime/turn-commit",200,write("PUT",turn))).json();
  assert.ok(committed.transactionId);
  assert.deepEqual(committed.assets,{...canonicalBase,game:turn.game,events:turn.events});
  assert.deepEqual(await readGeneration(),committed.assets);
  await request("/api/runtime/turn-commit",400,write("PUT",turn));
  assert.deepEqual(await readGeneration(),committed.assets);
  assert.equal(fs.existsSync(path.join(paths.data,"games",id,"storage","turn-commit-journal.json")),false);
  await stop();
  stop=await startNative(t,env);
  const persisted=(await request("/api/games/"+id)).json();
  assert.equal(persisted.game.name,"QA persisted");
  assert.equal(persisted.data.game.economicDisplayCurrency,"GBP");
  assert.equal(persisted.data.game.country,"French Republic");
  assert.equal(persisted.data.game.gameDate,"2026-02-01");
  assert.equal(persisted.data.game.round,2);
  assert.deepEqual(await readGeneration(),committed.assets);
  const library=(await request("/api/library")).json();
  assert.equal(library.activeGameId,id);
  const restoredPoint=(await request("/api/runtime/snapshots/qa-restore")).json();
  assert.deepEqual(restoredPoint.state,base);
  const restored=(await request("/api/runtime/turn-commit",200,write("PUT",{
    ...restoredPoint.state,expectedGameId:id,expectedRestoreActor:{...stamp,round:2,gameDate:"2026-02-01"},
  }))).json();
  assert.ok(restored.transactionId);
  assert.deepEqual(restored.assets,canonicalBase);
  assert.deepEqual(await readGeneration(),canonicalBase);
  await request("/api/games/"+id+"/snapshots",200,write("PUT",[]));
  await request("/api/runtime/snapshots/qa-restore",404);
  await stop();
  stop=await startNative(t,env);
  assert.deepEqual(await readGeneration(),canonicalBase);
  assert.deepEqual((await request("/api/games/"+id+"/snapshots")).json(),[]);
  await stop();
  verifyDesktopAssets({root:paths.root,manifest});
  console.log("Native QA profile retained: "+paths.root);
});
