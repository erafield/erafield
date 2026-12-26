import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { availableSharedCountries, sharedReadyAdmitted, createSharedRequestLatch } from "./sharedPresentation.js";

test("the country picker preserves host names and excludes all held seats, even AI-manned ones", () => {
  const lobby = {
    countries: ["France", "Latvia", "Spain", "Japan", "Japan"],
    seats: [{country:"France",held:true,status:"human"},{country:"Latvia",held:true,status:"ai"},{country:"Spain",held:false,status:"ai"}],
  };
  assert.deepEqual(availableSharedCountries(lobby), ["Spain","Japan"]);
  assert.deepEqual(availableSharedCountries(null), []);
  assert.deepEqual(availableSharedCountries({...lobby,seats:[...lobby.seats,{country:"Japan",held:true,status:"away"}]}), ["Spain"]);
  assert.equal(lobby.countries.length, 5);
});

test("ready cannot be sent by watching, disconnected, held, resolving or retrying clients", () => {
  const base={round:{phase:"planning",round:3},me:"France"};
  assert.equal(sharedReadyAdmitted(base), true);
  assert.equal(sharedReadyAdmitted({...base,round:{phase:"countdown",round:3}}), true);
  for(const patch of [{me:""},{watching:"France"},{cutOff:"Reconnecting"},{pending:true},{round:{phase:"resolving"}},{round:{phase:"revealing"}},{round:{phase:"planning",failed:2}},{round:{phase:"countdown",failed:2}},{round:null}])
    assert.equal(sharedReadyAdmitted({...base,...patch}), false, JSON.stringify(patch));
});

test("in-flight request latch suppresses duplicate clicks until native ack, refusal or rejection", async () => {
  const latch=createSharedRequestLatch(),states=[];
  let resolve,calls=0;
  const first=latch.run(()=>{calls++;return new Promise(done=>{resolve=done;});},value=>states.push(value));
  assert.equal(latch.pending,true);
  assert.equal(await latch.run(()=>{calls++;}),null);
  assert.equal(calls,1);
  resolve({ok:false,error:"The host refused."});
  assert.deepEqual(await first,{ok:false,error:"The host refused."});
  assert.deepEqual(states,[true,false]);
  assert.equal(latch.pending,false);
  await assert.rejects(latch.run(async()=>{throw Error("transport failure");}),/transport failure/);
  assert.equal(latch.pending,false);
  assert.deepEqual(await latch.run(async()=>({ok:true})),{ok:true});
});

test("the private build's existing app, client, engine and server gates remain authoritative", () => {
  const read=p=>fs.readFileSync(new URL(p,import.meta.url),"utf8");
  assert.match(read("../../App.jsx"),/!PRIVATE_BUILD && <Suspense fallback=\{null\}>\s*<SharedGameOverlay/);
  assert.match(read("../../runtime/privateBuild.js"),/if \(PRIVATE_BUILD\) throw new Error\(MULTIPLAYER_UNAVAILABLE\)/);
  assert.match(read("../host/engineMain.js"),/if \(!PRIVATE_BUILD\) boot\(\)/);
  assert.match(read("../client/remoteRuntime.js"),/if \(PRIVATE_BUILD \|\| installed/);
  assert.match(read("../../../server/erafieldNetworkPolicy.js"),/under\("\/api\/multiplayer"\)/);
  const overlay=read("./SharedGameOverlay.jsx");
  assert.match(overlay,/sharedReadyAdmitted\(\{ round, me, watching, cutOff, pending: readyPending \}\)/);
  assert.match(overlay,/const ready = Boolean\(me && round\?\.ready\?\.includes\(me\)\)/);
  assert.match(overlay,/const admitted = free\.includes\(choice\) \? choice : ""/);
  assert.match(overlay,/shared\.role === "host" && shared\.token \? <HostInviteCredential key=\{shared\.token\}/);
  assert.match(overlay,/revealed \? <code data-no-translate="">\{token\}<\/code> : <span>Invite hidden<\/span>/);
  assert.match(overlay,/settings\.payment === "cycle" && <p className="ef-shared-trust">\{PAYER_SEES_AND_CHANGES\}/);
});
