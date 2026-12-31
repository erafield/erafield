// Run with ERAFIELD_COMMUNITY_CHROME pointing to Chromium for the interactive check.
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {mkdtempSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath, pathToFileURL} from "node:url";
import test from "node:test";
import {build} from "esbuild";

const chrome = process.env.ERAFIELD_COMMUNITY_CHROME;
const root = fileURLToPath(new URL("../../../", import.meta.url));
const entry = `
import {createRoot} from "react-dom/client";
import {CommunityAccess} from "./src/Game/GameUI/ErafieldCommunityAdministration.jsx";
import {OrdinaryWorkshopStudio} from "./src/Game/GameUI/ErafieldOrdinaryWorkshopStudio.jsx";
import {createErafieldEventAssuranceController} from "./src/runtime/erafieldAccountController.js";
import {registerNativeWorkshopPresentation} from "./src/runtime/erafieldNativeWorkshopPresentation.js";

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const check = (value, label) => { if (!value) throw Error(label); };
const view = {
  phase: "verified", assurance: {emailVerified: true, profileComplete: true, mfaSatisfied: false, username: "FixturePlayer"},
  displayName: "FixturePlayer", persistence: "remembered", activity: "idle",
  presentationEpoch: "1".repeat(32), securityEpoch: "2".repeat(32),
};
const read = async () => ({sequence: 1, view});
const controller = createErafieldEventAssuranceController({read, verify: read, subscribeSessionChange: () => () => {}});
let release, requests = 0, pendingReads = 0;
const held = new Promise(resolve => { release = resolve; });
window.ordinary = {pending: async () => {
  pendingReads++;
  await wait(15);
  return {phase: "available", operations: []};
}};
const row = {scenarioId: "11111111-1111-4111-8111-111111111111", versionId: "22222222-2222-4222-8222-222222222222",
  ordinal: 1, title: "Test world", visibility: "published", visibilityRevision: "1", distributable: true};
async function action(input) {
  if (input.operation === "community" && input.payload.operation === "self") {
    await held;
    return {phase: "accepted", value: {role: "member", accountId: "33333333-3333-4333-8333-333333333333"}};
  }
  check(input.operation === "ownPublications", "unexpected operation");
  requests++;
  await wait(30);
  if (requests === 1) return {phase: "busy"};
  if (requests === 2 || requests === 4) return {phase: "unavailable"};
  if (requests === 5) return {phase: "accepted", value: {items: [], next: null}};
  return {phase: "accepted", value: {items: [row], next: null}};
}
const button = text => Array.from(document.querySelectorAll("button")).find(x => x.textContent === text);
async function exercise() {
  await wait(5);
  const api = registerNativeWorkshopPresentation({controller, desktop: true, currentOrigin: "http://127.0.0.1:4180",
    workshop: {action, reviews: async () => ({phase: "unavailable"})}});
  createRoot(document.querySelector("main")).render(
    <CommunityAccess controller={controller}><OrdinaryWorkshopStudio controller={controller}/></CommunityAccess>
  );
  await wait(250);
  check(api.getSnapshot().busy && pendingReads === 1 && requests === 0, "unfinished uploads checked independently");
  check(!api.getPublicationSnapshot().error && !document.body.innerText.includes("Could not load"), "false failure during account check");
  release();
  await wait(250);
  check(requests === 1 && button("Try again"), "one initial request with explicit recovery");
  check(!document.body.innerText.includes("Your next world awaits"), "failure mistaken for empty list");
  button("Try again").click();
  await wait(250);
  check(requests === 2 && button("Try again"), "duplicate read after failed retry");
  button("Try again").click();
  await wait(250);
  check(requests === 3 && button("Update") && !button("Update").disabled && !button("Try again"), "update unavailable after recovery");
  check(button("Edit listing") && button("Version history"), "missing creator controls");
  button("Refresh publications").click();
  await wait(250);
  check(requests === 4 && button("Try again") && !button("Update"), "failed refresh was replayed or left stale controls");
  button("Try again").click();
  await wait(250);
  check(requests === 5 && document.body.innerText.includes("Your next world awaits"), "valid empty page missing");
  document.body.dataset.result = "pass";
}
exercise().catch(error => { document.body.dataset.result = error.message; });
`;

async function fixture() {
  const bundle = await build({
    stdin: {contents: entry, resolveDir: root, loader: "jsx"}, bundle: true, write: false,
    jsx: "automatic", loader: {".js":"jsx", ".css":"empty"}, define: {"import.meta.env":"{}", "process.env.NODE_ENV":'"production"'},
    plugins: [{name:"offline-workshop", setup(builder) {
      builder.onLoad({filter: /erafieldOrdinaryWorkshop\.js$/}, () => ({
        contents: "export const ordinaryWorkshopBridge = () => window.ordinary;"
      }));
    }}],
  });
  return `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'"><main></main><script>` +
    bundle.outputFiles[0].text.replaceAll("</script", "<\\/script") + "</script>";
}

test("bundle the desktop creator list with isolated Workshop fixtures", async () => {
  assert.match(await fixture(), /Your worlds/);
});

test("Your worlds waits for Community and sends one listing request per retry", {skip: !chrome}, async () => {
  const dir = mkdtempSync(join(tmpdir(), "erafield-creator-"));
  try {
    const file = join(dir, "index.html");
    writeFileSync(file, await fixture());
    const run = spawnSync(chrome, ["--headless=new", "--no-first-run", "--disable-background-networking",
      "--disable-sync", "--disable-extensions", "--disable-gpu", "--user-data-dir=" + join(dir, "profile"),
      "--virtual-time-budget=6000", "--dump-dom", pathToFileURL(file).href],
      {windowsHide:true, encoding:"utf8", timeout:25000, maxBuffer:16000000});
    assert.equal(run.status, 0, run.error?.message || run.stderr?.slice(-500));
    assert.equal(run.stdout.match(/<body data-result="([^"]*)"/)?.[1], "pass");
  } finally { rmSync(dir, {recursive:true, force:true, maxRetries:3}); }
});
