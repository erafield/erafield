// Independent native shell. No updater, external navigation, cloud speech,
// agent launch, or renderer preload. The main entry remains quarantined.
const fs = require("node:fs");
const path = require("node:path");
const { randomUUID, createHash } = require("node:crypto");

// A missing/incorrect native icon must not quietly fall back to Electron branding.
function loadDesktopIcon(appRoot, nativeImage, channel="stable") {
  if(channel!=="stable"&&channel!=="beta") throw Error("Invalid erafield brand channel.");
  const file = channel==="beta" ? path.join(appRoot,"dist","branding","beta","erafield-beta-compact-256.png") : path.join(appRoot, "build-erafield", "icon.png");
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 1024 * 1024) throw Error("Invalid erafield application icon.");
  const bytes = fs.readFileSync(file);
  if (createHash("sha256").update(bytes).digest("hex") !== (channel==="beta"?"aa1968798799cbb854cd279d84f9f68e7d3a11e7fac4b439ff37c0986ba248c5":"8540b6ebd6a87bececa0e55d06eccf35e6c009abd1d66d71770859c4ba74a573")) throw Error("Unreviewed erafield application icon.");
  const icon = nativeImage.createFromBuffer(bytes);
  const size = icon.getSize();
  if (icon.isEmpty() || size.width !== 256 || size.height !== 256) throw Error("erafield application icon could not be decoded.");
  return icon;
}

const MODES = Object.freeze(["windowed", "maximized", "fullscreen"]);
const DISPLAY_FILE = "display-mode.json";
const alive = win => Boolean(win && !win.isDestroyed());

function regularFile(file) {
  try {
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 4096) throw new Error("Invalid display preference file.");
    return true;
  } catch (error) {
    if (error.code === "ENOENT") return false;
    throw error;
  }
}
function createDisplayMode(root, { log = () => {} } = {}) {
  if (!path.isAbsolute(root)) throw new Error("Absolute owned profile required.");
  const file = path.join(root, DISPLAY_FILE);
  let current = "windowed";
  let win;
  function read() {
    if (!regularFile(file)) return "windowed";
    const saved = JSON.parse(fs.readFileSync(file, "utf8"))?.mode;
    if (!MODES.includes(saved)) throw new Error("Invalid display preference.");
    return saved;
  }
  try { current = read(); }
  catch { log("warn", "display-mode.read", "Display preference is invalid; using windowed mode."); }
  function apply(mode) {
    if (!alive(win)) return;
    if (mode === "fullscreen") {
      win.setFullScreen(true);
      return;
    }
    if (win.isFullScreen()) win.setFullScreen(false);
    if (mode === "maximized") win.maximize();
    else if (win.isMaximized()) win.unmaximize();
  }
  const get = () => ({ supported: true, mode: alive(win)
    ? win.isFullScreen() ? "fullscreen" : win.isMaximized() ? "maximized" : "windowed"
    : current });
  return {
    attach(window) { win = window; apply(current); },
    get,
    set(mode) {
      if (!MODES.includes(mode)) throw new Error("Invalid display mode.");
      // Preserve a corrupt or linked existing preference rather than silently
      // replacing it. The live window can still change mode for this session.
      let temp;
      let ownedTemp = false;
      try {
        read();
        temp = file + "." + randomUUID() + ".tmp";
        const fd = fs.openSync(temp, "wx");
        ownedTemp = true;
        try { fs.writeFileSync(fd, JSON.stringify({ mode }) + "\n"); }
        finally { fs.closeSync(fd); }
        regularFile(file);
        fs.renameSync(temp, file);
        ownedTemp = false;
      } catch {
        log("warn", "display-mode.save", "Display preference could not be saved.");
      } finally {
        if (ownedTemp) { try { fs.unlinkSync(temp); } catch { /* leave other files alone */ } }
      }
      current = mode;
      apply(mode);
      return { supported: true, mode };
    },
  };
}

function sameOrigin(value, origin) {
  try {
    const url = new URL(value);
    return url.protocol === "http:" && url.origin === origin && !url.username && !url.password;
  } catch { return false; }
}

// The inherited microphone helper grants every non-media permission. The
// private window instead denies them all, and asks the player for audio only.
function installPrivateMicrophone(win, { origin, dialog, systemPreferences, platform = process.platform }) {
  const contents = win.webContents;
  const session = contents.session;
  let approved = false;
  let pending = false;
  let generation = 0;
  let closed = false;
  const reset = () => { approved = false; generation++; };
  const trusted = (sender, details) => !closed && alive(win) && sender === contents &&
    details?.isMainFrame === true && sameOrigin(contents.getURL(), origin) &&
    sameOrigin(details.requestingUrl, origin) &&
    (!details.securityOrigin || sameOrigin(details.securityOrigin, origin)) &&
    (!details.embeddingOrigin || sameOrigin(details.embeddingOrigin, origin));
  contents.on("did-start-navigation", (details, _url, isInPlace, isMainFrame) => {
    if ((details?.isMainFrame ?? isMainFrame) && !(details?.isSameDocument ?? isInPlace)) reset();
  });
  contents.on("render-process-gone", reset);
  win.on("closed", () => { closed = true; reset(); });
  session.setPermissionCheckHandler((sender, permission, requestingOrigin, details = {}) =>
    approved && permission === "media" && details.mediaType === "audio" &&
    sameOrigin(requestingOrigin, origin) && trusted(sender, details));
  session.setPermissionRequestHandler((sender, permission, callback, details = {}) => {
    const audio = Array.isArray(details.mediaTypes) && details.mediaTypes.length === 1 && details.mediaTypes[0] === "audio";
    if (permission !== "media" || !audio || !trusted(sender, details) || pending) {
      callback(false);
      return;
    }
    if (approved) { callback(true); return; }
    pending = true;
    const requestedGeneration = generation;
    Promise.resolve().then(async () => {
      const result = await dialog.showMessageBox(win, {
        type: "question", title: "erafield", message: "Allow the microphone for this game page?",
        detail: "For on-device speech recognition only. Camera and other permissions remain blocked.",
        buttons: ["Allow", "Deny"], defaultId: 1, cancelId: 1, noLink: true,
      });
      if (result.response !== 0 || requestedGeneration !== generation || !trusted(sender, details)) return false;
      if (platform === "darwin") {
        if (typeof systemPreferences?.askForMediaAccess !== "function") return false;
        if (systemPreferences.getMediaAccessStatus?.("microphone") !== "granted" &&
            !await systemPreferences.askForMediaAccess("microphone")) return false;
      }
      return requestedGeneration === generation && trusted(sender, details);
    }).then(allowed => {
      approved = Boolean(allowed);
      pending = false;
      callback(approved);
    }, () => {
      pending = false;
      callback(false);
    });
  });
  return () => { closed = true; reset(); };
}

