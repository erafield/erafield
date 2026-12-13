import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import boot from "../electron/erafieldDesktopBoot.cjs";
import { ORIGIN, HOST, RECORD, createPrivateNetworkPolicy, loadPrivateNetworkPolicy, installRendererNetworkPolicy } from "./erafieldNetworkPolicy.js";

const approved = (...origins) => ({ status: "approved-private-provider-origins", reviewedBy: "fixture", evidence: "synthetic only", origins });
const req = (url, resourceType = "xhr", method = "GET") => ({ url, resourceType, method });

test("private policy and boot share the same dedicated origin", () => {
  assert.equal(ORIGIN, boot.ORIGIN);
  assert.equal(HOST, new URL(boot.ORIGIN).host);
});

test("no record permits local resources but no external provider or inherited service", () => {
  const policy = createPrivateNetworkPolicy();
  for (const url of [ORIGIN, ORIGIN + "/api/games", "blob:" + ORIGIN + "/id", "data:image/png;base64,AA==", "about:blank"]) {
    assert.equal(policy.allowsRendererRequest(req(url)), true, url);
  }
  for (const url of ["https://api.example.test/v1", "http://localhost:4180", "http://127.0.0.1:3000", "https://github.com/x", "wss://relay.example.test", "file:///C:/test", "blob:https://example.test/id", "not a url"]) {
    assert.equal(policy.allowsRendererRequest(req(url)), false, url);
    assert.equal(policy.allowsProvider(url), false, url);
  }
  assert.doesNotMatch(policy.csp, /https?:|\*/);
});

test("only exact reviewed origins permit provider requests, not images or navigation", () => {
  const policy = createPrivateNetworkPolicy(approved("https://api.example.test", "http://127.0.0.1:11434"));
  for (const url of ["https://api.example.test/v1/messages?key=fixture", "http://127.0.0.1:11434/v1/models"]) {
    assert.equal(policy.allowsProvider(url, "POST"), true);
    assert.equal(policy.allowsRendererRequest(req(url, "xhr", "OPTIONS")), true);
    assert.equal(policy.allowsRendererRequest(req(url, "xhr", "POST")), true);
    assert.equal(policy.allowsRendererRequest(req(url, "image")), false);
    assert.equal(policy.allowsRendererRequest(req(url, "mainFrame")), false);
    assert.equal(policy.allowsRendererRequest(req(url, "webSocket")), false);
  }
  for (const url of ["https://api.example.test.evil.test/v1", "http://api.example.test", "https://api.example.test:8443", "https://user:pass@api.example.test/v1", "https://api.example.test/v1#fragment"]) {
    assert.equal(policy.allowsProvider(url), false, url);
    assert.equal(policy.allowsRendererRequest(req(url)), false, url);
  }
  assert.equal(policy.allowsProvider("https://api.example.test/v1", "DELETE"), false);
  assert.match(policy.csp, /connect-src 'self' blob: data: https:\/\/api\.example\.test http:\/\/127\.0\.0\.1:11434;/);
  assert.match(policy.csp, /img-src 'self' blob: data:;/);
});

test("invalid or inherited provider approvals fail closed", () => {
  for (const url of ["https://github.com", "https://raw.githubusercontent.com", "https://openhistoria.com", "https://oh-import-counter.nichojkrol.workers.dev", "https://discord.gg", "http://169.254.169.254", "http://metadata.google.internal", ORIGIN, "https://api.example.test/v1", "https://user:pass@api.example.test", "https://a;evil.test", "file:///"]) {
    assert.throws(() => createPrivateNetworkPolicy(approved(url)), undefined, url);
  }
  assert.throws(() => createPrivateNetworkPolicy({ ...approved("https://api.example.test"), evidence: "" }), /review record/);
});

test("missing record is offline; malformed, linked, nonregular and null records are not adopted", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "erafield-network-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  assert.equal(loadPrivateNetworkPolicy(dir).allowsProvider("https://api.example.test"), false);
  const file = path.join(dir, RECORD);
  for (const content of ["bad", "null", JSON.stringify({ status: "blocked" })]) {
    fs.writeFileSync(file, content);
    assert.throws(() => loadPrivateNetworkPolicy(dir));
  }
  fs.writeFileSync(file, JSON.stringify(approved("https://api.example.test")));
  assert.equal(loadPrivateNetworkPolicy(dir).allowsProvider("https://api.example.test"), true);
  fs.rmSync(file);
  fs.mkdirSync(file);
  assert.throws(() => loadPrivateNetworkPolicy(dir), /review file/);
  fs.rmdirSync(file);
  const other = path.join(dir, "other");
  fs.mkdirSync(other);
  fs.symlinkSync(other, file, process.platform === "win32" ? "junction" : "dir");
  assert.throws(() => loadPrivateNetworkPolicy(dir), /review file/);
});

