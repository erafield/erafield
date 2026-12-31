// Keep each SDK instance and its PKCE verifier entirely server-side.
// The browser receives only a revocable opaque cookie.
import {createRestoreQueue} from "./restoreQueue.mjs";
import {validFlagSubmission} from "../../electron/erafieldOrdinaryWorkshopLane.mjs";
import {createHash, randomBytes} from "node:crypto";
import {createClient} from "@supabase/supabase-js";
import {createWorkshopLifecycleClient} from "../client/workshopLifecycleClient.mjs";
import {createAccountSessionClient} from "../client/accountSessionClient.mjs";
import {withVerifiedUpload} from "../validation/portableUpload.mjs";
import {inspectOrdinaryWorkshopZip} from "../validation/zipEnvelope.mjs";
import {createPublicWebCommunityEdge} from "../../server/erafieldWebCommunityEdge.js";
import {CATALOGUE_SERVICE_ORIGIN as api} from "../../server/erafieldPublicCatalogueContract.js";

export const BROWSER_STAGING_ORIGIN = "https://staging.erafield.net";
export const BROWSER_RELEASE_ORIGIN = "https://erafield.net";
const provider = "https://dojiwnpjggufhpimpzmz.supabase.co";
const random = () => randomBytes(32).toString("hex");
const hash = data => createHash("sha256").update(data).digest("hex");
const valid = value => { if (!value) throw Error("Invalid browser operation"); };
const uuid = value => typeof value === "string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);
const headers = {"Cache-Control":"no-store", "X-Content-Type-Options":"nosniff", "Referrer-Policy":"no-referrer"};
const json = (body,status=200,extra={}) => Response.json(body,{status,headers:{...headers,...extra}});
const failed = (phase="unavailable",code=503) => json({phase,assurance:null},code);
const cookie = (key,id,seconds) => "__Host-ef-" + key + "=" + id + "; Max-Age=" + seconds + "; Path=/; HttpOnly; Secure; SameSite=" + (key==="login"?"Lax":"Strict");
const readCookie = (request,name) => {
  const match = request.headers.get("cookie")?.split(/;\s*/).filter(x=>x.startsWith("__Host-ef-"+name+"="));
  const value = match?.length===1 && match[0].split("=")[1];
  return /^[a-f0-9]{64}$/.test(value) ? value : null;
};
class BodyLimit extends Error {}
async function read(message,limit) {
  valid(message.body);
  if (!(Number(message.headers.get("content-length")||0)<=limit)) {
    await message.body.cancel().catch(()=>{});
    throw new BodyLimit();
  }
  const chunks = [];
  let length = 0;
  for await (const chunk of message.body) {
    length += chunk.length;
    if (length>limit) throw new BodyLimit();
    chunks.push(chunk);
  }
  return Buffer.concat(chunks,length);
}
const parse = async (message,limit) => JSON.parse((await read(message,limit)).toString("utf8"));
const validPublishableKey = value => typeof value==="string" && value===value.trim() && /^sb_publishable_[a-zA-Z0-9_-]+$/.test(value);

function createLogin(publishableKey, request = fetch) {
  valid(validPublishableKey(publishableKey));
  const storage = new Map();
  return createClient(provider,publishableKey,{auth:{
    persistSession:true,autoRefreshToken:false,detectSessionInUrl:false,flowType:"pkce",
    storage:{getItem:key=>storage.get(key)??null,setItem:(k,v)=>storage.set(k,v),removeItem:key=>storage.delete(key)}
  }, global:{fetch:(input,init)=>request(new Request(input,{
    ...init,credentials:"omit",cache:"no-store",redirect:"error",signal:AbortSignal.timeout(15000)
  }))}}).auth;
}

function pinnedTransport(origin, request) {
  valid(typeof request==="function");
  return async input => {
    valid(new URL(input.url).origin===origin && input.redirect==="error");
    const response = await request(input);
    if (!(response instanceof Response) || response.redirected ||
        (response.status>=300 && response.status<400) || (response.url && response.url!==input.url)) {
      await response?.body?.cancel().catch(()=>{});
      throw Error("Rejected browser service response");
    }
    return response;
  };
}

export function createBrowserGateway(options) {
  valid(options.origin===BROWSER_STAGING_ORIGIN);
  return composeBrowserGateway(options);
}

