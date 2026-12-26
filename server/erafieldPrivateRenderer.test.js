import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import test from "node:test";
import { build, loadConfigFromFile } from "vite";
import { privateRendererKind, stampPrivateRendererHtml, verifyPrivateRenderer } from "../electron/erafieldRendererIdentity.mjs";
import { isPrivateBuild } from "../src/runtime/privateBuild.js";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const configPath = path.join(ROOT, "vite.config.ts");
const plain = '<html><head></head><body></body></html>';

test("only explicit private renderer build selections are recognized", () => {
  assert.equal(privateRendererKind("erafield-desktop"), "desktop");
  assert.equal(privateRendererKind("web", { VITE_ERAFIELD_PRIVATE_WEB: "1" }), "web");
  for (const mode of ["production", "development", "android", "web"]) {
    assert.equal(privateRendererKind(mode, { VITE_ERAFIELD_PRIVATE_WEB: "0", VITE_ERAFIELD_PRIVATE_DESKTOP: "1" }), "");
  }
  assert.equal(isPrivateBuild({ VITE_ERAFIELD_PRIVATE_DESKTOP: true }), true);
  assert.equal(isPrivateBuild({ VITE_ERAFIELD_PRIVATE_WEB: "1" }), true);
  assert.equal(isPrivateBuild({ VITE_ERAFIELD_PRIVATE_WEB: "0" }), false);
  assert.equal(isPrivateBuild(), false);
});

