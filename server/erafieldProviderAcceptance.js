import fs from "node:fs";
import path from "node:path";
import net from "node:net";
import { createHash } from "node:crypto";

// A deliberately narrower, finite acceptance scope than an origin allowlist.
// Local operator-controlled evidence, not a signature, credential store or
// guarantee of a provider's billing/token-limit implementation.
export const ACCEPTANCE_STATUS = "approved-private-provider-acceptance";
export const ACCEPTANCE_PREFIX = "erafield-provider-acceptance-";
const recordFields = ["status","version","scopeId","reviewedBy","evidence","endpoint","model","expiresAt","maxRequests","maxRequestBytes","maxOutputTokens"].sort();
const journalFields = ["index","reservedAt","requestBytes","outputCap"].sort();
const nonblank = s => typeof s === "string" && s.trim() === s && s.length > 0;
const object = value => Boolean(value && typeof value === "object" && !Array.isArray(value));
const exactKeys = (value, keys) => object(value) && JSON.stringify(Object.keys(value).sort()) === JSON.stringify(keys);
const integer = (n, min, max) => Number.isSafeInteger(n) && n >= min && n <= max;
const iso = value => typeof value === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value) &&
  Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
const digest = value => createHash("sha256").update(value).digest("hex");

const blockedV4 = new net.BlockList();
for (const [ip,bits] of [
  ["0.0.0.0",8],["10.0.0.0",8],["100.64.0.0",10],["127.0.0.0",8],["169.254.0.0",16],
  ["172.16.0.0",12],["192.0.0.0",24],["192.0.2.0",24],["192.88.99.0",24],["192.168.0.0",16],
  ["198.18.0.0",15],["198.51.100.0",24],["203.0.113.0",24],["224.0.0.0",4],["240.0.0.0",4],
]) blockedV4.addSubnet(ip,bits,"ipv4");

// For this first external acceptance lane only, use public IPv4 DNS answers.
// Do not change the ordinary relay's legitimate LAN/localhost model behavior.
// The native request uses this lookup and disables connection reuse.
export const acceptanceLookup = baseLookup => (hostname, options, callback) => {
  const done = typeof options === "function" ? options : callback;
  const opts = typeof options === "function" ? {} : options;
  baseLookup(hostname, { ...opts, family: 4 }, (error, address, family) => {
    if (error) return done(error);
    const entries = Array.isArray(address) ? address : [{address,family}];
    if (!entries.length || entries.some(e => e?.family !== 4 || net.isIP(e.address) !== 4 || blockedV4.check(e.address,"ipv4"))) {
      return done(new Error("Reviewed provider must resolve to a public IPv4 address."));
    }
    return done(null,address,family);
  });
};