// HTTP release wiring must admit the trusted bridge before invoking this gateway.
export function createReleaseBrowserGateway({gameVersion,publishableKey,request=fetch,authRequest=fetch}={}) {
  valid(typeof gameVersion==="string" && gameVersion===gameVersion.trim() && gameVersion.length<=128 &&
    /^(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)$/.test(gameVersion) && validPublishableKey(publishableKey));
  const authTransport = pinnedTransport(provider,authRequest);
  return composeBrowserGateway({
    origin:BROWSER_RELEASE_ORIGIN,gameVersion,publishableKey,
    authFactory:key=>createLogin(key,authTransport),request:pinnedTransport(api,request)
  });
}

function composeBrowserGateway({origin,gameVersion,publishableKey,authFactory=createLogin,request=fetch,now=Date.now}) {
  valid(typeof gameVersion==="string" && gameVersion.length>0);
  const publicRead = req => {
    req.headers.set("accept-encoding","identity");
    return request(req);
  };
  const catalogue = createPublicWebCommunityEdge({origin,request:publicRead,packageRequest:publicRead,staticHandler:()=>failed("not_found",404)});
  const pending = new Map(), sessions = new Map();
  function sweep() {
    for (const map of [pending,sessions]) for (const [id,entry] of map)
      if (now()>=entry.expires) map.delete(id);
  }
  const redirect = (ok,id) => {
    const response = new Response(null,{status:303,headers:{...headers,Location:origin+"/play/#"+(ok?"signed-in":"login-failed")}});
    response.headers.append("Set-Cookie",cookie("login","",0));
    if (ok) response.headers.append("Set-Cookie",cookie("session",id,28800));
    return response;
  };
  // A verified factor blocks the normal AAL1 binding. Complete provider
  // sign-in in a restricted continuation. Discovery never grants app access.
  const prompt = entry => json({phase:"session_invalid",assurance:null,authenticatorEpoch:entry.challenge.epoch});
  async function verifiedFactor(entry,token) {
    if (typeof entry.auth.getUser!=="function" || !entry.auth.mfa || !token) return null;
    const {data,error} = await entry.auth.getUser(token);
    const user = data?.user;
    if (error || !uuid(entry.subject) || user?.id!==entry.subject || user.is_anonymous!==false ||
        !user.email_confirmed_at || !(Date.parse(user.email_confirmed_at)<=now())) return null;
    const factors = user.factors?.filter(f=>f.factor_type==="totp" && f.status==="verified" && uuid(f.id));
    return factors?.length===1 ? factors[0].id : null;
  }
  async function continueSignIn(req,key,entry,action) {
    const challenge = entry.challenge;
    const active = () => sessions.get(key)===entry && now()<entry.expires && !req.signal.aborted;
    const end = () => {
      sessions.delete(key);
      return failed("session_changed",409);
    };
    if (action==="session") return prompt(entry);
    if (req.headers.get("x-erafield-epoch")!==challenge.epoch) return failed("session_changed",409);
    if (action==="logout") {
      sessions.delete(key);
      try { await entry.auth.signOut({scope:"local"}); } catch { /* locally revoked */ }
      return json({phase:"complete"});
    }
    if (action!=="verify-authenticator") return failed("forbidden",403);
    const input = await parse(req,64);
    if (!input || Object.keys(input).length!==1 || typeof input.code!=="string" || !/^[0-9]{6}$/.test(input.code))
      return failed("invalid_input",400);
    if (!active()) return failed("session_changed",409);
    if (challenge.busy) return failed("busy",429);
    challenge.busy = true;
    try {
      if (++challenge.attempts>5) return end();
      const session = await entry.auth.getSession();
      const before = session.data?.session;
      if (session.error || before?.user?.id!==entry.subject || !active() ||
          await verifiedFactor(entry,before.access_token)!==challenge.factor || !active()) return end();
      const factorId = challenge.factor;
      const started = await entry.auth.mfa.challenge({factorId});
      if (!active() || started.error || !uuid(started.data?.id) || started.data.type!=="totp") return end();
      const verified = await entry.auth.mfa.verify({factorId,challengeId:started.data.id,code:input.code});
      if (!active()) return end();
      if (verified.error) return challenge.attempts>=5 ? end() : failed("rejected",400);
      // The SDK updates its own session. Verify the upgraded token independently
      // against the application binding before issuing a new opaque cookie.
      const after = await entry.auth.getSession();
      const upgraded = after.data?.session;
      if (!active() || after.error || upgraded?.user?.id!==entry.subject ||
          upgraded.access_token===before.access_token || upgraded.access_token!==verified.data?.access_token ||
          await verifiedFactor(entry,upgraded.access_token)!==factorId || !active()) return end();
      const checked = await createAccountSessionClient({origin:api,getSession:async()=>after,request}).verifyFresh();
      if (!active() || checked.phase!=="verified" || !checked.account.emailVerified ||
          !checked.account.profileComplete || !checked.account.mfaSatisfied) return end();
      const next = random();
      sessions.delete(key);
      sessions.set(next,{auth:entry.auth,subject:entry.subject,owner:checked.account.accountId,
        epoch:random().slice(0,32),setupEpoch:random().slice(0,32),expires:now()+28800000});
      return json({phase:"complete"},200,{"Set-Cookie":cookie("session",next,28800)});
    } catch { return end(); }
    finally { challenge.busy = false; }
  }
  async function callback(req,url) {
    const id = readCookie(req,"login"), login = pending.get(id);
    if (!login || url.searchParams.getAll("state").length!==1 || url.searchParams.get("state")!==login.nonce) return redirect(false);
    pending.delete(id);
    try {
      // The session cookie is Strict and may be absent on the OAuth return.
      // Bind the switch to the still-live session recorded when login began.
      const active = () => !login.previous || sessions.get(login.previous)?.expires > now();
      valid(active() && !url.searchParams.has("error"));
      const code = url.searchParams.get("code");
      valid(code && code.length<=2048 && url.searchParams.getAll("code").length===1);
      const {data,error} = await login.auth.exchangeCodeForSession(code);
      valid(!error && data.session && active() && sessions.size<256 && login.expires>now());
      if (origin===BROWSER_RELEASE_ORIGIN) valid(uuid(data.session.user?.id));
      const key = random();
      sessions.delete(login.previous);
      sessions.set(key,{auth:login.auth,subject:data.session.user?.id,epoch:random().slice(0,32),
        setupEpoch:random().slice(0,32),continueUntil:now()+300000,expires:now()+28800000});
      return redirect(true,key);
    } catch { return redirect(false); }
  }
  return async req => {
    const url = new URL(req.url);
    if (url.origin!==origin) return failed("forbidden",403);
    if (url.pathname.startsWith("/v1/")) {
      const response = await catalogue(req);
      if (!response.ok || !url.pathname.endsWith("/package") || req.headers.get("x-erafield-install")!=="1")
        return response;
      try {
        const bytes = await read(response,50000000);
        const checked = await inspectOrdinaryWorkshopZip(bytes);
        valid(checked.sha256===response.headers.get("x-content-sha256"));
        const out = new Response(bytes,{headers:response.headers});
        out.headers.set("X-Erafield-Inspected","ordinary-workshop");
        return out;
      } catch { return failed("invalid_archive",422); }
    }
    sweep();
    if (url.pathname==="/play-services/callback" && req.method==="GET") return callback(req,url);
    if (!url.pathname.startsWith("/play-services/") || url.search || req.method!=="POST" ||
        req.headers.get("origin")!==origin || req.headers.get("x-erafield-web")!=="1" ||
        (req.headers.get("sec-fetch-site")??"same-origin")!=="same-origin" || req.headers.has("content-encoding")) return failed("forbidden",403);
    const action = url.pathname.slice("/play-services/".length);
    const upload = action.startsWith("backup/") && uuid(action.slice(7));
    const key = readCookie(req,"session"), entry = sessions.get(key);
    if (req.headers.get("content-type")!==(upload?"application/zip":"application/json")) return failed("invalid_input",415);
    try {
      if (action==="login") {
        const {provider:name} = await parse(req,256);
        if (!["discord","google"].includes(name)) return failed("invalid_input",400);
        if (pending.size>=128) return failed("busy",429);
        const auth = authFactory(publishableKey), nonce = random(), id = random();
        const {data,error} = await auth.signInWithOAuth({provider:name,options:{
          redirectTo:origin+"/play-services/callback?state="+nonce,skipBrowserRedirect:true
        }});
        valid(!error && new URL(data.url).origin===provider);
        pending.set(id,{auth,nonce,previous:entry?key:null,expires:now()+300000});
        return json({location:data.url},200,{"Set-Cookie":cookie("login",id,300)});
      }
      if (action==="reviews") {
        const client = createWorkshopLifecycleClient({request,getSession:async()=>null,getAccountState:()=>null});
        return json(await client.reviews(await parse(req,1024)));
      }
      if (!entry) return failed("signed_out",401);
      if (entry.challenge) return await continueSignIn(req,key,entry,action);
      const current = () => sessions.get(key)===entry && !entry.challenge && now()<entry.expires && !req.signal.aborted;
      const epoch = req.headers.get("x-erafield-epoch");
      const setup = entry.incomplete && ["profile","logout"].includes(action);
      if (action!=="session" && epoch!==(setup?entry.setupEpoch:entry.epoch))
        return failed("session_changed",409);
      if (action==="logout") {
        sessions.delete(key);
        // A delayed logout response must not erase a newer tab's session cookie.
        // Its opaque value is unusable immediately and expires or is replaced on login.
        try { await entry.auth.signOut({scope:"local"}); } catch { /* local session already revoked */ }
        return json({phase:"complete"});
      }
      const result = await entry.auth.getSession();
      const session = createAccountSessionClient({origin:api,getSession:async()=>result,request});
      const {phase,account} = await session.verifyFresh();
      const subject = result?.data?.session?.user?.id;
      if (!current() || (entry.subject && entry.subject!==subject)) return failed("session_changed",409);
      const call = async (path,method="GET",input=null,zip=false) => {
        valid(current());
        const body = input===null ? null : zip?input:Buffer.from(JSON.stringify(input));
        const response = await request(new Request(api+path,{
          method,body,redirect:"error",credentials:"omit",cache:"no-store",
          signal:AbortSignal.any([req.signal,AbortSignal.timeout(90000)]),
          headers:{Authorization:"Bearer "+result.data.session.access_token,Accept:zip&&!body?"application/zip":"application/json",
            "Accept-Encoding":"identity",...(body?{"Content-Type":zip?"application/zip":"application/json","Content-Length":String(body.length)}:{})}
        }));
        if (!current() || response.redirected || (response.url && response.url!==api+path)) {
          await response.body?.cancel().catch(()=>{});
          throw Error("Rejected private response");
        }
        return response;
      };
      // The desktop identity service cannot issue a canonical account until
      // onboarding commits. A 401 alone never proves eligibility. Only the
      // profile service can confirm a fresh, verified, still-unbound subject.
      let onboarding = false;
      if (phase==="session_invalid" && !entry.owner && uuid(entry.subject) &&
          (action==="session" || (action==="profile" && setup))) {
        const r = await call("/v1/me/profile");
        if (r.status===401) {
          if (action==="session" && current() && now()<entry.continueUntil && !entry.incomplete) {
            const factor = await verifiedFactor(entry,result.data.session.access_token);
            if (factor && current() && !entry.owner && now()<entry.continueUntil) {
              entry.challenge = {factor,epoch:random().slice(0,32),attempts:0,busy:false};
              entry.expires = entry.continueUntil;
              return prompt(entry);
            }
          }
          return failed("session_invalid",401);
        }
        valid(r.status===200 && r.headers.get("cache-control")==="no-store" &&
          r.headers.get("content-type")?.split(";")[0]==="application/json");
        const profile = await parse(r,4096);
        valid(current() && profile.schemaVersion===1 && profile.phase==="profile_required" &&
          Object.keys(profile).length===2 && !entry.owner);
        onboarding = true;
      }
      if (!onboarding) {
        if (phase!=="verified") return failed(phase==="unavailable"?"unavailable":"session_invalid",phase==="unavailable"?503:401);
        if (entry.owner && entry.owner!==account.accountId) return failed("session_changed",409);
        entry.owner = account.accountId;
      }
      if (action==="session") {
        const {emailVerified,profileComplete,mfaSatisfied} = onboarding
          ? {emailVerified:true,profileComplete:false,mfaSatisfied:false} : account;
        const assurance = {emailVerified,profileComplete,mfaSatisfied};
        entry.incomplete = !emailVerified || !profileComplete;
        if (entry.incomplete) return json({phase:"verified",assurance,setupEpoch:entry.setupEpoch});
        const r = await call("/v1/me/profile");
        const profile = await parse(r,4096);
        valid(current() && r.ok && profile.schemaVersion===1 && profile.phase==="complete" && /^[a-zA-Z0-9][a-zA-Z0-9_]{1,22}[a-zA-Z0-9]$/.test(profile.username));
        return json({phase:"verified",assurance:{...assurance,username:profile.username},presentationEpoch:entry.epoch});
      }
      if (action==="profile" && setup && (onboarding || (account.emailVerified && !account.profileComplete))) {
        const {username} = await parse(req,512);
        const response = await call("/v1/me/profile","POST",{username});
        const profile = await parse(response,4096);
        valid(current());
        if (response.status===400 && profile.error?.code==="INVALID_USERNAME") return failed("invalid_username",400);
        if (response.status===409 && profile.error?.code==="USERNAME_UNAVAILABLE") return failed("username_unavailable",409);
        if (response.status===409 && profile.error?.code==="PROFILE_ALREADY_EXISTS") return failed("session_changed",409);
        if (response.status===401) return failed("session_invalid",401);
        valid(response.ok && profile.schemaVersion===1 && profile.phase==="complete" && profile.username===username);
        return json({phase:"complete"});
      }
      if (!account.emailVerified || !account.profileComplete || (epoch!==entry.epoch)) return failed("sign_in_required",403);
      if (action==="workshop") {
        const state = {phase:"verified",account};
        const client = createWorkshopLifecycleClient({
          request:raw=>{valid(current());return request(raw);},getSession:async()=>result,
          getAccountState:()=>current()?state:null,savedScenarios:true,ordinaryWorkshop:true
        });
        const outcome = await client.action(await parse(req,2690000));
        return current()?json(outcome):failed("session_changed",409);
      }
      const response = await privateOperation({req,action,call,upload,account,gameVersion,current});
      if (current()) return response;
      await response.body?.cancel().catch(()=>{});
      return failed("session_changed",409);
    } catch { return failed(); }
  };
}

