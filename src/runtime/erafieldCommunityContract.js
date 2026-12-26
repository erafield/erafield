// Renderer-only capability probe; the pure contract lives in the packaged server directory.
import { CLOSED_COMMUNITY, COMMUNITY_CAPABILITY_PATH, parseClosedCommunityCapability } from "../../server/erafieldCommunityContract.js";
export * from "../../server/erafieldCommunityContract.js";
export async function readCommunityCapability({request,origin,desktop=false,signal}={}) {
  if (!desktop || origin !== "http://127.0.0.1:4180" || typeof request !== "function") return CLOSED_COMMUNITY;
  try {
    const response = await request(COMMUNITY_CAPABILITY_PATH,{method:"GET",cache:"no-store",credentials:"same-origin",redirect:"error",signal});
    if (response.status !== 200 || response.redirected || response.headers.get("content-type")?.split(";")[0] !== "application/json" || !response.body) return CLOSED_COMMUNITY;
    const reader=response.body.getReader(), chunks=[]; let total=0;
    try {
      while (true) {
        const {done,value}=await reader.read();
        if (done) break;
        if (!(value instanceof Uint8Array) || total+value.byteLength>8192) { await reader.cancel(); return CLOSED_COMMUNITY; }
        chunks.push(value); total+=value.byteLength;
      }
    } finally { reader.releaseLock(); }
    const bytes=new Uint8Array(total); let offset=0;
    for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength;}
    return parseClosedCommunityCapability(JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes))) ?? CLOSED_COMMUNITY;
  } catch { return CLOSED_COMMUNITY; }
}