function editingItems(flags = {}) {
  const items = [];
  if (flags.canUndo) items.push({ role: "undo" });
  if (flags.canRedo) items.push({ role: "redo" });
  const clipboard = [];
  if (flags.canCut) clipboard.push({ role: "cut" });
  if (flags.canCopy) clipboard.push({ role: "copy" });
  if (flags.canPaste) clipboard.push({ role: "paste" });
  if (flags.canSelectAll) clipboard.push({ role: "selectAll" });
  if (items.length && clipboard.length) items.push({ type: "separator" });
  return [...items, ...clipboard];
}
function attachEditingMenu(win, Menu) {
  win.webContents.on("context-menu", (_event, params) => {
    if (!alive(win)) return;
    const items = editingItems(params?.editFlags);
    if (items.length) Menu.buildFromTemplate(items).popup({ window: win });
  });
}

// Never automatically reload, restart the app or reopen a different origin.
// Bound manual recovery to two reloads in a rolling minute.
function attachRecovery(win, { app, dialog, log, isQuitting = () => false, now = Date.now, beforeReload = () => {} }) {
  let pending = false;
  let reloads = [];
  win.webContents.on("render-process-gone", (_event, details) => {
    const reason = String(details?.reason || "unknown");
    if (reason === "clean-exit" || isQuitting() || !alive(win) || pending) return;
    log("error", "window.pageGone", "Renderer stopped.", { reason, exitCode: details?.exitCode });
    reloads = reloads.filter(time => now() - time < 60000);
    const canReload = reloads.length < 2;
    pending = true;
    Promise.resolve().then(() => dialog.showMessageBox(win, {
      type: "error", title: "erafield",
      message: reason === "oom" ? "erafield ran out of memory." : "The game page stopped unexpectedly.",
      detail: canReload ? "Reload the local game or quit. Unsaved changes may be lost." : "Repeated renderer failures. Quit and review the local diagnostics.",
      buttons: canReload ? ["Reload", "Quit"] : ["Quit"], defaultId: canReload ? 1 : 0,
      cancelId: canReload ? 1 : 0, noLink: true,
    })).then(({ response }) => {
      if (!alive(win) || isQuitting()) return;
      if (canReload && response === 0) {
        // Register synchronously before the replacement page can run its preload.
        beforeReload();
        reloads.push(now());
        win.webContents.reload();
      } else app.quit();
    }).catch(() => { if (!isQuitting()) app.quit(); }).finally(() => { pending = false; });
  });
}

// Optional local operator preference. The default retains hardware acceleration
// and Chromium's safety limits; no arbitrary command-line switches are read.
function configureGraphics(app, root) {
  if (app.isReady()) throw new Error("Graphics must be configured before Electron ready.");
  if (!path.isAbsolute(root)) throw new Error("Absolute owned profile required.");
  const file = path.join(root, "graphics-mode.json");
  let mode = "default";
  let valid = true;
  try {
    if (regularFile(file)) {
      const value = JSON.parse(fs.readFileSync(file, "utf8"))?.mode;
      if (!["default", "software"].includes(value)) throw new Error("Invalid graphics preference.");
      mode = value;
    }
  } catch { valid = false; }
  if (mode === "software") app.disableHardwareAcceleration();
  return { mode, valid };
}

function installGpuDiagnostics(app, log) {
  // Retain Chromium's GPU blocklist and crash limit; do not force a failing
  // graphics driver to restart indefinitely. Record feature status locally.
  const report = () => {
    try {
      const status = app.getGPUFeatureStatus();
      log("info", "gpu.features", "Graphics feature status.", { webgl: status.webgl, webgl2: status.webgl2, gpu_compositing: status.gpu_compositing });
    } catch { /* diagnostics cannot prevent startup */ }
  };
  app.on("gpu-info-update", report);
  report();
  app.on("child-process-gone", (_event, details) => {
    if (details?.type === "GPU") log("warn", "gpu.processGone", "Graphics process stopped.", { reason: details.reason, exitCode: details.exitCode });
  });
}
module.exports = { loadDesktopIcon, MODES, DISPLAY_FILE, createDisplayMode, installPrivateMicrophone, editingItems, attachEditingMenu, attachRecovery, configureGraphics, installGpuDiagnostics };