async function privateOperation({req,action,call,upload,account,gameVersion,current}) {
  if (action==="flag") {
    const data = await parse(req,2690000);
    if (!validFlagSubmission(data)) return failed("invalid_input",400);
    const activity = ["rate","save"].includes(data.action);
    const r = await call(activity?"/v1/flags/activity":"/v1/flags/publish","POST",data);
    if (!r.ok) return failed(r.status===429?"quota":r.status>=500?"outcome_unknown":"rejected",r.status);
    const value = await parse(r,4096);
    const pack = ["publish-pack","withdraw-pack"].includes(data.action);
    const confirmed = value.schemaVersion===1 && (pack ? uuid(data.packId) && value.packId===data.packId :
      activity || data.action==="withdraw" ? uuid(data.flagId) && value.flagId===data.flagId :
      uuid(value.flagId) && value.assetSha256===hash(Buffer.from(data.imageBase64,"base64")));
    return json({phase:confirmed?"committed":"outcome_unknown"});
  }
  const base = "/v1/me/cloud/portable";
  if (action==="history") {
    const r = await call(base);
    if (!r.ok) return failed("disabled");
    const {used,revisions} = await parse(r,4000000);
    valid(Number.isSafeInteger(used) && used>=0 && Array.isArray(revisions));
    const rows = revisions.map(({revisionId,campaignId,baseRevisionId,bytes,sha256,current,name,scenario,date,createdAt}) => {
      valid(uuid(revisionId) && uuid(campaignId) && (baseRevisionId===null || uuid(baseRevisionId)) &&
        Number.isSafeInteger(bytes) && bytes>0 && bytes<=50000000 && /^[a-f0-9]{64}$/.test(sha256));
      return {revisionId,campaignId,baseRevisionId,bytes,sha256,current,name,scenario,date,createdAt};
    });
    return json({phase:"history",value:{used,revisions:rows,scope:hash("browser-backup/"+account.accountId),gameVersion}});
  }
  if (action==="restore") return restore({req,call,current,base});
  if (upload) return uploadSave({req,action,call,current,base});
  return failed("not_found",404);
}

