import { MODEL_FILES, modelFileUrl, modelRequestPath } from "../../server/translationModelCatalog.js";

// The tokenizer loader and Transformers.js must take the same route. A
// language code, revision or URL supplied by the page cannot add a file.
export function desktopModelFetch(entry, request = globalThis.fetch) {
  const paths = new Map(MODEL_FILES.map(file => [modelFileUrl(entry, file), modelRequestPath(entry, file)]));
  return async input => {
    const path = paths.get(String(input));
    if (!path) throw Error("Unexpected translation model file");
    return request("/api/erafield/translation-model" + path, {
      method: "GET", headers: { "X-erafield-model": "download" },
      credentials: "omit", redirect: "error", mode: "same-origin", referrerPolicy: "no-referrer",
    });
  };
}

// Read legacy keys only through local storage. Verify the pinned bytes before
// migrating, so an offline upgrade can reuse a previous desktop download.
export async function cachedModelFile(entry, file, cache) {
  const key = modelFileUrl(entry, file);
  const current = await cache.match(key);
  if (current?.ok && current.body) return current;
  if (current) await cache.delete(key);
  if (!entry.repo.startsWith("Xenova/") || !globalThis.crypto?.subtle) return;
  const oldKey = "https://huggingface.co/" + entry.repo + "/resolve/" + entry.revision + "/" + file;
  const old = await cache.match(oldKey);
  if (!old?.ok || !old.body) return;
  const { bytes, sha256 } = entry.files[file];
  const data = await old.arrayBuffer();
  if (data.byteLength !== bytes) return;
  const digest = await crypto.subtle.digest("SHA-256", data);
  if (Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("") !== sha256) return;
  const headers = { "Content-Length": String(bytes), "Content-Type": file.endsWith(".json") ? "application/json" : "application/octet-stream" };
  await cache.put(key, new Response(data, { headers }));
  await cache.delete(oldKey);
  return cache.match(key);
}

// Fill the native worker cache before starting ONNX. Multiple decoder
// sessions can ask for the same large file before the first cache write.
// Process one file at a time and publish only complete responses.
export async function prepareDesktopModel(entry, cache, get, report) {
  let loaded = 0;
  let previous = 0;
  for (const file of MODEL_FILES) {
    const key = modelFileUrl(entry, file);
    const cached = await cachedModelFile(entry, file, cache);
    // Earlier cache entries can lack Content-Length or describe compressed bytes.
    if (cached?.ok && cached.body) {
      const size = Number(cached.headers.get("content-length"));
      if (Number.isSafeInteger(size) && size > 0) loaded += size;
      continue;
    }
    const response = await get(key);
    const size = Number(response.headers.get("content-length"));
    if (!response.ok || !response.body || !Number.isSafeInteger(size) || size <= 0 || size > entry.bytes) {
      throw Error("Invalid translation model response");
    }
    let bytes = 0;
    const body = response.body.pipeThrough(new TransformStream({
      transform(chunk, controller) {
        bytes += chunk.byteLength;
        if (bytes > size) throw Error("Invalid translation model size");
        const now = Date.now();
        if (now - previous >= 250) {
          previous = now;
          report(Math.min(loaded + bytes, entry.bytes));
        }
        controller.enqueue(chunk);
      },
      flush() {
        if (bytes !== size) throw Error("Incomplete translation model");
      },
    }));
    await cache.put(key, new Response(body, { headers: response.headers }));
    loaded += bytes;
  }
  report(entry.bytes);
}