function canonicalDirectory(dir) {
  const stat = fs.lstatSync(dir);
  if (!stat.isDirectory() || stat.isSymbolicLink() || path.relative(fs.realpathSync.native(dir),dir) !== "") {
    throw new Error("Noncanonical provider acceptance directory.");
  }
}
function readRegularBytes(file, max=4096) {
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || stat.size <= 0 || stat.size > max ||
      path.relative(fs.realpathSync.native(file),file) !== "") throw new Error("Invalid provider acceptance journal.");
  return fs.readFileSync(file);
}
const readRegular = file => JSON.parse(readRegularBytes(file).toString("utf8"));
const allowedFields = new Set([
  "model","messages","stream","stream_options","max_tokens","max_completion_tokens","temperature","top_p",
  "frequency_penalty","presence_penalty","stop","seed","tools","tool_choice","response_format","reasoning_effort",
  "prompt_cache_key","n",
]);
function keysWithin(value, keys) {
  return object(value) && Object.keys(value).every(key=>keys.includes(key));
}
function validFunctionCall(call) {
  return exactKeys(call,["function","id","type"]) && call.type === "function" && nonblank(call.id) &&
    exactKeys(call.function,["arguments","name"]) && nonblank(call.function.name) && typeof call.function.arguments === "string";
}
function validMessage(message) {
  if (!object(message)) return false;
  if (["system","user"].includes(message.role)) return exactKeys(message,["content","role"]) && typeof message.content === "string";
  if (message.role === "tool") return exactKeys(message,["content","role","tool_call_id"]) && nonblank(message.tool_call_id) && typeof message.content === "string";
  if (message.role !== "assistant" || !keysWithin(message,["role","content","tool_calls"])) return false;
  if (!Object.hasOwn(message,"tool_calls")) return typeof message.content === "string";
  return (message.content === null || typeof message.content === "string") && Array.isArray(message.tool_calls) && message.tool_calls.length > 0 && message.tool_calls.every(validFunctionCall);
}
function validTool(tool) {
  return exactKeys(tool,["function","type"]) && tool.type === "function" &&
    keysWithin(tool.function,["name","description","parameters","strict"]) && nonblank(tool.function.name) && object(tool.function.parameters) &&
    (!Object.hasOwn(tool.function,"description") || typeof tool.function.description === "string") &&
    (!Object.hasOwn(tool.function,"strict") || typeof tool.function.strict === "boolean");
}
function validFormat(format) {
  if (["text","json_object"].includes(format?.type)) return exactKeys(format,["type"]);
  return exactKeys(format,["json_schema","type"]) && format.type === "json_schema" &&
    keysWithin(format.json_schema,["name","schema","strict","description"]) && nonblank(format.json_schema.name) && object(format.json_schema.schema);
}
function requestLimit(payload, body, record) {
  if (!object(payload) || Object.keys(payload).some(k=>!allowedFields.has(k)) || payload.model !== record.model ||
      !Array.isArray(payload.messages) || payload.messages.length === 0 || !payload.messages.every(validMessage) ||
      typeof body !== "string" || body !== JSON.stringify(payload) ||
      (Object.hasOwn(payload,"stream") && typeof payload.stream !== "boolean") ||
      (Object.hasOwn(payload,"n") && payload.n !== 1) ||
      (Object.hasOwn(payload,"tools") && (!Array.isArray(payload.tools) || !payload.tools.every(validTool))) ||
      (Object.hasOwn(payload,"tool_choice") && !["auto","none","required"].includes(payload.tool_choice)) ||
      (Object.hasOwn(payload,"response_format") && !validFormat(payload.response_format)) ||
      (Object.hasOwn(payload,"stream_options") && (!exactKeys(payload.stream_options,["include_usage"]) || typeof payload.stream_options.include_usage !== "boolean"))) {
    throw new Error("Request is outside the reviewed provider payload scope.");
  }
  const caps = ["max_tokens","max_completion_tokens"].filter(k=>Object.hasOwn(payload,k));
  if (caps.length !== 1 || !integer(payload[caps[0]],1,record.maxOutputTokens)) {
    throw new Error("An explicit reviewed output-token limit is required.");
  }
  const bytes = Buffer.byteLength(body);
  if (bytes > record.maxRequestBytes) throw new Error("Reviewed provider request byte limit exceeded.");
  return {requestBytes:bytes,outputCap:payload[caps[0]]};
}
function checkHeaders(headers, target) {
  if (!object(headers)) throw new Error("Invalid reviewed provider headers.");
  const names = new Set();
  for (const [name,value] of Object.entries(headers)) {
    const key = name.toLowerCase();
    const session = key === "commandcode-session-id" &&
      target.href === "https://api.commandcode.ai/provider/v1/chat/completions" &&
      typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value);
    if (names.has(key) || (!session && !["authorization","content-type","accept"].includes(key)) ||
        typeof value !== "string" || value.length > 8192 || /[\r\n]/.test(value)) throw new Error("Invalid reviewed provider headers.");
    names.add(key);
    if (key === "authorization" && !/^Bearer [^\s]+$/.test(value)) throw new Error("A bearer credential is required.");
    if (key === "content-type" && value !== "application/json") throw new Error("Invalid reviewed provider content type.");
  }
  if (!names.has("authorization")) throw new Error("A bearer credential is required.");
}
export function createProviderAcceptance(record,{dataDir,recordFile,recordBytes,validateOrigin,clock=Date.now}={}) {
  if (!exactKeys(record,recordFields) || record.status !== ACCEPTANCE_STATUS || record.version !== 1 ||
      typeof record.scopeId !== "string" || !/^[a-f0-9]{32}$/.test(record.scopeId) ||
      !nonblank(record.reviewedBy) || !nonblank(record.evidence) || !nonblank(record.model) || record.model.length > 256 ||
      !iso(record.expiresAt) || !integer(record.maxRequests,1,100) ||
      !integer(record.maxRequestBytes,1,2*1024*1024) || !integer(record.maxOutputTokens,1,65536) ||
      !path.isAbsolute(dataDir??"") || !path.isAbsolute(recordFile??"") || path.dirname(recordFile) !== dataDir ||
      !Buffer.isBuffer(recordBytes) || typeof validateOrigin !== "function") {
    throw new Error("Invalid reviewed provider acceptance record.");
  }
  const target = new URL(record.endpoint);
  if (target.href !== record.endpoint || target.protocol !== "https:" || target.port ||
      !/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\.[a-z][a-z0-9-]*$/.test(target.hostname) ||
      net.isIP(target.hostname) || target.username || target.password || target.search || target.hash ||
      !/^\/(?:[A-Za-z0-9_-]+\/)*chat\/completions$/.test(target.pathname)) {
    throw new Error("Reviewed provider acceptance requires one exact HTTPS chat-completions endpoint.");
  }
  validateOrigin(target.origin);
  const scope = path.join(dataDir,ACCEPTANCE_PREFIX+record.scopeId);
  const slots = path.join(scope,"reservations");
  const marker = {scopeId:record.scopeId,recordSha256:digest(recordBytes)};
  // A missing directory/marker or malformed/gapped journal is refused. A
  // separate reviewed operation provisions the scope. This is not protection
  // against a local operator deleting or rolling back valid journal files.
  function readSlots() {
    canonicalDirectory(dataDir);canonicalDirectory(scope);canonicalDirectory(slots);
    if (digest(readRegularBytes(recordFile,16384)) !== marker.recordSha256) throw new Error("Provider acceptance record changed.");
    const actual = readRegular(path.join(scope,"scope.json"));
    if (!exactKeys(actual,["recordSha256","scopeId"]) || actual.scopeId !== marker.scopeId || actual.recordSha256 !== marker.recordSha256 ||
        JSON.stringify(fs.readdirSync(scope).sort()) !== JSON.stringify(["reservations","scope.json"])) throw new Error("Provider acceptance scope changed.");
    const files = fs.readdirSync(slots).sort();
    if (files.length > record.maxRequests) throw new Error("Invalid provider acceptance journal.");
    for (let i=0;i<files.length;i++) {
      const expected = String(i+1).padStart(4,"0")+".json";
      if (files[i] !== expected) throw new Error("Invalid provider acceptance journal sequence.");
      const row = readRegular(path.join(slots,expected));
      if (!exactKeys(row,journalFields) || row.index !== i+1 || !iso(row.reservedAt) ||
          !integer(row.requestBytes,1,record.maxRequestBytes) || !integer(row.outputCap,1,record.maxOutputTokens)) throw new Error("Invalid provider acceptance reservation.");
    }
    return files.length;
  }
  readSlots();
  const expires = Date.parse(record.expiresAt);
  const allows = (url,method) => {
    try { return method === "POST" && new URL(url).href === target.href && clock() < expires; }
    catch { return false; }
  };
  function reserve({url,method,headers,payload,body}) {
    if (!allows(url,method)) throw new Error("Provider acceptance scope is unavailable.");
    checkHeaders(headers, target);
    const limits = requestLimit(payload,body,record);
    const count = readSlots();
    if (count >= record.maxRequests) throw new Error("Reviewed provider request budget is exhausted.");
    const now = clock();
    if (!Number.isFinite(now) || now >= expires) throw new Error("Provider acceptance scope has expired.");
    const index = count+1;
    // Synchronous exclusive creation is a durable attempt reservation BEFORE
    // transport. Failure/cancellation cannot refund it. A torn file or racing
    // reservation fails closed; no automatic recovery or reuse.
    const file = path.join(slots,String(index).padStart(4,"0")+".json");
    const fd = fs.openSync(file,"wx",0o600);
    try {
      fs.writeFileSync(fd,JSON.stringify({index,reservedAt:new Date(now).toISOString(),...limits})+"\n");
      fs.fsyncSync(fd);
    } finally { fs.closeSync(fd); }
  }
  return Object.freeze({allows,reserve,maxRequestBytes:record.maxRequestBytes});
}

 // A set binds every v1 scope to the same exact reviewed record bytes.
 // Model and endpoint jointly select one scope; never fall back across scopes.
