// Shared same-origin desktop cartography gateway.
async function fetchTile(path, signal, cache) {
  const response = await fetch("/api/erafield/atlas/" + path, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
    cache, headers: { "X-erafield-map": "stream" }, mode: "same-origin", redirect: "error", credentials: "omit",
  });
  if (!response.ok) throw Error("Map unavailable");
  return response;
}

export async function request(path, signal) {
  return fetchTile(path, signal, "default");
}

// Never trigger extra online requests for missing imagery. A fresh cached
// parent can fill the gap while the bundled overview stays underneath.
export async function cachedSatelliteParent(path, signal) {
  const match = /^satellite\/detail\/(\d+)\/(\d+)\/(\d+)\.png$/.exec(path);
  if (!match) return null;
  const [, z, x, y] = match.map(Number);
  for (let level = z - 1; level >= 8; level--) {
    signal.throwIfAborted();
    const scale = 2 ** (z - level);
    const key = [level, Math.floor(x / scale), Math.floor(y / scale)].join("/");
    try {
      const response = await fetchTile("satellite/detail/" + key + ".png", signal, "only-if-cached");
      const ttl = Number(/max-age=(\d+)/.exec(response.headers.get("cache-control"))?.[1]);
      const age = Date.now() - Date.parse(response.headers.get("date"));
      if (!(ttl > 0 && age >= 0 && age < ttl * 1000)) continue;
      const image = await createImageBitmap(await response.blob());
      try {
        signal.throwIfAborted();
        const canvas = new OffscreenCanvas(256, 256);
        const w = image.width / scale, h = image.height / scale;
        canvas.getContext("2d").drawImage(image, (x % scale) * w, (y % scale) * h, w, h, 0, 0, 256, 256);
        return await canvas.convertToBlob({ type: "image/png" });
      } finally { image.close(); }
    } catch { signal.throwIfAborted(); }
  }
  return null;
}
