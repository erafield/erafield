import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { build } from "esbuild";
import { createFrameReader, encodeFrame, OP_FRAME, OP_HANDSHAKE, RETRY_MS } from "./discordPresence.js";
import {
  createDesktopPresence, desktopActivity, desktopStatus,
  installDiscordPresence, PRESENCE_CHANNEL, ERAFIELD_DISCORD_ID
} from "./erafieldDiscordPresence.js";
import { createPrivateNetworkPolicy } from "./erafieldNetworkPolicy.js";
import { requiredPayloadSourcePaths } from "../scripts/erafield-payload-stage.mjs";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const root = fileURLToPath(new URL("../", import.meta.url));
const read = file => readFileSync(new URL("../" + file, import.meta.url), "utf8");
const flush = () => new Promise(resolve => setImmediate(resolve));
const game = { scene: "game", player: "Latvia", scenario: "Modern Day", date: "1 January 2016", gameId: "private save" };
const fixture = { ...game, party: { token: "secret" }, account: "username", details: "do not show", buttons: ["fake"], assets: {} };

test("only fixed links, erafield branding and display fields reach Discord", () => {
  const p = desktopStatus(JSON.stringify(fixture));
  const activity = desktopActivity(p, { startedAt: 12345000 });
  assert.equal(activity.details, "Playing as Latvia");
  assert.equal(activity.state, "Modern Day · 1 January 2016");
  assert.equal(activity.timestamps.start, 12345);
  assert.equal(activity.assets.large_text, "erafield");
  assert.ok(activity.assets.large_image.includes(ERAFIELD_DISCORD_ID));
  assert.deepEqual(activity.buttons.map(b=>b.url), ["https://erafield.net/","https://discord.com/invite/fwAy3sdKQy"]);
  assert.doesNotMatch(JSON.stringify(activity), /username|private save|secret|do not show|party|fake|historia/i);
  const hostile = desktopStatus(JSON.stringify({ ...game, player: "La\n tvia", scenario: "🗺".repeat(90), date: "x".repeat(40) }));
  assert.equal(hostile.player, "La tvia");
  assert.ok(desktopActivity(hostile).state.length <= 128);
  for (const body of [null, {}, "null", "broken", "x".repeat(2049), '{"scene":"none"}', '{"scene":"constructor"}']) {
    assert.equal(desktopStatus(body), null);
  }
  assert.equal(desktopActivity(null), null);
});

test("menus, Community and each editor discard campaign and draft names", () => {
  for (const [scene, details] of Object.entries({
    menu: "In the main menu", community: "Browsing Community scenarios",
    "scenario-editor": "In Scenario Editor", "map-editor": "In Map Editor", "flag-editor": "Designing a flag"
  })) {
    const status = desktopStatus(JSON.stringify({...fixture, scene}));
    assert.deepEqual(status, { scene });
    assert.equal(desktopActivity(status).details, details);
    assert.equal(desktopActivity(status).state, undefined);
  }
});

test("only the top game frame can set status, with immediate and repeatable teardown", () => {
  const ipcMain = new EventEmitter(), webContents = new EventEmitter();
  const origin = "http://127.0.0.1:4180";
  const event = { sender: webContents, senderFrame: webContents.mainFrame = { url: origin + "/" } };
  webContents.isDestroyed = () => false;
  const seen = [];
  const dispose = installDiscordPresence({ ipcMain, webContents, origin, create: () => ({
    update: p => seen.push(p.scene), stop: () => seen.push("clear")
  }) });
  const send = (e=event, body=JSON.stringify(fixture)) => ipcMain.emit(PRESENCE_CHANNEL,e,body);
  send({...event,sender:{}});
  send({...event,senderFrame:{url:origin}});
  webContents.mainFrame.url="https://invalid.example";
  send();
  webContents.mainFrame.url=origin;
  send(event,null);
  assert.deepEqual(seen,[]);
  send();
  send(event,'{"scene":"none"}');
  send();
  webContents.emit("did-start-navigation", {}, origin, false, true);
  send();
  webContents.emit("render-process-gone");
  send();
  webContents.emit("destroyed");
  send();
  dispose();
  assert.deepEqual(seen,["game","clear","game","clear","game","clear","game","clear"]);
  assert.equal(ipcMain.listenerCount(PRESENCE_CHANNEL),0);
});

function socketFixture() {
  const socket = new EventEmitter(), frames = [];
  socket.write = createFrameReader((op,payload)=>frames.push([op,payload]));
  socket.destroy = () => {socket.destroyed=true; socket.emit("close");};
  const ready = () => socket.emit("data",encodeFrame(OP_FRAME,{evt:"READY"}));
  return {socket,frames,ready};
}

