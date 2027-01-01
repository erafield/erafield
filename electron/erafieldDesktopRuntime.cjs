// Shared actual desktop runtime. Call only from an admitted entrypoint.
// A connected host must drain its own journal before normal Electron quit.
// No delay in the offline case; failure is reported, not called acceptance.
function createCommunityShutdown({ app, cleanup, report, timeoutMs = 15000 }) {
  if(!Number.isSafeInteger(timeoutMs)||timeoutMs<1||timeoutMs>60000)throw Error("Invalid Community shutdown bound.");
  let begun = false, pending = null, settled = false, resume = false;
  const failed = () => { try { report(); } catch {} };
  const begin = () => {
    if (begun) return pending;
    begun = true;
    let work;
    try { work = cleanup(); } catch { failed(); return null; }
    const tasks = work.filter(v => v && typeof v.then === "function");
    if (tasks.length) {
      // A hung transport or journal cannot hold normal quit indefinitely.
      // Timeout is a failed drain, never a successful remote acknowledgement.
      let timer;
      const deadline=new Promise(resolve=>{timer=setTimeout(()=>resolve(null),timeoutMs);});
      pending=Promise.race([Promise.allSettled(tasks),deadline]).then(results=>{
        clearTimeout(timer);
        if(results===null||results.some(r=>r.status==="rejected"))failed();
        settled=true;
      });
    }
    return pending;
  };
  function beforeQuit(event) {
    const closing = begin();
    if (!closing || settled) return;
    event.preventDefault();
    if (!resume) { resume = true; void closing.then(() => app.quit()).catch(failed); }
  }
  return Object.freeze({ begin, beforeQuit });
}

