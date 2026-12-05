// Shared actual desktop runtime. Call only from an admitted entrypoint.
function runDesktop({ verifyGeography } = {}) {
  const { app, BrowserWindow, dialog, Menu, systemPreferences, nativeImage } = require("electron");

  const path = require("node:path");
  const { pathToFileURL } = require("node:url");
  const { startDesktop } = require("./erafieldDesktopBoot.cjs");
  const { attachZoomKeys } = require("./zoomKeys.cjs");
  const { loadDesktopIcon, createDisplayMode, installPrivateMicrophone, attachEditingMenu, attachRecovery, configureGraphics, installGpuDiagnostics } = require("./erafieldDesktopShell.cjs");

  const appRoot = path.join(__dirname, "..");
  let networkPolicy;
  let installRendererNetworkPolicy;
  let log = () => {};
  let displayMode;
  let graphics;
  let revokeMicrophone;
  let quitting = false;
  const showFatal = error => {
    log("error", "main.bootFailed", String(error?.message || error));
    dialog.showErrorBox("erafield could not start", String(error?.message || error));
  };
  app.on("before-quit", () => {
    quitting = true;
    revokeMicrophone?.();
    if (globalThis.__ohDisplayMode === displayMode) delete globalThis.__ohDisplayMode;
  });

  function createWindow(origin) {
    if (!networkPolicy || !installRendererNetworkPolicy) throw new Error("Private network policy is missing.");
    const win = new BrowserWindow({
      title: "erafield", width: 1440, height: 900, minWidth: 1024, minHeight: 640,
      autoHideMenuBar: true, show: false, paintWhenInitiallyHidden: false, backgroundColor: "#101D20",
      icon: loadDesktopIcon(appRoot, nativeImage),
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
      try {
        const target = new URL(url);
        if (target.protocol === "http:" && target.origin === origin && !target.username && !target.password) return;
      } catch { /* deny */ }
      event.preventDefault();
    };
    win.webContents.on("will-navigate", allowNavigation);
    win.webContents.on("will-redirect", allowNavigation);
    try {
      revokeMicrophone = installPrivateMicrophone(win, { origin, dialog, systemPreferences });
      attachEditingMenu(win, Menu);
      attachRecovery(win, { app, dialog, log, isQuitting: () => quitting });
      displayMode.attach(win);
      win.once("show", () => log("info", "window.shown", "Private game window shown.", displayMode.get()));
      return win;
    } catch (error) {
      revokeMicrophone?.();
      win.destroy();
      throw error;
    }
  }

  try {
    return startDesktop({
      app,
      configureBeforeReady: paths => { graphics = configureGraphics(app, paths.root); },
      prepareShell: async paths => {
        // The profile and environment have already been selected and locked.
        const { appendLog } = await import("../server/logStore.js");
        if (quitting) return;
        log = (level, event, message, data) => appendLog({ level, source: "main", event, message, data });
        // Monitor without replacing Node's default fatal-exception behavior.
        process.on("uncaughtExceptionMonitor", error => log("error", "main.uncaughtException", String(error?.message || error), { stack: error?.stack }));
        log("info", "main.start", "Independent desktop startup.");
        log(graphics.valid ? "info" : "warn", "gpu.mode", "Graphics preference selected.", graphics);
        displayMode = createDisplayMode(paths.root, { log });
        globalThis.__ohDisplayMode = displayMode;
        installGpuDiagnostics(app, log);
      },
      verifyGeography: async paths => {
        if (verifyGeography) await verifyGeography(paths);
        else {
          const { verifyDesktopGeography } = await import("./erafieldDesktopGeography.mjs");
          verifyDesktopGeography({ appRoot, profileRoot: paths.root });
        }
        const { verifyPrivateRenderer } = await import("./erafieldRendererIdentity.mjs");
        verifyPrivateRenderer(path.join(appRoot, "dist", "index.html"), "desktop");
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
    return Promise.resolve({started:false,reason:"boot-failed"});
  }
}
module.exports = { runDesktop };