export const ACCEPTANCE_SET_STATUS = "approved-private-provider-acceptance-set";
export function createProviderAcceptanceSet(record,options={}) {
  if (!exactKeys(record,["scopes","status","version"]) ||
      record.status!==ACCEPTANCE_SET_STATUS || record.version!==2 ||
      !Array.isArray(record.scopes) || record.scopes.length<2 || record.scopes.length>3 ||
      !Buffer.isBuffer(options.recordBytes)) throw new Error("Invalid reviewed provider acceptance set.");
  const scopes=new Map(),ids=new Set();let total=0,maxRequestBytes=0;
  for (const scope of record.scopes) {
    if (!object(scope) || ids.has(scope.scopeId) ||
        typeof scope.endpoint!=="string" || typeof scope.model!=="string" ||
        !integer(scope.maxRequests,1,100)) throw new Error("Invalid or duplicate provider scope.");
    const key=JSON.stringify([scope.endpoint,scope.model]);
    if (scopes.has(key)) throw new Error("Duplicate provider endpoint and model.");
    total+=scope.maxRequests;
    if (total>100) throw new Error("Aggregate reviewed provider request budget exceeds 100.");
    const acceptance=createProviderAcceptance(scope,options);
    ids.add(scope.scopeId);scopes.set(key,acceptance);
    maxRequestBytes=Math.max(maxRequestBytes,acceptance.maxRequestBytes);
  }
  return Object.freeze({
    maxRequestBytes,
    allows(url,method){return [...scopes.values()].some(scope=>scope.allows(url,method));},
    reserve(request){
      let key;
      try{key=JSON.stringify([new URL(request.url).href,request.payload?.model]);}catch{/* Fall through to the same scope refusal for malformed URLs. */}
      const scope=scopes.get(key);
      if(!scope)throw new Error("Endpoint and model are outside the reviewed provider acceptance set.");
      return scope.reserve(request);
    },
  });
}