test("private renderer verifier refuses legacy, opposite-mode, duplicate and missing builds", t => {
  const dir = fs.mkdtempSync(path.join(ROOT, "node_modules", ".erafield-identity-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const index = path.join(dir, "index.html");
  assert.throws(() => verifyPrivateRenderer(index, "desktop"));
  for (const html of [plain, stampPrivateRendererHtml(plain, "web"), stampPrivateRendererHtml(plain, "desktop").repeat(2)]) {
    fs.writeFileSync(index, html);
    assert.throws(() => verifyPrivateRenderer(index, "desktop"), /identity/);
  }
  fs.writeFileSync(index, stampPrivateRendererHtml(plain, "desktop"));
  assert.doesNotThrow(() => verifyPrivateRenderer(index, "desktop"));
  assert.throws(() => verifyPrivateRenderer(index, "web"), /identity/);
  assert.throws(() => stampPrivateRendererHtml(stampPrivateRendererHtml(plain, "desktop"), "desktop"));
});

async function configOf(mode, webFlag) {
  const previous = process.env.VITE_ERAFIELD_PRIVATE_WEB;
  try {
    process.env.VITE_ERAFIELD_PRIVATE_WEB = webFlag;
    const loaded = await loadConfigFromFile({ command: "build", mode }, configPath, ROOT, "silent");
    assert.ok(loaded?.config);
    return loaded.config;
  } finally {
    if (previous === undefined) delete process.env.VITE_ERAFIELD_PRIVATE_WEB;
    else process.env.VITE_ERAFIELD_PRIVATE_WEB = previous;
  }
}

test("only browser builds resolve Workshop and cloud imports into the browser library", async () => {
  for (const [mode, web] of [["erafield-desktop", false], ["web", true]]) {
    const config = await configOf(mode, "1");
    // Record imports at resolution time, before later tree shaking can hide
    // a dependency on generated browser files absent in clean desktop builds.
    const requests = new Set();
    const input = ["src/Game/GameUI/ErafieldConnectedContent.jsx", "src/runtime/web/browserBackups.js"];
    await build({
      root: ROOT, mode, configFile: false, publicDir: false, logLevel: "silent",
      define: config.define,
      build: { write: false, rollupOptions: {
        input: input.map(p => path.join(ROOT, p)),
        preserveEntrySignatures: "strict",
        external(id, importer) {
          if (!importer) return false;
          requests.add(id);
          return true;
        },
      }},
    });
    for (const name of ["browserWorlds.js", "libraryStore.js"]) {
      assert.equal([...requests].some(id => id.endsWith("/" + name)), web, mode + " " + name);
    }
  }
});

test("actual Vite configuration keeps private build flags separate from inherited modes", async () => {
  for (const [mode, flag, desktop, web] of [
    ["erafield-desktop", "1", true, false],
    ["web", "1", false, true],
    ["web", "0", false, false],
    ["android", "1", false, false],
    ["production", "1", false, false],
  ]) {
    const config = await configOf(mode, flag);
    assert.equal(config.define["import.meta.env.VITE_ERAFIELD_PRIVATE_DESKTOP"], JSON.stringify(desktop));
    assert.equal(config.define["import.meta.env.VITE_ERAFIELD_PRIVATE_WEB"], JSON.stringify(web));
    const version=JSON.parse(config.define["import.meta.env.VITE_ERAFIELD_BUILD_IDENTITY"]);
    if(desktop||web){assert.equal(version.gameVersion,JSON.parse(fs.readFileSync(path.join(ROOT,"package.json"))).version);assert.equal(version.platform,desktop?"desktop":"web");}else assert.equal(version,null);
  }
});

// Compile the actual transport and hub modules with Vite's real private build
// defines, without copying public assets, compiling the game or opening a server.
for (const [mode, kind] of [["erafield-desktop", "desktop"], ["web", "web"]]) {
  test(`compiled private ${kind} refuses inherited transport before constructors or fetch`, async t => {
    const previous = process.env.VITE_ERAFIELD_PRIVATE_WEB;
    process.env.VITE_ERAFIELD_PRIVATE_WEB = "1";
    t.after(() => {
      if (previous === undefined) delete process.env.VITE_ERAFIELD_PRIVATE_WEB;
      else process.env.VITE_ERAFIELD_PRIVATE_WEB = previous;
    });
    // Keep ../../src rooted in this checkout and the concurrent payload audit
    // free of temporary directories under server/.
    const dir = fs.mkdtempSync(path.join(ROOT, "tools", ".erafield-renderer-"));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const config = await configOf(mode, "1");
    const plugin = config.plugins.find(p => p.name === "erafield-private-renderer-identity");
    assert.ok(plugin);
    fs.writeFileSync(path.join(dir, "index.html"), '<html><head></head><body><script type="module" src="/fixture.js"></script></body></html>');
    fs.writeFileSync(path.join(dir, "fixture.js"), [
      'import { PRIVATE_BUILD } from "../../src/runtime/privateBuild.js";',
      'import { createPeer, probeNetwork } from "../../src/multiplayer/transport/peer.js";',
      'import { createNostrChannel } from "../../src/multiplayer/signaling/nostr.js";',
      'import { configuredServer, listPublicRooms } from "../../src/multiplayer/signaling/publicServers.js";',
      'import { readSignalingClock } from "../../src/multiplayer/client/clock.js";',
      'import { fetchHubIndex, fetchHubFile, fetchHubRelease, hubFileAddress } from "../../src/runtime/hubFiles.js";',
      'import { fetchHubPages } from "../../src/runtime/hubIssues.js";',
      'import { fetchHubMusic, knownHubMusic, playableAddressOf } from "../../src/runtime/hubMusic.js";',
      'import { countHubImport, fetchImportCounts, installCountKey } from "../../src/runtime/hubImportCount.js";',
      'import { createAgentClient, readAgentFolder, openAgentFolder } from "../../src/Game/AI/agentConnection.js";',
      'import { providerOptionsFor, entryServesCall } from "../../src/Game/AI/providerConfig.js";',
      'import { speechEngineFor, downloadSpeechModel, startSpeech, SPEECH_ENGINES } from "../../src/runtime/speechInput.js";',
      'globalThis.__erafieldRendererFixture = { PRIVATE_BUILD, createPeer, probeNetwork, createNostrChannel, configuredServer, listPublicRooms, readSignalingClock, fetchHubIndex, fetchHubFile, fetchHubRelease, hubFileAddress, fetchHubPages, fetchHubMusic, knownHubMusic, playableAddressOf, countHubImport, fetchImportCounts, installCountKey, createAgentClient, readAgentFolder, openAgentFolder, providerOptionsFor, entryServesCall, speechEngineFor, downloadSpeechModel, startSpeech, SPEECH_ENGINES };',
    ].join("\n"));
    const result = await build({
      root: dir, configFile: false, publicDir: false, mode, logLevel: "silent",
      define: config.define, plugins: [plugin],
      build: { write: false, modulePreload: false, minify: false,
        // The private-mode refusal tests must never load the speech worker.
        // Its full production compilation is a separate acceptance check.
        rollupOptions: { input: path.join(dir, "index.html"), external: id => id === "./speechOnDevice.js", output: { inlineDynamicImports: true } } },
    });
    const output = result.output;
    const html = output.find(part => part.fileName === "index.html");
    assert.ok(html);
    fs.writeFileSync(path.join(dir, "index.html"), html.source);
    const identity=JSON.parse(config.define["import.meta.env.VITE_ERAFIELD_BUILD_IDENTITY"]);
    verifyPrivateRenderer(path.join(dir, "index.html"), kind, identity.gameVersion, identity.channel);
    const manifest=output.find(part=>part.fileName==="assets/erafield-build.json");
    assert.deepEqual(JSON.parse(manifest.source),identity);
    const chunks = output.filter(part => part.type === "chunk");
    assert.equal(chunks.length, 1);
    const compiled = path.join(dir, "fixture.mjs");
    fs.writeFileSync(compiled, chunks[0].code);
    let touches = 0;
    const forbidden = () => { touches++; throw new Error("Unexpected external transport"); };
    t.mock.method(globalThis, "fetch", forbidden);
    class Transport { constructor() { forbidden(); } }
    t.after(() => { delete globalThis.__erafieldRendererFixture; });
    await import(pathToFileURL(compiled).href);
    const f = globalThis.__erafieldRendererFixture;
    assert.equal(f.PRIVATE_BUILD, true);
    assert.equal(await f.probeNetwork({ RTCPeerConnectionImpl: Transport }), "unknown");
    assert.throws(() => f.createPeer({ RTCPeerConnectionImpl: Transport }), /Multiplayer is unavailable/);
    assert.throws(() => f.createNostrChannel({ WebSocketImpl: Transport }), /Multiplayer is unavailable/);
    assert.equal(f.configuredServer({ getItem: forbidden }), "");
    assert.match((await f.listPublicRooms({ server: "https://example.test", fetchImpl: forbidden })).error, /Multiplayer is unavailable/);
    assert.deepEqual(await f.readSignalingClock({ fetchImpl: forbidden }), { offsetMs: 0, source: "" });
    assert.equal((await f.fetchHubIndex({ force: true })).unread, true);
    await assert.rejects(f.fetchHubFile("https://example.test"), /Community services are unavailable/);
    await assert.rejects(f.fetchHubRelease("https://example.test"), /Community services are unavailable/);
    await assert.rejects(f.fetchHubPages("https://example.test"), /Community services are unavailable/);
    assert.equal(f.hubFileAddress("https://example.test", {}), "");
    assert.equal(f.playableAddressOf({ file: "https://example.test" }, {}), "");
    assert.equal(f.knownHubMusic(), null);
    assert.equal((await f.fetchHubMusic({ force: true })).listed, false);
    assert.equal(await f.countHubImport(123), null);
    assert.equal(await f.fetchImportCounts({ force: true }), null);
    assert.equal(await f.installCountKey(), null);
    const agent = f.createAgentClient({ fetch: forbidden });
    await agent.dropStaleSkips();
    await assert.rejects(agent.call("fixture", []), /Agent connections are unavailable/);
    await assert.rejects(f.readAgentFolder(), /Agent connections are unavailable/);
    assert.equal(await f.openAgentFolder(), false);
    assert.equal(f.providerOptionsFor({ localServer: true }).some(option => option.value === "agent"), false);
    assert.equal(f.entryServesCall({ provider: "agent" }, { agentKind: "advisor" }), false);
    assert.equal(f.entryServesCall({ provider: "gemini" }), true);
    for (const engine of [f.SPEECH_ENGINES.SYSTEM, f.SPEECH_ENGINES.BROWSER, f.SPEECH_ENGINES.ANDROID]) {
      const errors = [];
      const finals = [];
      const turn = f.startSpeech({ engine, language: "en", onError: error => errors.push(error.code), onFinal: (...args) => finals.push(args) });
      assert.deepEqual(errors, ["failed"]);
      assert.deepEqual(finals, [["", { send: false }]]);
      turn.stop();
    }
    await assert.rejects(f.downloadSpeechModel(f.SPEECH_ENGINES.WHISPER), { code: "private-model" });
    assert.equal(touches, 0);
  });
}

test("private renderer startup and shared game entrypoints enforce capability before network or state changes", () => {
  const read = relative => fs.readFileSync(path.join(ROOT, relative), "utf8");
  const shared = read("src/multiplayer/client/sharedGame.js");
  assert.match(shared, /export const hostSharedGame = async [^\n]+\n {2}assertMultiplayerAvailable\(\);/);
  assert.match(shared, /export const joinSharedGame = async [^\n]+\n {2}assertMultiplayerAvailable\(\);/);
  assert.match(shared, /export const resumeHosting = async [^\n]+\n {2}if \(PRIVATE_BUILD\) return false;/);
  const remote = read("src/multiplayer/client/remoteRuntime.js");
  assert.match(remote, /export const installRemoteRuntime = [^\n]+\n {2}if \(PRIVATE_BUILD \|\| installed/);
  assert.match(remote, /export const startRemoteRuntime = [^\n]+\n {2}assertMultiplayerAvailable\(\);/);
  assert.match(read("src/multiplayer/host/engineMain.js"), /if \(!PRIVATE_BUILD\) boot\(\)/);
  assert.match(read("src/App.jsx"), /const resumeHostingIfAny = \(\) => \{\n {2}if \(PRIVATE_BUILD\) return;/);
  assert.match(read("src/main.jsx"), /if \(import\.meta\.env\.VITE_OH_NATIVE \|\| PRIVATE_BUILD\) return;/);
  assert.match(read("electron/erafieldDesktopRuntime.cjs"), /verifyPrivateRenderer\(path\.join\(appRoot, "dist", "index\.html"\), "desktop"\)/);
  assert.match(read("scripts/erafield-web-preview.mjs"), /verifyPrivateRenderer\(path\.join\(out, "play", "index\.html"\), "web"\)/);
});
