// Independent erafield desktop profile preparation. Call before Electron ready,
// userData/sessionData reads, single-instance lock, or server module imports.
// This is not a network sandbox or permission to launch the quarantined app.
const fs = require("node:fs");
const path = require("node:path");

const APP_NAME = "erafield";
const APP_ID = "io.github.erafield.erafield";
const PROFILE_NAME = "erafield-private-desktop";
const PROFILE_MARKER = ".erafield-profile.json";
const PROFILE_RECORD = Object.freeze({ application: APP_ID, purpose: "private-desktop", version: 1 });
const DEFAULT_PORT = 4180;
// Preserve the installed beta path exactly; stable never adopts it.
function connectedAppDataForChannel(osAppData, channel) {
  if(typeof osAppData!=="string"||!path.isAbsolute(osAppData)||!["beta","stable"].includes(channel))throw Error("Invalid connected profile channel.");
  return path.join(osAppData,channel==="beta"?"erafield-connected-alpha-data":"erafield-connected-stable-data");
}

function profilePaths(appData) {
  if (typeof appData !== "string" || !path.isAbsolute(appData)) throw new Error("Absolute appData required.");
  const root = path.join(appData, PROFILE_NAME);
  return Object.freeze({
    root,
    session: path.join(root, "chromium"),
    data: path.join(root, "server", "data"),
    assets: path.join(root, "public", "assets"),
    marker: path.join(root, PROFILE_MARKER),
  });
}

function requireDirectory(file) {
  const stat = fs.lstatSync(file);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error("Non-regular profile directory: " + file);
}

function ensureChild(root, child) {
  const parts = path.relative(root, child).split(path.sep);
  let current = root;
  for (const part of parts) {
    current = path.join(current, part);
    try { fs.mkdirSync(current,{mode:0o700}); } catch (error) {
      if (error.code !== "EEXIST") throw error;
    }
    requireDirectory(current);
  }
}

function ensureOwnedProfile(appData) {
  if (typeof appData !== "string" || !path.isAbsolute(appData)) throw new Error("Absolute appData required.");
  // Electron's OS appData is trusted; resolve its existing parent once. Do not
  // follow a link at the dedicated profile or any selected descendant.
  const paths = profilePaths(fs.realpathSync(appData));
  let created = false;
  try { fs.mkdirSync(paths.root,{mode:0o700}); created = true; } catch (error) {
    if (error.code !== "EEXIST") throw error;
  }
  requireDirectory(paths.root);
  if (created) {
    fs.writeFileSync(paths.marker, JSON.stringify(PROFILE_RECORD) + "\n", { flag: "wx", mode: 0o600 });
  } else {
    let saved;
    try {
      const stat = fs.lstatSync(paths.marker);
      if (!stat.isFile() || stat.isSymbolicLink()) throw new Error("invalid marker");
      saved = JSON.parse(fs.readFileSync(paths.marker, "utf8"));
    } catch {
      throw new Error("Existing desktop profile is not owned by erafield; refusing adoption.");
    }
    if (!saved || saved.application !== PROFILE_RECORD.application ||
        saved.purpose !== PROFILE_RECORD.purpose || saved.version !== PROFILE_RECORD.version) {
      throw new Error("Existing desktop profile ownership marker does not match.");
    }
  }
  const logs = path.join(paths.data, "logs");
  for (const child of [paths.session, paths.data, paths.assets, logs]) ensureChild(paths.root, child);
  // The shared log store appends, rotates, reads and clears these names.
  // Refuse pre-existing links/nonregular entries before any writer opens them.
  for (const name of fs.readdirSync(logs)) {
    if (!/^app\.log(\.\d+)?$/.test(name)) continue;
    const stat = fs.lstatSync(path.join(logs, name));
    if (!stat.isFile() || stat.isSymbolicLink()) throw new Error("Non-regular private diagnostic log: " + name);
  }
  return paths;
}

function applyPrivateEnvironment(env, paths) {
  // Keep the existing server's path contract. Ignore inherited channel/feed
  // and network overrides rather than letting an old OH launch configuration
  // decide where the independent runtime reads, writes or listens.
  for (const key of [
    "OH_DESKTOP_BUILD", "OH_DESKTOP_UPDATE_URL", "OH_PAYLOAD_FEED",
    "OH_DISCORD_APP_ID", "OH_BUILT_IN_SEED_DIR", "OH_HUB_TEST_ORIGIN",
    "OH_BASEMAP_CATALOG_URL", "OH_ALLOWED_HOSTS", "OH_ERAFIELD_STOCK_REGIONS_PATH",
  ]) delete env[key];
  Object.assign(env, {
    OH_CHANNEL: "erafield",
    OH_DATA_DIR: paths.data,
    OH_ASSETS_DIR: paths.assets,
    OH_HOST: "127.0.0.1",
    OH_ALLOW_CROSS_ORIGIN: "0",
    OH_ALLOW_REMOTE_RELAY: "0",
    OH_UPDATE_CHECKS: "0",
    OH_VISIT_COUNT: "0",
    OH_DISCORD_PRESENCE: "0",
    OH_NO_PAYLOAD: "1",
    PORT: String(DEFAULT_PORT),
  });
}

function prepareDesktopProfile(app, { env = process.env, platform = process.platform } = {}) {
  if (app.isReady()) throw new Error("erafield profile must be selected before Electron ready.");
  const paths = ensureOwnedProfile(app.getPath("appData"));
  app.setName(APP_NAME);
  app.setPath("userData", paths.root);
  app.setPath("sessionData", paths.session);
  if (platform === "win32") app.setAppUserModelId(APP_ID);
  applyPrivateEnvironment(env, paths);
  return paths;
}

module.exports = {
  APP_NAME, APP_ID, PROFILE_NAME, PROFILE_MARKER, DEFAULT_PORT,
  profilePaths, ensureOwnedProfile, prepareDesktopProfile, connectedAppDataForChannel,
};