// Bound incoming bodies as well as worker jobs. Readers never wait for an
// upload worker, and an abandoned upload cannot hold a reservation indefinitely.
let uploading=0;
async function uploadSave({req,action,call,current,base}) {
  if (!current()) return failed("session_changed",409);
  if (uploading>=2) {
    void req.body?.cancel().catch(()=>{});
    return failed("busy",429);
  }
  uploading++;
  try {
    const bytes=await readUploadBody(req);
    if (!current()) return failed("session_changed",409);
    const r=await withVerifiedUpload(bytes,req.signal,() => {
      valid(current());
      return call(base+"/"+action.slice(7),"PUT",bytes,true);
    });
    if (!current()) return failed("session_changed",409);
    const result=await parse(r,4096);
    if (!r.ok) return failed(result?.error?.code==="CLOUD_QUOTA_EXCEEDED"?"quota":r.status>=500?"outcome_unknown":"rejected",r.status);
    valid(uuid(result.revisionId) && ["advanced","conflict"].includes(result.outcome));
    return json({phase:"uploaded",value:{revisionId:result.revisionId,outcome:result.outcome}});
  } catch (error) {
    if (!current()) return failed("session_changed",409);
    if (error instanceof BodyLimit || error?.code==="RESTORE_INVALID_ARCHIVE") return failed("invalid_save",400);
    if (error?.code==="RESTORE_BUSY") return failed("busy",429);
    return failed();
  } finally { uploading--; }
}

