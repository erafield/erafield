// Private desktop lifecycle. No inherited updater, payload, installation count,
// shared engine registration, map migration, downloader or port fallback.
const { prepareDesktopProfile, DEFAULT_PORT } = require("./erafieldDesktopProfile.cjs");
const HOST = "127.0.0.1";
const ORIGIN = "http://" + HOST + ":" + DEFAULT_PORT;

function waitForOwnedListener(server, timeoutMs = 10000) {
  if (!server || typeof server.address !== "function" || typeof server.once !== "function") {
    return Promise.reject(new Error("Native server did not expose its listener."));
  }
  return new Promise((resolve, reject) => {
    let timer;
    function cleanup() {
      clearTimeout(timer);
      server.removeListener("listening", onListening);
      server.removeListener("error", onError);
    }
    function onError(error) { cleanup(); reject(error); }
    function onListening() {
      cleanup();
      const address = server.address();
      if (!server.listening || !address || address.address !== HOST || address.port !== DEFAULT_PORT) {
        reject(new Error("Native server did not bind the dedicated erafield origin."));
      } else resolve(ORIGIN);
    }
    server.once("error", onError);
    server.once("listening", onListening);
    timer = setTimeout(() => onError(new Error("Native server listener did not become ready.")), timeoutMs);
    if (server.listening) onListening();
  });
}

function startDesktop({ app, env = process.env, platform = process.platform,
  verifyGeography, startServer, createWindow, onFatal }) {
  // Electron requires this to be synchronous and before ready/instance lock.
  const paths = prepareDesktopProfile(app, { env, platform });
  if (!app.requestSingleInstanceLock()) {
    app.quit();
    return Promise.resolve({ started: false, reason: "already-running" });
  }
  let server;
  let window;
  let failed = false;
  function fail(error) {
    if (failed) return { started: false, reason: "boot-failed" };
    failed = true;
    try {
      if (window && !window.isDestroyed()) window.destroy();
      if (server?.listening) server.close();
      onFatal(error);
    } finally { app.quit(); }
    return { started: false, reason: "boot-failed" };
  }
  app.on("second-instance", () => {
    if (!window || window.isDestroyed()) return;
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
  });
  app.on("window-all-closed", () => app.quit());

  return app.whenReady().then(async () => {
    await verifyGeography(paths);
    server = await startServer(paths, fail);
    if (failed) {
      if (server?.listening) server.close();
      return { started: false, reason: "boot-failed" };
    }
    const origin = await waitForOwnedListener(server);
    if (failed) return { started: false, reason: "boot-failed" };
    window = createWindow(origin, paths);
    await window.loadURL(origin);
    if (failed) return { started: false, reason: "boot-failed" };
    window.show();
    return { started: true, origin };
  }).catch(fail);
}
module.exports = { HOST, ORIGIN, waitForOwnedListener, startDesktop };
