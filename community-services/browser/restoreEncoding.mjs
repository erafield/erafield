import {Readable, pipeline} from "node:stream";
import {createGzip} from "node:zlib";

// Only opt in when the caller explicitly accepts gzip. An intermediary may
// negotiate its own encoding on the separate origin-to-edge connection.
export function acceptsRestoreGzip(value) {
  if (typeof value !== "string") return false;
  let accepted = false;
  for (const item of value.split(",")) {
    if (!/^\s*gzip\s*(?:;|$)/i.test(item)) continue;
    const match = /^\s*gzip\s*(?:;\s*q\s*=\s*(0(?:\.\d{0,3})?|1(?:\.0{0,3})?)\s*)?$/i.exec(item);
    if (!match || Number(match[1] ?? 1) === 0) return false;
    accepted = true;
  }
  return accepted;
}

// Only the already authorized, validated restore body enters this pipeline.
// One compressor per response, no archive cache or shared compression state.
export function sendRestore(req, res, response) {
  if (response.status !== 200 || !response.body ||
      response.headers.get("content-type") !== "application/json" ||
      response.headers.has("content-encoding")) return false;
  const compress = acceptsRestoreGzip(req.headers["accept-encoding"]);
  res.setHeader("Content-Type","application/json");
  res.setHeader("Vary","Accept-Encoding");
  res.removeHeader("Content-Length");
  const source = Readable.fromWeb(response.body);
  const streams = [source];
  if (compress) {
    streams.push(createGzip({level:1,chunkSize:64*1024}));
    res.setHeader("Content-Encoding","gzip");
  }
  // Propagate backpressure and cancel the gateway stream on disconnect.
  pipeline(...streams, res, error => { if (error && !res.destroyed) res.destroy(); });
  return true;
}