test("Discord unavailable, reconnect, no subscriptions, immediate opt-out during rate limit", async t => {
  const first = socketFixture(), second = socketFixture(), timers = new Map();
  let attempts = 0, clock = 100000;
  const client = createDesktopPresence({now:()=>clock,paths:()=>["fake"], connect:async()=>{
    if(++attempts === 1) throw Error("offline");
    return attempts===2 ? first.socket : second.socket;
  }, setTimer:(fn,ms)=>{timers.set(ms,fn);return ms;}, clearTimer:id=>timers.delete(id)});
  t.after(()=>client.stop());
  client.update(game);
  await flush();
  timers.get(RETRY_MS)();
  await flush();
  first.ready();
  await flush();
  assert.deepEqual(first.frames[0], [OP_HANDSHAKE, { v: 1, client_id: "1581976095941722296" }]);
  assert.deepEqual(first.frames.slice(1).map(f=>f[1].cmd),["SET_ACTIVITY"]);
  first.socket.emit("data",encodeFrame(OP_FRAME,{evt:"ACTIVITY_JOIN",data:{secret:"oh1-"+"x".repeat(105)}}));
  assert.deepEqual(client.takeInbox(),{join:null,requests:[]});
  first.socket.destroy();
  clock += RETRY_MS;
  timers.get(RETRY_MS)();
  await flush();
  second.ready();
  await flush();
  assert.equal(second.frames[1][1].args.activity.details,"Playing as Latvia");
  client.update({scene:"menu"});
  client.stop();
  assert.equal(second.frames.at(-1)[1].args.activity,null);
  assert.equal(client.connected,false);
  assert.ok(second.socket.destroyed);
});

test("an opt-out during the handshake cannot publish a stale activity", async () => {
  const {socket,frames,ready}=socketFixture();
  const client=createDesktopPresence({paths:()=>["fake"],connect:async()=>socket});
  client.update(game);
  await flush();
  client.stop();
  ready();
  await flush();
  assert.equal(frames.length,1);
  assert.ok(socket.destroyed);
  assert.equal(client.connected,false);
});

test("sandboxed preload requires the capability and fresh consent, even for an old imported preference", () => {
  function load(flags,main=true){
    const store=new Map([["privacy_discord_presence","1"]]), exposed={}, sent=[];
    const api={contextBridge:{exposeInMainWorld:(k,v)=>{exposed[k]=v;}},ipcRenderer:{send:(...a)=>sent.push(a)}};
    vm.runInNewContext(read("electron/erafieldAccountStatusPreload.cjs"),{
      require:()=>api, process:{isMainFrame:main,argv:flags}, localStorage:{getItem:k=>store.get(k)}
    });
    return {store,exposed,sent};
  }
  assert.equal(load([]).exposed.erafieldDiscordPresence,undefined);
  assert.deepEqual(Object.keys(load(["--erafield-presence"],false).exposed),[]);
  const {store,exposed,sent}=load(["--erafield-presence-only"]);
  assert.deepEqual(Object.keys(exposed),["erafieldDiscordPresence"]);
  assert.deepEqual(Object.keys(exposed.erafieldDiscordPresence),["update"]);
  const body=JSON.stringify(game);
  exposed.erafieldDiscordPresence.update(body);
  store.set("erafield_discord_presence_v1","1");
  exposed.erafieldDiscordPresence.update(body);
  exposed.erafieldDiscordPresence.update("x".repeat(2049));
  assert.deepEqual(sent,[[PRESENCE_CHANNEL,null],[PRESENCE_CHANNEL,body],[PRESENCE_CHANNEL,null]]);
  assert.ok(load(["--erafield-presence"]).exposed.erafieldAccountStatus);
});

test("desktop and web build flags keep activity separate from invites and do not inherit consent", async () => {
  for (const desktop of [false,true]) {
    const active = desktop ? "VITE_ERAFIELD_PRIVATE_DESKTOP" : "VITE_ERAFIELD_PRIVATE_WEB";
    const {outputFiles} = await build({absWorkingDir:root, stdin: {
      contents:'export * from "./src/runtime/discordPresence.js";export {MAP_SETTING_KEYS} from "./src/runtime/mapSettings.js";',
      resolveDir:root
    },platform:"node",bundle:true,format:"cjs",write:false,packages:"external",
    define:{"import.meta.env":JSON.stringify({[active]:"1"})}});
    const module={exports:{}}, store=new Map([["privacy_discord_presence","1"]]);
    const env={module,require:createRequire(import.meta.url),process,console,setTimeout,clearTimeout,window:{},
      localStorage:{getItem:k=>store.get(k)}};
    vm.runInNewContext(outputFiles[0].text,env);
    const api=module.exports;
    assert.equal(api.discordStatusAvailable(),false);
    env.window.erafieldDiscordPresence={update(){}};
    assert.equal(api.discordStatusAvailable(),desktop);
    assert.equal(api.presenceAvailable(),false);
    assert.equal(api.presenceAllowed(),false);
    assert.equal(api.MAP_SETTING_KEYS.discordPresence,"erafield_discord_presence_v1");
    store.set(api.MAP_SETTING_KEYS.discordPresence,"1");
    assert.equal(api.presenceAllowed(),true);
    assert.equal(api.withParty(game,{token:"secret"}).party,undefined);
    const release=api.registerEditorPresence("community"), close=api.registerEditorPresence("flag-editor");
    assert.equal(api.readEditorPresence(),"flag-editor");
    close();
    assert.equal(api.readEditorPresence(),"community");
    release();
    assert.equal(api.readEditorPresence(),null);
  }
});

test("desktop payload carries the bridge and keeps inherited routes blocked", () => {
  const sources=requiredPayloadSourcePaths(root);
  for (const file of ["server/erafieldDiscordPresence.js","server/discordPresence.js","electron/erafieldAccountStatusPreload.cjs"]) assert.ok(sources.has(file),file);
  assert.ok(!sources.has("server/erafieldDiscordPresence.test.js"));
  const policy=createPrivateNetworkPolicy();
  for (const path of ["/api/presence","/api/presence/inbox","/api/presence/answer","/api/multiplayer"]) assert.ok(policy.blockedRoute(path,"POST"));
});