test("native middleware refuses inherited services and alternate origins before routing", () => {
  const policy = createPrivateNetworkPolicy();
  const response = (pathname, { method = "GET", headers = { host: HOST }, remoteAddress = "127.0.0.1" } = {}) => {
    const out = { next: false, headers: {} };
    const res = { setHeader: (k,v) => { out.headers[k] = v; }, status: n => { out.status = n; return res; }, json: value => { out.body = value; } };
    policy.middleware({ path: pathname, method, headers, socket: { remoteAddress } }, res, () => { out.next = true; });
    return out;
  };
  for (const route of ["/api/hub/file", "/API/HUB/FILE/", "/api/music/abc", "/api/basemaps/official", "/api/basemaps/official/install", "/api/multiplayer/clock", "/api/multiplayer/engine", "/api/multiplayer/engine/open", "/engine.html", "/api/presence/inbox", "/api/agent/folder", "/api/agent/mcp", "/api/agent/requests"]) {
    assert.equal(response(route).status, 503, route);
  }
  assert.equal(response("/api/server/network", { method: "POST" }).status, 503);
  for (const route of ["/api/games", "/api/runtime/json/world", "/api/hub/cache", "/api/music", "/api/basemaps", "/api/basemaps/tiled", "/api/server/network", "/api/ai/relay", "/api/app-update"]) {
    assert.equal(response(route).next, true, route);
  }
  assert.equal(response("/api/games", { headers: { host: "localhost:4180" } }).status, 403);
  assert.equal(response("/api/games", { headers: { host: HOST, origin: "http://127.0.0.1:3000" } }).status, 403);
  assert.equal(response("/api/games", { headers: { host: HOST, "sec-fetch-site": "cross-site" } }).status, 403);
  assert.equal(response("/api/games", { remoteAddress: "192.168.1.1" }).status, 403);
  assert.equal(response("/api/games", { headers: { host: HOST, origin: ORIGIN, "sec-fetch-site": "same-origin" } }).next, true);
  assert.equal(response("/").headers["Content-Security-Policy"], policy.csp);
});

test("session listener uses the same policy for each request and refuses a redirected destination", () => {
  let listener;
  const policy = createPrivateNetworkPolicy(approved("https://api.example.test"));
  installRendererNetworkPolicy({ webRequest: { onBeforeRequest: fn => { listener = fn; } } }, policy);
  const decide = details => { let result; listener(details, value => { result = value; }); return result; };
  assert.deepEqual(decide(req(ORIGIN + "/index.html", "mainFrame")), { cancel: false });
  assert.deepEqual(decide(req("https://api.example.test/v1", "xhr", "POST")), { cancel: false });
  assert.deepEqual(decide(req("https://unapproved.example.test/v1", "xhr", "POST")), { cancel: true });
});

test("actual native server uses the middleware before routes, and guards provider transport and inherited fetch", () => {
  const server = fs.readFileSync(new URL("./server.js", import.meta.url), "utf8");
  const main = fs.readFileSync(new URL("../electron/erafieldDesktopRuntime.cjs", import.meta.url), "utf8");
  const middleware = server.indexOf("app.use(erafieldNetworkPolicy.middleware)");
  const route = server.indexOf('app.get("/api/ui-settings"');
  assert.ok(middleware >= 0 && route > middleware);
  assert.ok(server.includes('process.env.OH_CHANNEL === "erafield"'));
  const approval = server.indexOf("!erafieldNetworkPolicy.allowsProvider(target, method)");
  const transport = server.indexOf("relayTransport(target).request");
  assert.ok(approval >= 0 && transport > approval);
  assert.ok(server.includes("if (PRIVATE_ERAFIELD) return appUpdateReply(res);"));
  assert.ok(server.includes("const ALLOW_REMOTE_RELAY = !PRIVATE_ERAFIELD &&"));
  assert.ok(server.includes("let RELAY_FOR_LAN = !PRIVATE_ERAFIELD &&"));
  assert.match(server, /const fetchHubHop = async \(url, signal\) => \{\s*if \(PRIVATE_ERAFIELD\) throw/);
  assert.match(server, /PRIVATE_ERAFIELD \? \{ enabled: false \} : \{\}/);
  assert.match(main, /networkPolicy = erafieldNetworkPolicy;/);
  assert.match(main, /installRendererNetworkPolicy\(win\.webContents\.session, networkPolicy\)/);
});

test("configured local provider mode is not a QA trial and supports arbitrary compatible HTTP(S) endpoints", t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),"ef-configured-provider-"));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const file=path.join(dir,RECORD);fs.writeFileSync(file,"old expired or malformed QA record");
 const p=loadPrivateNetworkPolicy(dir,{configuredProviders:true});
 assert.equal(p.configuredProviders,true);assert.equal(p.providerAcceptance,null);
 for(const url of ["https://api.openai.com/v1/responses","https://api.anthropic.com/v1/messages","https://generativelanguage.googleapis.com/v1beta/models/gemini:generateContent","https://ollama.com/v1/chat/completions","https://api.commandcode.ai/provider/v1/chat/completions","https://openrouter.ai/api/v1/chat/completions","https://custom.example.test:8443/models","http://127.0.0.1:11434/v1/chat/completions","http://192.168.1.25:1234/v1/models"]){
   for(const method of ["GET","POST"]) assert.equal(p.allowsProvider(url,method),true,url);
   assert.equal(p.allowsRendererRequest(req(url)),false,url);
 }
 for(const url of ["http://169.254.169.254/latest/meta-data/","http://metadata.google.internal","http://[fd00:ec2::254]/","https://user:pass@custom.example.test/","https://custom.example.test/#fragment","file:///C:/test","http://localhost:4180/api/games","https://openhistoria.com/api/agent"]) assert.equal(p.allowsProvider(url),false,url);
 assert.equal(p.allowsProvider("https://custom.example.test","DELETE"),false);
 assert.equal(p.blockedRoute("/api/agent/requests","POST"),true);
 assert.equal(fs.readFileSync(file,"utf8"),"old expired or malformed QA record");
 assert.throws(()=>loadPrivateNetworkPolicy(dir));
 assert.doesNotMatch(p.csp,/https?:|\*/);
});
