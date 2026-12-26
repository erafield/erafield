// Local engineering launcher. Never included in the release package file plan.
const { app, dialog } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { pathToFileURL } = require("node:url");
const { admitEngineering, SEEDS } = require("./gate.cjs");
const sha = b => createHash("sha256").update(b).digest("hex");

function refuse(error) {
  dialog.showErrorBox("erafield local engineering", String(error?.message || error));
  app.exit(1);
}
try {
  const admission = admitEngineering({launcherDirectory:__dirname,executable:process.execPath,physical:require("original-fs")});
  const { candidate, record } = admission;
  // Confirm the ordinary release entry remains fail-closed in this exact archive.
  let quarantined = false;
  try { require(path.join(candidate,"electron/erafieldDesktopGate.cjs")).assertDesktopBootAllowed(); }
  catch (error) { quarantined = /erafield desktop boot is quarantined/.test(error.message); }
  if (!quarantined || JSON.parse(fs.readFileSync(path.join(candidate,"electron/erafield-desktop-geography.json"),"utf8")).status !== "blocked") throw Error("Normal release quarantine is not intact.");
  app.setPath("appData", admission.appData);
  // Offline lane only. No provider, external agent or browser background traffic
  // is authorized. These Chromium controls complement the application policy,
  // not a claim of OS/process sandboxing.
  for (const name of ["disable-background-networking","disable-component-update","disable-sync","no-pings"]) app.commandLine.appendSwitch(name);
  app.commandLine.appendSwitch("host-resolver-rules","MAP * ~NOTFOUND, EXCLUDE 127.0.0.1");
  app.commandLine.appendSwitch("proxy-server","http://127.0.0.1:1");
  app.commandLine.appendSwitch("proxy-bypass-list","127.0.0.1");
  app.commandLine.appendSwitch("force-webrtc-ip-handling-policy","disable_non_proxied_udp");
  // The trusted local launcher is explicitly offline at the Node transport
  // boundary as well. The native HTTP listener and renderer loopback are retained.
  const fail = () => { throw Error("Outbound transport refused in offline engineering build."); };
  const net = require("node:net"), http = require("node:http"), https = require("node:https"), dgram = require("node:dgram"), cp = require("node:child_process");
  globalThis.fetch = fail; net.Socket.prototype.connect = fail;
  http.request = fail; http.get = fail; https.request = fail; https.get = fail; dgram.createSocket = fail;
  for (const key of ["spawn","spawnSync","exec","execFile","execSync","execFileSync","fork"]) cp[key] = fail;
  require("node:module").syncBuiltinESMExports();
  const imp = relative => import(pathToFileURL(path.join(candidate,relative)).href);
  const verifyGeography = async paths => {
    if (path.relative(paths.root,admission.profile) !== "") throw Error("Engineering profile changed.");
    const {verifyDesktopAssetsAsync,REQUIRED_SEEDS} = await imp("scripts/erafield-desktop-assets.mjs");
    if (JSON.stringify(REQUIRED_SEEDS) !== JSON.stringify(SEEDS)) throw Error("Engineering seed contract mismatch.");
    const manifestBytes = fs.readFileSync(path.join(candidate,"scripts/map-assets.json"));
    if (sha(manifestBytes) !== record.manifestSha256) throw Error("Engineering map manifest mismatch.");
    for (const p of SEEDS) if (sha(fs.readFileSync(path.join(candidate,p))) !== record.seedSha256[p]) throw Error("Engineering seed mismatch: "+p);
    await verifyDesktopAssetsAsync({root:paths.root,manifest:JSON.parse(manifestBytes)});
  };
  const { runDesktop } = require(path.join(candidate,"electron/erafieldDesktopRuntime.cjs"));
  void runDesktop({verifyGeography}).catch(refuse);
} catch (error) { refuse(error); }
