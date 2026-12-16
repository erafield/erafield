// Private desktop downloads for the pinned Opus-MT catalogue. The only
// renderer input is an exact resource key. Model inference stays local.
import dns from "node:dns";
import https from "node:https";
import { createHash } from "node:crypto";
import { pipeline } from "node:stream/promises";
import { isCommunityPublicIPv4 } from "./erafieldNativePublicCatalogueTransport.js";
import { MODEL_FILES, TRANSLATION_MODELS, modelFileUrl, modelRequestPath } from "./translationModelCatalog.js";

const resources = new Map();
for (const entry of Object.values(TRANSLATION_MODELS)) {
  for (const file of MODEL_FILES) resources.set(modelRequestPath(entry, file), { entry, file });
}
const refused = () => Error("Translation model unavailable");

function nativeGet(url, signal) {
  return new Promise((resolve, reject) => {
    const req = https.request(url, {
      method: "GET", signal, family: 4, agent: false, rejectUnauthorized: true,
      headers: { "User-Agent": "erafield-desktop/1 (https://erafield.net)", "Accept-Encoding": "identity" },
      lookup(host, options, done) {
        if (host !== url.hostname || signal.aborted) return done(refused());
        dns.lookup(host, { family: 4, all: true }, (error, rows) => {
          if (error || signal.aborted || !rows?.length ||
              !rows.every(row => row.family === 4 && isCommunityPublicIPv4(row.address))) return done(refused());
          if (options?.all) done(null, rows);
          else done(null, rows[0].address, 4);
        });
      },
    }, resolve);
    req.once("error", reject);
    req.end();
  });
}

// Do not trust a redirect, a remote checksum header or a truncated body.
// Hold back the final chunk until the local catalogue digest matches.
export async function* verifiedModelStream(chunks, pin, binary) {
  const hash = createHash("sha256");
  let total = 0, last;
  for await (const chunk of chunks) {
    if (!chunk.length) continue;
    total += chunk.length;
    if (total > pin.bytes || (binary && !last && chunk[0] !== 8)) throw refused();
    hash.update(chunk);
    if (last) yield last;
    last = chunk;
  }
  if (!last || total !== pin.bytes || hash.digest("hex") !== pin.sha256) throw refused();
  yield last;
}

async function download({ entry, file }, get, signal, res) {
  const pin = entry.files[file];
  const json = file.endsWith(".json");
  const limit = json ? (file === "tokenizer.json" ? 16_000_000 : 1_000_000) : entry.bytes;
  const upstream = await get(new URL(modelFileUrl(entry, file)), signal);
  try {
    const { statusCode, headers } = upstream;
    if (statusCode !== 200 || headers.location || (headers["content-encoding"] || "identity") !== "identity" ||
        /text\/html/i.test(headers["content-type"] || "") || headers["content-length"] !== String(pin.bytes) ||
        pin.bytes > limit || pin.bytes < (json ? 1 : 1_000_000)) throw refused();
    if (json) {
      const chunks = [];
      for await (const chunk of verifiedModelStream(upstream, pin, false)) chunks.push(chunk);
      const data = Buffer.concat(chunks);
      const value = JSON.parse(data.toString("utf8"));
      if (!value || typeof value !== "object" || Array.isArray(value)) throw refused();
      return res.type("application/json").send(data);
    }
    res.setHeader("Content-Type", "application/octet-stream");
    res.setHeader("Content-Length", pin.bytes);
    await pipeline(upstream, chunks => verifiedModelStream(chunks, pin, true), res, { signal });
  } finally {
    upstream.destroy();
  }
}

export function createTranslationGateway(get = nativeGet) {
  let active = 0;
  return async (req, res) => {
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    if (req.method !== "GET" || req.headers["x-erafield-model"] !== "download" ||
        (req.headers["sec-fetch-site"] && req.headers["sec-fetch-site"] !== "same-origin")) return res.status(403).end();
    const resource = resources.get(req.url);
    if (!resource) return res.status(404).end();
    if (active >= MODEL_FILES.length) return res.status(429).end();
    const controller = new AbortController();
    const cancel = () => controller.abort();
    res.once("close", cancel);
    const timer = setTimeout(cancel, 15 * 60_000);
    active++;
    try {
      await download(resource, get, controller.signal, res);
    } catch {
      if (!res.destroyed && !res.headersSent) res.status(502).end();
      else if (!res.destroyed) res.destroy();
    } finally {
      active--;
      clearTimeout(timer);
      res.removeListener("close", cancel);
      cancel();
    }
  };
}
