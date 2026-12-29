// Staging-only main-process transport. The renderer never receives a token.
const endpoint = "https://staging.erafield.net/desktop-api/";
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const failed = code => Object.assign(new Error("Staging session unavailable"), {code});

export class RestoreHttpError extends Error {
  constructor(status, code) {
    super("Staging session unavailable");
    this.status = status;
    this.code = code;
  }
}

export async function connectDesktop(code) {
  if(typeof code!=="string" || !/^[\w-]{32}$/.test(code)) throw failed("bad_code");
  let session, epoch, closed=false;
  const current = () => !closed && !!session && session.expires>Date.now();
  async function request(action,input) {
    const connect = action==="connect", upload=action.startsWith("backup/");
    const type = connect ? "text/plain" : upload ? "application/zip" : "application/json";
    const headers={"x-ef-desktop":"1","content-type":type};
    if(!connect){
      if(!current())throw failed("session_changed");
      headers.authorization="Bearer "+session.token;
      if(epoch)headers["x-erafield-epoch"]=epoch;
    }
    const body = connect||upload ? input : JSON.stringify(input);
    const response=await fetch(endpoint+action,{method:"POST",headers,body,redirect:"error",credentials:"omit",
      cache:"no-store",signal:AbortSignal.timeout(action==="logout"?4500:action==="connect"?15000:90000)});
    if(response.status===401||response.status===409)closed=true;
    if(!response.ok||response.headers.get("content-type")?.split(";")[0]!=="application/json"){
      const code=closed?"session_changed":response.status===429?"busy":connect?"bad_code":"unavailable";
      const cancelling=response.body?.cancel();
      if(action==="restore"){
        // A body reset must not replace the status of an auth rejection.
        await cancelling?.catch(()=>{});
        if(!response.ok)throw new RestoreHttpError(response.status,code);
      }else{
        await cancelling;
      }
      throw failed(code);
    }
    const max = action==="restore"?200000000:action==="history"?4000000:4096;
    let size=0;
    const chunks=[];
    for await(const part of response.body){
      size+=part.byteLength;
      if(size>max)throw failed("invalid_response");
      chunks.push(part);
    }
    if(!connect&&!current())throw failed("session_changed");
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  }
  async function logout(){
    try{if(current())await request("logout",{});}finally{closed=true;session=null;}
  }
  const grant=await request("connect",code);
  if(!/^[a-f0-9]{64}$/.test(grant?.token)||!uuid.test(grant.ownerId)||
     !/^(?:Google|Discord)_[a-f0-9]{8}$/.test(grant.name)||grant.name.slice(-8)!==grant.ownerId.slice(0,8)||
     !Number.isSafeInteger(grant.expires)||grant.expires<=Date.now()||grant.expires>Date.now()+1900000)
    throw failed("invalid_response");
  const {name,ownerId,expires}=grant;
  session=grant;
  async function verifiedEpoch(){
    const identity=await request("session",{});
    const a=identity?.assurance;
    if(identity?.phase!=="verified"||a?.emailVerified!==true||a.profileComplete!==true||
       a.username!==name||!/^[a-f0-9]{32}$/.test(identity.presentationEpoch)||
       (epoch&&identity.presentationEpoch!==epoch))throw failed("session_changed");
    return identity.presentationEpoch;
  }
  try {
    epoch=await verifiedEpoch();
  }catch(e){await logout().catch(()=>{});throw e;}
  async function checkSession(){
    try{
      await verifiedEpoch();
      if(!current())throw failed("session_changed");
      return true;
    }catch(error){
      closed=true;
      session=null;
      throw error;
    }
  }
  async function send(action,body={}) {
    if(typeof action!=="string")throw failed("invalid_operation");
    if(action==="history")return request("history",{});
    if(action==="restore"&&uuid.test(body?.id)&&/^[a-f0-9]{64}$/.test(body?.sha256)){
      return request("restore",{id:body.id,sha256:body.sha256});
    }
    if(action.startsWith("backup/")&&uuid.test(action.slice(7))&&body instanceof Uint8Array&&body.length>0&&body.length<=50000000)
      return request(action,body);
    throw failed("invalid_operation");
  }
  return Object.freeze({name,ownerId,expires,current,send,logout,checkSession});
}
