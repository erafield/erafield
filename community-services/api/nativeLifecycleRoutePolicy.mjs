// Narrow route policy shared by future reviewed native composition.
// This module is a predicate only; it neither installs a guard nor sends traffic.
import {reviewQuery,actionPath,reviewsPath,WORKSHOP_EDIT_BODY_LIMIT} from './workshopLifecycleContract.mjs';
import {staffModerationPath} from './staffModerationContract.mjs';
const origin='https://api.erafield.net';
export function communityLifecycleRoute(url,method,{workshopLifecycle=false,staffModeration=false,ordinaryWorkshop=false}={}){
 if(typeof ordinaryWorkshop!=='boolean'||typeof workshopLifecycle!=='boolean'||typeof staffModeration!=='boolean'||staffModeration&&!workshopLifecycle)return null;
 try{
  if(!(url instanceof URL)||url.origin!==origin||url.username||url.password||url.hash||url.pathname.includes('%'))return null;
  if(workshopLifecycle&&url.pathname===reviewsPath&&method==='GET'){
   const v=reviewQuery(url);
   // Exact canonical encoding emitted by the trusted client; reject duplicate,
   // encoded, missing, reordered or surplus parameters at this boundary.
   const query=new URLSearchParams({scenarioId:v.scenarioId,versionId:v.versionId});
   if(v.afterId!==null)query.set('afterId',v.afterId);query.set('limit',String(v.limit));
   if(url.search!=='?'+query.toString())return null;
   return Object.freeze({kind:'workshop-reviews',private:false,requestLimit:0,responseLimit:256000});
  }
  if(url.href.includes('?')||method!=='POST')return null;
  if(workshopLifecycle&&url.pathname===actionPath)return Object.freeze({kind:'workshop-actions',private:true,requestLimit:ordinaryWorkshop?WORKSHOP_EDIT_BODY_LIMIT:16384,responseLimit:256000});
  if(staffModeration&&url.pathname===staffModerationPath)return Object.freeze({kind:'staff-moderation',private:true,requestLimit:8192,responseLimit:512000});
 }catch{}
 return null;
}
