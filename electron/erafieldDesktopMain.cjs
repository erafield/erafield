// Candidate independent entrypoint. PACKAGE-1 will select this entrypoint
// only after desktop runtime and geography acceptance. The hard gate remains.
require("./erafieldDesktopGate.cjs").assertDesktopBootAllowed();

const { app, BrowserWindow, dialog } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { startDesktop } = require("./erafieldDesktopBoot.cjs");
const { attachZoomKeys } = require("./zoomKeys.cjs");

const appRoot = path.join(__dirname, "..");
let networkPolicy;
let installRendererNetworkPolicy;
const showFatal = error => dialog.showErrorBox("erafield could not start", String(error?.message || error));

function createWindow(origin) {
  if (!networkPolicy || !installRendererNetworkPolicy) throw new Error("Private network policy is missing.");
  const win = new BrowserWindow({
    title: "erafield", width: 1440, height: 900, minWidth: 1024, minHeight: 640,
    autoHideMenuBar: true, show: false, backgroundColor: "#162c32",
    webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true, spellcheck: false },
  });
  try {
    installRendererNetworkPolicy(win.webContents.session, networkPolicy);
  } catch (error) {
    win.destroy();
    throw error;
  }
  attachZoomKeys(win.webContents);
  // No OS external-link dispatch in the private candidate.
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  const allowNavigation = (event, url) => {
    try { if (new URL(url).origin === origin) return; } catch { /* deny */ }
    event.preventDefault();
  };
  win.webContents.on("will-navigate", allowNavigation);
  win.webContents.on("will-redirect", allowNavigation);
  win.webContents.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  win.webContents.session.setPermissionCheckHandler(() => false);
  return win;
}

try {
  void startDesktop({
    app,
    verifyGeography: async paths => {
      const { verifyDesktopGeography } = await import("./erafieldDesktopGeography.mjs");
      verifyDesktopGeography({ appRoot, profileRoot: paths.root });
      const index = fs.statSync(path.join(appRoot, "dist", "index.html"));
      if (!index.isFile() || index.size === 0) throw new Error("Compiled game is missing.");
    },
    startServer: async (_paths, onFatal) => {
      // The native server's EADDRINUSE handler reports via this callback.
      // Set before import; orchestration handles an early failure once.
      globalThis.__ohFatal = onFatal;
      ({ installRendererNetworkPolicy } = await import("../server/erafieldNetworkPolicy.js"));
      const { httpServer, erafieldNetworkPolicy } = await import(pathToFileURL(path.join(appRoot, "server", "server.js")).href);
      networkPolicy = erafieldNetworkPolicy;
      return httpServer;
    },
    createWindow,
    onFatal: showFatal,
  });
} catch (error) {
  showFatal(error);
  app.quit();
}
