// Private desktop only. The renderer never receives a general network relay,
// an upstream style URL, or credentials. Nothing writes to the offline store.
import https from "node:https";
import dns from "node:dns";
import { createGunzip } from "node:zlib";
import { isCommunityPublicIPv4 } from "./erafieldNativePublicCatalogueTransport.js";

const origin = "https://tiles.openfreemap.org";
const nasa = "https://gibs.earthdata.nasa.gov";
const esa = "https://wmts.terrascope.be";
// The advertised REST template rejects requests without WMTS parameters.
// Use the provider's GetTile endpoint and its named true-colour composite.
function detailUrl(z, x, y) {
  return esa + "/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0" +
    "&LAYER=esa-worldcover-s2rgbnir-10m-2021-v2_tcc&STYLE=default&TIME=2021-01-01" +
    "&FORMAT=image%2Fpng&TILEMATRIXSET=EPSG%3A3857&TILEMATRIX=" + z + "&TILECOL=" + x + "&TILEROW=" + y;
}
const providers = [origin, nasa, esa];

function satelliteResource(path) {
  const match = /^\/satellite\/(earth|detail)\/(\d{1,2})\/(\d{1,5})\/(\d{1,5})\.(jpg|png)$/.exec(path);
  if (!match) return null;
  const [, layer, z, x, y, ext] = match;
  if (+x >= 2 ** z || +y >= 2 ** z || [z, x, y].some(n => String(+n) !== n)) return null;
  if (layer === "earth" && ext === "jpg" && +z <= 8) return {
    url: nasa + "/wmts/epsg3857/best/BlueMarble_NextGeneration/default/GoogleMapsCompatible_Level8/" +
      [z, y, x].join("/") + ".jpeg",
    mime: "image/jpeg", magic: "ffd8ff",
  };
  if (layer === "detail" && ext === "png" && +z >= 8 && +z <= 14) return {
    url: detailUrl(z, x, y),
    mime: "image/png", magic: "89504e470d0a1a0a",
  };
  return null;
}

const revision = "[0-9]{8}_[0-9]{6}_pt";
const template = new RegExp("^https://tiles\\.openfreemap\\.org/planet/(" + revision + ")/\\{z\\}/\\{x\\}/\\{y\\}\\.pbf$");
const tile = new RegExp("^/tile/(" + revision + ")/(\\d{1,2})/(\\d{1,5})/(\\d{1,5})\\.pbf$");

function upstreamPath(path) {
  const match = tile.exec(path);
  if (match) {
    const [, version, z, x, y] = match;
    if (+z <= 14 && +x < 2 ** z && +y < 2 ** z && path === "/tile/" + [version,+z,+x,+y].join("/") + ".pbf")
      return "/planet/" + path.slice(6);
  }
  return null;
}

// Use the connected desktop's guarded HTTPS transport. Resolve only the fixed
// map host and return a vetted public address from that same DNS answer.
function publicMapLookup(host, options, done) {
  if (!providers.includes("https://" + host)) return done(Error("Unexpected map host"));
  dns.lookup(host, { family: 4, all: true }, (error, rows) => {
    if (error || !rows?.length || !rows.every(row => row.family === 4 && isCommunityPublicIPv4(row.address)))
      return done(Error("Map host unavailable"));
    if (options?.all) done(null, rows);
    else done(null, rows[0].address, 4);
  });
}

function isDetailUrl(url) {
  const values = url.searchParams;
  const path = "/satellite/detail/" + ["TILEMATRIX", "TILECOL", "TILEROW"].map(key => values.get(key)).join("/") + ".png";
  return satelliteResource(path)?.url === url.href;
}

function nativeMapRequest(input, { headers, signal }) {
  return new Promise((resolve, reject) => {
    const url = new URL(input);
    if (!providers.includes(url.origin) || url.username || url.password || url.hash ||
        (url.origin === esa ? !isDetailUrl(url) : url.search !== ""))
      throw Error("Unexpected map origin");
    const request = https.request(url, {
      method: "GET", signal, family: 4, agent: false, rejectUnauthorized: true,
      lookup: publicMapLookup, headers: { ...headers, "Accept-Encoding": "gzip" },
    }, response => {
      const status = response.statusCode;
      const encoding = response.headers["content-encoding"] || "identity";
      if (status === 204) {
        response.resume();
        return resolve(new Response(null, { status }));
      }
      if (status !== 200 || !["gzip", "identity"].includes(encoding) || response.headers.location) {
        response.destroy();
        return reject(Error("Unexpected map response"));
      }
      let body = response;
      if (encoding === "gzip") {
        body = createGunzip();
        response.on("error", error => body.destroy(error));
        response.pipe(body);
      }
      resolve({ status, body, headers: new Headers(response.headers) });
    });
    request.once("error", reject);
    request.end();
  });
}