async function readUploadBody(req) {
  if (!req.body) throw new BodyLimit();
  const reader=req.body.getReader();
  const signal=AbortSignal.any([req.signal,AbortSignal.timeout(90_000)]);
  const cancel=()=>{ void reader.cancel().catch(()=>{}); };
  signal.addEventListener("abort",cancel,{once:true});
  try {
    const length=req.headers.get("content-length");
    if (length!==null && (!/^[1-9][0-9]{0,7}$/.test(length) || Number(length)>50_000_000)) throw new BodyLimit();
    const parts=[];
    let size=0;
    for (;;) {
      signal.throwIfAborted();
      const {done,value}=await reader.read();
      signal.throwIfAborted();
      if (done) break;
      if (!(value instanceof Uint8Array) || (size+=value.byteLength)>50_000_000) throw new BodyLimit();
      parts.push(value);
    }
    if (!size || (length!==null && size!==Number(length))) throw new BodyLimit();
    return Buffer.concat(parts,size);
  } catch (error) {
    cancel();
    throw error;
  } finally {
    signal.removeEventListener("abort",cancel);
    reader.releaseLock();
  }
}

// All sessions in this process share one worker and at most two restore
// reservations. Reserve before reading storage, including while a slow client
// is still draining the result. Never retain a decoded save for another request.
const restores = createRestoreQueue();
let reserved = 0;
async function restore({req,call,current,base}) {
  const {id,sha256} = await parse(req,512);
  valid(uuid(id) && typeof sha256==="string" && /^[a-f0-9]{64}$/.test(sha256));
  if (!current()) return failed("session_changed",409);
  if (reserved>=2) return failed("busy",429);
  reserved++;
  let handedOff=false;
  try {
    const r = await call(base+"/"+id,"GET",null,true);
    if (!r.ok) {
      await r.body?.cancel().catch(()=>{});
      return failed("not_found",404);
    }
    if (r.headers.get("content-type")!=="application/zip" || r.headers.get("x-content-sha256")!==sha256) {
      await r.body?.cancel().catch(()=>{});
      return failed("invalid_save",422);
    }
    const bytes = await read(r,50_000_000);
    if (!bytes.length || hash(bytes)!==sha256) return failed("invalid_save",422);
    if (!current()) return failed("session_changed",409);
    // Small Node Buffers can share a slab. Transfer only the verified range.
    const archive=bytes.byteOffset===0 && bytes.buffer.byteLength===bytes.byteLength
      ? bytes.buffer : bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength);
    const body=await restores.run(archive,req.signal);
    if (!current()) return failed("session_changed",409);
    const result=restoreResponse(body,req.signal,current);
    handedOff=true;
    return result;
  } catch (error) {
    if (!current()) return failed("session_changed",409);
    if (error instanceof BodyLimit || error?.code==="RESTORE_INVALID_ARCHIVE") return failed("invalid_save",422);
    if (error?.code==="RESTORE_BUSY") return failed("busy",429);
    return failed();
  } finally {
    if (!handedOff) reserved--;
  }
}

function restoreResponse(body,signal,current) {
  let offset=0, controller, deadline, finished=false;
  function release() {
    if (finished) return;
    finished=true;
    clearTimeout(deadline);
    signal.removeEventListener("abort",stop);
    reserved--;
  }
  function stop() {
    if (!finished) {
      release();
      controller.error(Error("Restore interrupted"));
    }
  }
  const stream=new ReadableStream({
    start(c) {
      controller=c;
      signal.addEventListener("abort",stop,{once:true});
      deadline=setTimeout(stop,90_000);
      deadline.unref();
    },
    pull(c) {
      if (!current()) return stop();
      const size=Math.min(128*1024,body.byteLength-offset);
      c.enqueue(new Uint8Array(body,offset,size));
      offset+=size;
      if (offset===body.byteLength) {
        c.close();
        release();
      }
    },
    cancel:release
  },{highWaterMark:0});
  return new Response(stream,{headers:{...headers,"Content-Type":"application/json"}});
}
