// Lossless transport of the authored default scenario. The raw GeoJSON is
// unchanged; the browser verifies the decoded bytes before using its identity.
export async function readPinnedGzipSeed(response, pin) {
  if (!response.ok) throw Error("Authored scenario map unavailable");
  if (pin?.encoding !== "gzip" || !Number.isSafeInteger(pin.bytes) || pin.bytes <= 0 ||
      !/^[a-f0-9]{64}$/.test(pin.sha256)) throw Error("Invalid scenario transport pin");
  const encoded = new Uint8Array(await response.arrayBuffer());
  let result;
  if (encoded[0] === 31 && encoded[1] === 139) {
    const reader = new Blob([encoded]).stream().pipeThrough(new DecompressionStream("gzip")).getReader();
    result = new Uint8Array(pin.bytes);
    let offset = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (offset + value.byteLength > result.byteLength) throw Error("Scenario map exceeds pinned decoded size");
        result.set(value, offset); offset += value.byteLength;
      }
    } finally { await reader.cancel(); reader.releaseLock(); }
    if (offset !== pin.bytes) throw Error("Scenario map decoded size mismatch");
  } else result = encoded; // Host may have already applied Content-Encoding.
  if (result.byteLength !== pin.bytes) throw Error("Scenario map decoded size mismatch");
  const bytes = await crypto.subtle.digest("SHA-256", result);
  const digest = Array.from(new Uint8Array(bytes), v => v.toString(16).padStart(2,"0")).join("");
  if (digest !== pin.sha256) throw Error("Scenario map decoded hash mismatch");
  return result.buffer;
}