// Only validated, public tiles with an explicit positive freshness lifetime
// may enter the browser's private HTTP cache. Never retain error replies.
function tileLifetime(headers) {
  const policy = headers.get("cache-control") || "";
  const ttl = Number(/(?:^|,)\s*max-age=(\d+)\s*(?:$|,)/i.exec(policy)?.[1]);
  if (!Number.isSafeInteger(ttl) || !/\bpublic\b/i.test(policy) ||
      /\b(no-store|no-cache|private)\b/i.test(policy) || headers.get("vary") === "*") return 0;
  const age = Number(headers.get("age") || 0);
  const date = Date.parse(headers.get("date"));
  const elapsed = Number.isFinite(date) ? Math.max(0, Math.ceil((Date.now() - date) / 1000)) : 0;
  return Number.isSafeInteger(age) && age >= 0 ? Math.max(0, Math.min(86400, ttl - Math.max(age, elapsed))) : 0;
}

async function read(fetchImpl, path, signal, json = false, image = null, cache = null) {
  const response = await fetchImpl(image?.url || origin + path, {
    method: "GET", signal, redirect: "error", credentials: "omit",
    headers: { "User-Agent": "erafield-desktop/1 (https://erafield.net)", Accept: image ? image.mime : json ? "application/json" : "application/x-protobuf, application/vnd.mapbox-vector-tile, application/octet-stream" },
  });
  const limit = json ? 512 * 1024 : 4 * 1024 * 1024;
  if (!json && response.status === 204 && path?.startsWith("/planet/")) return Buffer.alloc(0);
  if (response.status !== 200 || !response.body || Number(response.headers.get("content-length")) > limit)
    throw Error("Map response unavailable");
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > limit) throw Error("Map response too large");
    chunks.push(chunk);
  }
  const bytes = Buffer.concat(chunks, size);
  if (json) return JSON.parse(bytes.toString("utf8"));
  if (cache) cache.seconds = tileLifetime(response.headers);
  if (image) {
    if (response.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== image.mime ||
        bytes.subarray(0, image.magic.length / 2).toString("hex") !== image.magic)
      throw Error("Unexpected satellite response");
    return bytes;
  }
  // Vector tiles are repeated layer messages. Empty water tiles are valid.
  if (size && bytes[0] !== 0x1a)
    throw Error("Unexpected map response");
  return bytes;
}

export function createCartographyGateway(fetchImpl = nativeMapRequest) {
  return async function cartography(req, res) {
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    const path = req.url;
    if (req.method !== "GET" || req.headers["x-erafield-map"] !== "stream" ||
        (req.headers["sec-fetch-site"] && req.headers["sec-fetch-site"] !== "same-origin") ||
        path.length > 100 || /[^a-z0-9./_-]/.test(path)) return res.status(403).end();
    const style = /^\/style\/(liberty|bright|dark|positron|fiord)$/.exec(path);
    const resource = upstreamPath(path);
    const image = satelliteResource(path);
    if (!style && !resource && !image) return res.status(404).end();
    const controller = new AbortController();
    const cancel = () => controller.abort();
    res.once("close", cancel);
    const timer = setTimeout(cancel, 9000);
    try {
      if (style) {
        const [planet, map] = await Promise.all([
          read(fetchImpl, "/planet", controller.signal, true),
          read(fetchImpl, "/styles/" + style[1], controller.signal, true),
        ]);
        const version = template.exec(planet?.tiles?.[0])?.[1];
        if (!version || planet.maxzoom !== 14 || map.version !== 8 ||
            map.sources?.openmaptiles?.url !== origin + "/planet" ||
            !Array.isArray(map.layers) || map.layers.length > 256)
          throw Error("Unsupported map schema");
        return res.json({ version, layers: map.layers });
      }
      // Retry an interrupted tile transfer once within the same deadline.
      // HTTP errors, invalid images, policy failures and cancellations stay final.
      const cache = {};
      const load = () => read(fetchImpl, resource, controller.signal, false, image, cache);
      const bytes = await load().catch(error => {
        if (controller.signal.aborted ||
            !["ECONNRESET", "EAI_AGAIN", "ETIMEDOUT"].includes(error?.code)) throw error;
        return load();
      });
      if (cache.seconds) {
        res.setHeader("Vary", "X-erafield-map, Sec-Fetch-Site");
        res.setHeader("Cache-Control", "private, max-age=" + cache.seconds + ", must-revalidate");
      }
      return res.type(image?.mime || "application/x-protobuf").send(bytes);
    } catch {
      if (!res.destroyed && !res.headersSent) res.status(502).end();
    } finally {
      clearTimeout(timer);
      res.removeListener("close", cancel);
      cancel();
    }
  };
}
