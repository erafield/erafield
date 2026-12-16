// Only the approved catalogue can address the private R2 binding.
import { MODEL_FILES, TRANSLATION_MODELS } from "../../server/translationModelCatalog.js";

const prefixes = [...new Set(Object.values(TRANSLATION_MODELS).map(
  entry => entry.repo + "/resolve/" + entry.revision + "/",
))];
const files = [...MODEL_FILES, "NOTICE.txt"];
const keys=new Set(prefixes.flatMap(p=>files.map(f=>p+f)));
const hex=b=>Array.from(new Uint8Array(b),n=>n.toString(16).padStart(2,'0')).join('');

// The bucket has no public domain. Expose only immutable, reviewed files.
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const key = url.pathname.slice(1);
    const fail = status => new Response(null, {status, headers:{"Cache-Control":"no-store"}});
    if (url.origin !== "https://models.erafield.net" || url.search || !keys.has(key)) return fail(404);
    if (request.method !== "GET" && request.method !== "HEAD") return fail(405);
    const head = request.method === "HEAD";
    const object = head ? await env.MODELS.head(key) : await env.MODELS.get(key);
    if (!object) return fail(404);
    if (!object.checksums.sha256) return fail(502);
    const isNotice = key.endsWith("/NOTICE.txt");
    const headers = {
      "Content-Type": isNotice ? "text/plain; charset=utf-8" : key.endsWith(".json") ? "application/json" : "application/octet-stream",
      "Content-Length": String(object.size),
      "Cache-Control": "public, max-age=31536000, immutable, no-transform",
      "ETag": object.httpEtag,
      "Access-Control-Allow-Origin": "*",
      "X-Content-Type-Options": "nosniff",
      "X-Content-SHA256": hex(object.checksums.sha256),
      "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
    };
    if (!isNotice) headers.Link = "<" + url.origin + "/" + key.split("/").slice(0,4).join("/") + "/NOTICE.txt>; rel=\"license\"";
    return new Response(head ? null : object.body, { headers });
  },
};
