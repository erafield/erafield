// Pure deployment configuration projection. Reads only explicitly supplied
// staging variables; never searches a workstation, profile, or other process.
import path from "node:path";
import {STAGING_READ_ORIGIN} from "../api/alphaStagingReadService.mjs";
const invalid=()=>Error("INVALID_ALPHA_STAGING_CONFIGURATION");
export function parseAlphaReadDeploymentEnvironment(env){
 if(!env||typeof env!=="object")throw invalid();
 const {
  ERAFIELD_COMMUNITY_ORIGIN:origin,ERAFIELD_COMMUNITY_PORT:portText,
  ERAFIELD_COMMUNITY_CATALOGUE_PASSWORD:cataloguePassword,
  ERAFIELD_COMMUNITY_SESSION_PASSWORD:sessionPassword,
  ERAFIELD_COMMUNITY_PUBLISHABLE_KEY:publishableKey,
  ERAFIELD_COMMUNITY_ALLOWED_SUBJECTS:subjectText,
  ERAFIELD_COMMUNITY_TLS_KEY_FILE:keyFile,ERAFIELD_COMMUNITY_TLS_CERT_FILE:certFile
 }=env;
 const password=v=>typeof v==="string"&&v.length>=32&&v.length<=128&&!/[^\x21-\x7e]/.test(v);
 const uuid=v=>typeof v==="string"&&v.length===36&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(v)&&v!=="00000000-0000-0000-0000-000000000000";
 const absolute=v=>typeof v==="string"&&v.length<=1024&&path.isAbsolute(v)&&!v.includes("\0");
 if(origin!==STAGING_READ_ORIGIN||typeof portText!=="string"||!/^[1-9][0-9]{3,4}$/.test(portText)||Number(portText)<1024||Number(portText)>65535||
 !password(cataloguePassword)||!password(sessionPassword)||cataloguePassword===sessionPassword||
 typeof publishableKey!=="string"||publishableKey.length>256||!/^sb_publishable_[A-Za-z0-9_-]+$/.test(publishableKey)||
 typeof subjectText!=="string"||subjectText.length>110||!absolute(keyFile)||!absolute(certFile)||keyFile===certFile)throw invalid();
 const allowedSubjects=subjectText.split(",");
 if(allowedSubjects.length<1||allowedSubjects.length>3||!allowedSubjects.every(uuid)||new Set(allowedSubjects).size!==allowedSubjects.length)throw invalid();
 return Object.freeze({port:Number(portText),keyFile,certFile,config:Object.freeze({origin,cataloguePassword,sessionPassword,publishableKey,allowedSubjects:Object.freeze(allowedSubjects)})});
}