function runDesktop({ onWindowReady = null, verifyGeography, geographyCacheRoot = null, communityCatalogueTransport = null, accountRuntime = null, communityContent = null, createCommunityLibrary = null, prepareConnectedCommunity = null } = {}) {
  const { app, BrowserWindow, dialog, Menu, systemPreferences, nativeImage, ipcMain, session } = require("electron");

  const path = require("node:path");
  const { pathToFileURL } = require("node:url");
  const { startDesktop } = require("./erafieldDesktopBoot.cjs");
  const { attachZoomKeys } = require("./zoomKeys.cjs");
  const { loadDesktopIcon, createDisplayMode, installPrivateMicrophone, attachEditingMenu, attachRecovery, configureGraphics, installGpuDiagnostics } = require("./erafieldDesktopShell.cjs");

  const appRoot = path.join(__dirname, "..");
  let desktopBrand = Object.freeze({channel:"stable",name:"erafield"});
  let networkPolicy, installDiscordPresence, disposePresence;
  let installRendererNetworkPolicy;
  let log = () => {};
  let displayMode;
  let graphics;
  let revokeMicrophone;
  let quitting = false;
  let installAccountStatusBridge, createAccountSignInDialog, accountBridge, signInDialog, communityDisposed = false;
  let workshopBridge,installWorkshopBridge,nativeWorkshop=null,ordinaryBridge,installOrdinaryBridge;
  let contentBridge, installContentBridge, nativeLibrary = null, pendingLibrary = null;
  let contentEnabled = communityContent !== null && accountRuntime !== null;
  let lifecycleEnabled = typeof accountRuntime?.signIn === "function" && typeof accountRuntime?.signOut === "function";
  let pendingCommunity = null, connectedHost = null, productionAccountLifecycle = null, createAccountLifecycleDialog, createAccountChallenge;
  if (prepareConnectedCommunity !== null && (typeof prepareConnectedCommunity !== "function" || communityCatalogueTransport || accountRuntime || communityContent || createCommunityLibrary)) throw Error("Connected host must be composed through one ownership path.");
  // Only a separately admitted connected entrypoint may supply capabilities.
  // Offline and quarantined release entrypoints pass neither.
  const shutdown = createCommunityShutdown({ app, report: () => log("error", "main.communityDisposeFailed", "Community shutdown could not be confirmed."), cleanup: () => {
    communityDisposed = true;
    const tasks = [];
    // Fence renderer/native entrypoints synchronously, then drain trusted work.
    const resources = connectedHost ? [ordinaryBridge, workshopBridge, contentBridge, accountBridge, signInDialog, connectedHost] : [contentBridge, nativeLibrary, accountBridge, signInDialog, accountRuntime, communityCatalogueTransport];
    for (const resource of resources) {
      try { tasks.push(resource?.dispose()); } catch { log("error", "main.communityDisposeFailed", "Community shutdown could not be confirmed."); }
    }
    if (pendingLibrary) tasks.push(pendingLibrary);
    if (pendingCommunity) tasks.push(pendingCommunity);
    return tasks;
  } });
  const disposeCommunity = shutdown.begin;
  const showFatal = error => {
    log("error", "main.bootFailed", String(error?.message || error));
    dialog.showErrorBox("erafield could not start", String(error?.message || error));
  };
  app.on("before-quit", event => {
    quitting = true;
    disposePresence?.();
    shutdown.beforeQuit(event);
    revokeMicrophone?.();
    if (globalThis.__ohDisplayMode === displayMode) delete globalThis.__ohDisplayMode;
  });

  function createWindow(origin) {
    if (!networkPolicy || !installRendererNetworkPolicy) throw new Error("Private network policy is missing.");
    const win = new BrowserWindow({
      title: desktopBrand.name, width: 1440, height: 900, minWidth: 1024, minHeight: 640,
      autoHideMenuBar: true, show: false, paintWhenInitiallyHidden: false, backgroundColor: "#101D20",
      icon: loadDesktopIcon(appRoot, nativeImage, desktopBrand.channel),
      webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true, spellcheck: false, ...(accountRuntime ? { preload: path.join(__dirname, "erafieldAccountStatusPreload.cjs"), additionalArguments: ["--erafield-presence", ...(onWindowReady?["--erafield-desktop-updates"]:[]), ...(connectedHost?.asyncCustody===true?["--erafield-account-event-presentation"]:[]), ...(lifecycleEnabled ? ["--erafield-account-lifecycle"] : []), ...(connectedHost?.asyncCustody===true&&typeof accountRuntime.linkDiscord==="function"&&typeof accountRuntime.cancelDiscordLink==="function"?["--erafield-link-discord"]:[]), ...((typeof accountRuntime.accountStatus==="function"||typeof accountRuntime.readPresentationDetails==="function")&&typeof accountRuntime.renameAccount==="function"?["--erafield-account-management"]:[]), ...(["rememberSession","restoreRememberedSession","forgetRememberedSession"].every(k=>typeof accountRuntime[k]==="function")?["--erafield-remembered-session"]:[]), ...(nativeWorkshop?["--erafield-workshop-lifecycle"]:[]),...(connectedHost?.ordinaryWorkshop?["--erafield-ordinary-workshop"]:[]),...(connectedHost?.ordinaryWorkshop?.backup?["--erafield-portable-saves"]:[]), ...(nativeWorkshop?.savedScenarios===true?["--erafield-saved-scenarios"]:[]), ...(nativeWorkshop?.staff?["--erafield-staff-moderation"]:[]), ...(contentEnabled ? ["--erafield-connected-content"] : []), ...(connectedHost?.workshopContentOnly===true?["--erafield-workshop-content-only"]:[]), ...(nativeLibrary ? ["--erafield-native-library-content"] : []), ...(nativeLibrary?.outbound && ["list","prepare","act"].every(k=>typeof nativeLibrary.outbound[k]==="function") ? ["--erafield-native-outbound-content"] : [])] } : {
        preload: path.join(__dirname, "erafieldAccountStatusPreload.cjs"), additionalArguments: ["--erafield-presence-only"]
      }) },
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
    // The host and sign-in dialog survive a page crash. The four IPC bridges
    // dispose themselves on renderer loss so pending replies stay invalid.
    function bindRendererBridges() {
      const webContents = win.webContents;
      if (accountRuntime) {
        accountBridge = installAccountStatusBridge({
          ipcMain, webContents, runtime: accountRuntime, openSignIn: signInDialog?.open ?? null,
          setupMethods: signInDialog?.setupMethods,
        });
      }
      if (nativeWorkshop) {
        workshopBridge = installWorkshopBridge({ ipcMain, webContents, accountRuntime, ...nativeWorkshop });
      }
      if (connectedHost?.ordinaryWorkshop) {
        const workshop = connectedHost.ordinaryWorkshop;
        ordinaryBridge = installOrdinaryBridge({
          ipcMain, webContents, parent: win, dialog, accountRuntime, workshop,
          readFile: workshop.readFile, decodeFile: workshop.decodeFile, normalizeMetadata: workshop.normalizeMetadata,
        });
      }
      if (contentEnabled) contentBridge = installContentBridge({
        ipcMain, webContents, parent: win, dialog, content: communityContent, accountRuntime, nativeLibrary,
        workshopContentOnly: connectedHost?.workshopContentOnly === true,
      });
    }
    try {
      if (accountRuntime) {
        if (!installAccountStatusBridge) throw Error("Account status bridge unavailable.");
        if (lifecycleEnabled) {
          if (productionAccountLifecycle) {
            const challenge = createAccountChallenge({ BrowserWindow, session, ...(connectedHost.asyncCustody===true?{assertCustodyAsync:connectedHost.assertCustody}:{assertCustody:connectedHost.assertCustody}) });
            signInDialog = createAccountLifecycleDialog({ BrowserWindow, ipcMain, session, parent: win, runtime: accountRuntime, challenge, ...productionAccountLifecycle, brandChannel:desktopBrand.channel, icon:loadDesktopIcon(appRoot,nativeImage,desktopBrand.channel) });
          } else signInDialog = createAccountSignInDialog({ BrowserWindow, ipcMain, session, parent: win, runtime: accountRuntime, brandChannel:desktopBrand.channel, icon:loadDesktopIcon(appRoot,nativeImage,desktopBrand.channel) });
        }
      }
      bindRendererBridges();
      disposePresence = installDiscordPresence({ ipcMain, webContents: win.webContents, origin });
      revokeMicrophone = installPrivateMicrophone(win, { origin, dialog, systemPreferences });
      attachEditingMenu(win, Menu);
      attachRecovery(win, {
        app, dialog, log, isQuitting: () => quitting || communityDisposed,
        beforeReload: bindRendererBridges,
      });
      displayMode.attach(win);
      if(onWindowReady)win.once("show", () => onWindowReady(win,origin));
      win.once("show", () => log("info", "window.shown", "Private game window shown.", displayMode.get()));
      return win;
    } catch (error) {
      revokeMicrophone?.();
      disposeCommunity();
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
          const { selectDesktopGeography } = await import("./erafieldDesktopGeography.mjs");
          const selected=await selectDesktopGeography({appRoot,profileRoot:paths.root,cacheRoot:geographyCacheRoot});
          if(selected.shared){
            process.env.OH_ASSETS_DIR=path.join(selected.root,"public","assets");
            process.env.OH_ERAFIELD_STOCK_REGIONS_PATH=path.join(selected.root,"server","data","stock","regions.geojson");
          }
        }
        const { verifyPrivateRenderer } = await import("./erafieldRendererIdentity.mjs");
        verifyPrivateRenderer(path.join(appRoot, "dist", "index.html"), "desktop");
        const fs = require("node:fs"), identityFile=path.join(appRoot,"dist","assets","erafield-build.json");
        if(fs.existsSync(identityFile)) {
          const {normalizeGameBuildIdentity,gameBrandForIdentity}=await import("../src/runtime/erafieldVersion.js");
          const identity=normalizeGameBuildIdentity(JSON.parse(fs.readFileSync(identityFile,"utf8")));
          if(!identity||identity.platform!=="desktop") throw Error("Invalid compiled desktop build identity.");
          verifyPrivateRenderer(path.join(appRoot,"dist","index.html"),"desktop",identity.gameVersion);
          desktopBrand=gameBrandForIdentity(identity);
        }
      },
      startServer: async (paths, onFatal) => {
        // The native server's EADDRINUSE handler reports via this callback.
        // Set before import; orchestration handles an early failure once.
        globalThis.__ohFatal = onFatal;
        if (prepareConnectedCommunity) {
          pendingCommunity = Promise.resolve().then(async () => {
            if (quitting || communityDisposed) throw Error("Connected startup cancelled.");
            const next = await prepareConnectedCommunity({ app, paths, appRoot });
            if (!next || typeof next.dispose !== "function") throw Error("Invalid connected host composition.");
            try {
              if (quitting || communityDisposed) throw Error("Connected startup cancelled.");
              const lifecycleRead=next.mode==="community-read",productionFull=next.mode==="production-full",accountOnly=next.mode==="account-only"||lifecycleRead;
              if((lifecycleRead||productionFull)!==!!next.nativeWorkshop)throw Error("Incomplete Community lifecycle composition.");
              if ((next.mode !== undefined && !accountOnly && !productionFull) || !next.accountRuntime || typeof next.accountRuntime.dispose !== "function" || !next.communityCatalogueTransport || (accountOnly ? next.communityContent !== null || next.createCommunityLibrary !== null || typeof next.accountRuntime.signIn !== "function" || typeof next.accountRuntime.signOut !== "function" : !next.communityContent || typeof next.createCommunityLibrary !== "function")) throw Error("Incomplete connected host composition.");
              if (next.accountLifecycle && (!accountOnly && !productionFull || typeof next.assertCustody !== "function" || typeof next.accountLifecycle.validateNewPassword !== "function")) throw Error("Incomplete production account lifecycle.");
              if(productionFull&&(!next.accountLifecycle||next.workshopContentOnly!==true))throw Error("Production content requires production account lifecycle.");
                productionAccountLifecycle = next.accountLifecycle ?? null;
              nativeWorkshop=next.nativeWorkshop??null;
              connectedHost = next;
              communityCatalogueTransport = next.communityCatalogueTransport;
              accountRuntime = next.accountRuntime;
              communityContent = next.communityContent;
              createCommunityLibrary = next.createCommunityLibrary;
              contentEnabled = !accountOnly;
              lifecycleEnabled = typeof accountRuntime.signIn === "function" && typeof accountRuntime.signOut === "function";
            } catch (error) { await next.dispose(); throw error; }
          });
          try { await pendingCommunity; } finally { pendingCommunity = null; }
        }
        ({ installRendererNetworkPolicy } = await import("../server/erafieldNetworkPolicy.js"));
        ({ installDiscordPresence } = await import("../server/erafieldDiscordPresence.js"));
        if (communityCatalogueTransport) {
          const { registerNativePublicCatalogueTransport } = await import("../server/erafieldNativePublicCatalogueTransport.js");
          registerNativePublicCatalogueTransport(communityCatalogueTransport);
        }
        if(accountRuntime){if(connectedHost?.asyncCustody===true)({installNativeAccountEventBridge:installAccountStatusBridge}=await import("./erafieldAccountEventBridge.mjs"));else ({installNativeAccountStatusBridge:installAccountStatusBridge}=await import("./erafieldAccountStatusBridge.mjs"));}
        if (lifecycleEnabled) {
          if (productionAccountLifecycle) {
            ({ createNativeAccountLifecycleDialog: createAccountLifecycleDialog } = await import("./erafieldAccountLifecycleDialog.mjs"));
            ({ createNativeAccountChallenge: createAccountChallenge } = await import("./erafieldAccountChallenge.mjs"));
          } else ({ createNativeAccountSignInDialog: createAccountSignInDialog } = await import("./erafieldAccountSignInDialog.mjs"));
        }
        if(nativeWorkshop)({installNativeWorkshopLifecycleBridge:installWorkshopBridge}=await import("./erafieldNativeWorkshopLifecycleBridge.mjs"));
        if(connectedHost?.ordinaryWorkshop)({installOrdinaryWorkshopBridge:installOrdinaryBridge}=await import("./erafieldOrdinaryWorkshopBridge.mjs"));
        if (contentEnabled) ({ installNativeContentBridge: installContentBridge } = await import("./erafieldNativeContentBridge.mjs"));
        const { httpServer, erafieldNetworkPolicy } = await import(pathToFileURL(path.join(appRoot, "server", "server.js")).href);
        networkPolicy = erafieldNetworkPolicy;
        return httpServer;
      },
      prepareWindow: async paths => {
        // Profile lock, geography, server initialization and exact listener
        // ownership have all succeeded. No capability is inferred from that.
        if(connectedHost?.ordinaryWorkshop){if(quitting||communityDisposed)return;connectedHost.ordinaryWorkshop.prepare();}
        if (!contentEnabled || typeof createCommunityLibrary !== "function" || quitting || communityDisposed) return;
        pendingLibrary = Promise.resolve().then(async () => {
          let candidate;
          try {
            if (quitting || communityDisposed) return;
            candidate = await createCommunityLibrary({ paths, content: communityContent, accountRuntime });
            const libraryMethods = connectedHost?.workshopContentOnly === true ? ["installDefault","dispose"] : ["installDefault","restoreDefault","dispose"];
            if (!candidate || !libraryMethods.every(k => typeof candidate[k] === "function")) throw Error("Native library capability unavailable.");
            if (quitting || communityDisposed) { const late = candidate; candidate = null; await late.dispose(); }
            else nativeLibrary = candidate;
          } catch {
            try { await candidate?.dispose?.(); } catch { log("error", "main.communityDisposeFailed", "Community shutdown could not be confirmed."); }
            log("warn", "main.communityLibraryUnavailable", "Native Community installation and restoration are unavailable.");
              if(connectedHost?.mode==="production-full")throw Error("Required native Workshop library could not be initialized.");
          }
        });
        try { await pendingLibrary; } finally { pendingLibrary = null; }
      },
      createWindow,
      onFatal: showFatal,
    }).then(result => { if (!result.started) disposeCommunity(); else if(!quitting&&!communityDisposed)connectedHost?.startLocalReady?.(code => {
      // Only fixed native status codes. Never serialize worker errors or account data.
      log(code === "ready" ? "info" : "warn", "main.communityWorker", "Community worker status.", { code });
    }); return result; }, error => { disposeCommunity(); throw error; });
  } catch (error) {
    disposeCommunity();
    showFatal(error);
    app.quit();
    return Promise.resolve({started:false,reason:"boot-failed"});
  }
}
module.exports = { runDesktop, createCommunityShutdown };
