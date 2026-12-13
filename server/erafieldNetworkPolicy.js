// Private desktop policy, shared by the native server and candidate Electron
// session. Local playable clients use configured API providers without QA admission.
// This is an application boundary, not a process/OS network sandbox.
import fs from "node:fs";
import path from "node:path";
import { isLoopbackAddress, relayTargetAllowed } from "./security.js";
import { ACCEPTANCE_STATUS, ACCEPTANCE_SET_STATUS, createProviderAcceptance, createProviderAcceptanceSet } from "./erafieldProviderAcceptance.js";

export const ORIGIN = "http://127.0.0.1:4180";
export const HOST = "127.0.0.1:4180";
export const RECORD = "erafield-provider-origins.json";
const nonblank = value => typeof value === "string" && value.trim().length > 0;
const inheritedHost = hostname => {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  return ["github.com", "githubusercontent.com", "openhistoria.com",
    "discord.com", "discord.gg", "discordapp.com", "nichojkrol.workers.dev"]
    .some(domain => host === domain || host.endsWith("." + domain));
};
function providerOrigin(value) {
  if (typeof value !== "string") throw new Error("Invalid reviewed AI provider origin.");
  const url = new URL(value);
  // Strict hostname spelling also prevents CSP source injection from a
  // syntactically parseable but non-DNS host containing punctuation.
  const safeHost = /^(?:[a-z0-9.-]+|\[[0-9a-f:]+\])$/.test(url.hostname);
  if (!relayTargetAllowed(url).allowed || url.origin !== value || !safeHost ||
      url.username || url.password || inheritedHost(url.hostname) ||
      url.port === "4180") throw new Error("Invalid reviewed AI provider origin.");
  return url.origin;
}
export function createPrivateNetworkPolicy(record = null, options = {}) {
  const configuredProviders = options.configuredProviders === true;
  if(configuredProviders && record !== null) throw new Error("Configured-provider mode does not consume QA admission records.");
  const acceptance = record?.status === ACCEPTANCE_STATUS
    ? createProviderAcceptance(record, { ...options, validateOrigin: providerOrigin })
    : record?.status === ACCEPTANCE_SET_STATUS
      ? createProviderAcceptanceSet(record, { ...options, validateOrigin: providerOrigin }) : null;
  if (!acceptance && record !== null && (!record || record.status !== "approved-private-provider-origins" ||
      !nonblank(record.reviewedBy) || !nonblank(record.evidence) ||
      !Array.isArray(record.origins) || record.origins.length > 32)) {
    throw new Error("Invalid private AI provider review record.");
  }
  const origins = new Set((record?.origins ?? []).map(providerOrigin));
  function allowsProvider(target, method = "POST") {
    if (acceptance) return acceptance.allows(target, method);
    try {
      const url = new URL(target);
      return ["GET", "POST"].includes(method) && !url.username && !url.password && !url.hash &&
        relayTargetAllowed(url).allowed && !inheritedHost(url.hostname) && url.port !== "4180" && (configuredProviders || origins.has(url.origin));
    } catch { return false; }
  }
  // These are services, not native campaign stores. Do not blanket-block
  // /api/basemaps or /api/music: local authored maps and storage remain usable.
  function blockedRoute(raw, method) {
    let pathname;
    try { pathname = decodeURIComponent(raw).toLowerCase().replace(/\/+$/, ""); }
    catch { return true; }
    const under = prefix => pathname === prefix || pathname.startsWith(prefix + "/");
    return under("/api/hub/file") || pathname.startsWith("/api/music/") ||
      under("/api/basemaps/official") || under("/api/multiplayer") || pathname === "/engine.html" ||
      under("/api/presence") || under("/api/agent") || (pathname === "/api/server/network" && !["GET", "HEAD"].includes(method));
  }
  function allowsRendererRequest({ url: target, method, resourceType }) {
    try {
      const url = new URL(target);
      if (url.protocol === "data:" || target === "about:blank") return true;
      if (url.protocol === "blob:") return url.origin === ORIGIN;
      if (url.origin === ORIGIN && !url.username && !url.password) return true;
      return !configuredProviders && !acceptance && resourceType === "xhr" &&
        allowsProvider(url.href, method === "OPTIONS" ? "GET" : method);
    } catch { return false; }
  }
  const csp = [
    "default-src 'self'",
    "connect-src 'self' blob: data:" + [...origins].map(origin => " " + origin).join(""),
    "script-src 'self' 'wasm-unsafe-eval' 'unsafe-inline'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' blob: data:", "media-src 'self' blob: data:",
    "font-src 'self' data:", "worker-src 'self' blob:", "frame-src 'self'",
    "frame-ancestors 'self'", "object-src 'none'", "base-uri 'self'", "form-action 'none'",
  ].join("; ");
  function middleware(req, res, next) {
    res.setHeader("Content-Security-Policy", csp);
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("X-Robots-Tag", "noindex, nofollow");
    // All methods, not just writes. Distinct local ports are distinct origins.
    const { host, origin, "sec-fetch-site": site } = req.headers;
    if (!isLoopbackAddress(req.socket?.remoteAddress) ||
        host !== HOST || (origin !== undefined && origin !== ORIGIN) ||
        site === "cross-site" || site === "same-site") {
      return res.status(403).json({ error: "Private erafield origin required." });
    }
    if (blockedRoute(req.path, req.method)) {
      return res.status(503).json({ error: "This inherited service is unavailable in private erafield." });
    }
    return next();
  }
  return Object.freeze({ allowsProvider, allowsRendererRequest, blockedRoute, middleware, csp, providerAcceptance: acceptance, configuredProviders });
}
export function loadPrivateNetworkPolicy(dataDir, { configuredProviders = false } = {}) {
  if (!path.isAbsolute(dataDir)) throw new Error("Absolute private data directory required.");
  // A playable local client never reads or modifies old trial journals.
  if (configuredProviders === true) return createPrivateNetworkPolicy(null, { configuredProviders: true });
  const file = path.join(dataDir, RECORD);
  let stat;
  try { stat = fs.lstatSync(file); }
  catch (error) {
    if (error.code === "ENOENT") return createPrivateNetworkPolicy();
    throw error;
  }
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || stat.size > 16384) {
    throw new Error("Invalid private AI provider review file.");
  }
  const recordBytes = fs.readFileSync(file);
  const record = JSON.parse(recordBytes.toString("utf8"));
  if (record === null) throw new Error("Invalid private AI provider review record.");
  return createPrivateNetworkPolicy(record, { dataDir, recordFile: file, recordBytes });
}
export function installRendererNetworkPolicy(session, policy) {
  session.webRequest.onBeforeRequest((details, callback) => {
    callback({ cancel: !policy.allowsRendererRequest(details) });
  });
}
