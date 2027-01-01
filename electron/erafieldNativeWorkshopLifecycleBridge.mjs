// Native lifecycle IPC adapter. Only a separately admitted host can install it.
// No general request channel, provider token, actor claim or storage path.
const origin='http://127.0.0.1:4180';
const exact=(v,k)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const phase=p=>Object.freeze({phase:p});
const methods=['on','removeListener','isDestroyed'];
const resultPhases=new Set(['sign_in_required','account_incomplete','invalid_input','busy','unavailable','session_changed','session_invalid','outcome_unknown','mfa_required']);
const has=(v,k)=>Object.hasOwn(v,k);
function page(v,input,project,key){
 if(!exact(v,['items','next'])||!Array.isArray(v.items)||v.items.length>input.limit||v.next!==null&&(v.items.length!==input.limit||v.next!==v.items.at(-1)?.[key]))throw Error();
 return {items:project(v.items,input).items,next:v.next};
}
function projectWorkshop(v,i,c){
 if(i.operation==='savedScenarios'||i.operation==='ownPublications'||i.operation==='ownVersions')return page(v,i,c.actionProjection,i.operation==='ownVersions'?'ordinal':'scenarioId');
 if(i.operation==='ownReview'){if(!exact(v,['review']))throw Error();return c.actionProjection(v.review,i);}
 if(i.operation==='removeBookmark'){if(!exact(v,['enabled']))throw Error();return c.actionProjection(v.enabled,i);}
 if(i.operation==='writeReview'){if(!exact(v,['revisionId']))throw Error();return c.actionProjection(v.revisionId,i);}
 if(i.operation==='reportReview'){if(!exact(v,['reportId']))throw Error();return c.actionProjection(v.reportId,i);}
 return c.actionProjection(v,i);
}
export function installNativeWorkshopLifecycleBridge({ipcMain,webContents,accountRuntime,workshop=null,staff=null,workshopContract=null,staffContract=null,savedScenarios=false,assertAdmitted}={}){
 if(typeof ipcMain?.handle!=='function'||typeof ipcMain?.removeHandler!=='function'||!webContents||!methods.every(k=>typeof webContents[k]==='function')||webContents.isDestroyed()||typeof accountRuntime?.sessionClient?.getState!=='function'||typeof accountRuntime.subscribeSessionChange!=='function'||typeof assertAdmitted!=='function')throw Error('INVALID_WORKSHOP_BRIDGE');
 if(!workshop||!['action','reviews','invalidate'].every(k=>typeof workshop[k]==='function')||!['actionInput','reviewQuery','actionProjection','reviewPageProjection','mutation'].every(k=>typeof workshopContract?.[k]==='function')||assertAdmitted('workshop')!==true)throw Error('WORKSHOP_NOT_ADMITTED');
 if(typeof savedScenarios!=='boolean'||savedScenarios&&assertAdmitted('savedScenarios')!==true)throw Error('SAVED_COLLECTION_NOT_ADMITTED');
 if(staff!==null&&(!['run','invalidate'].every(k=>typeof staff[k]==='function')||!['moderationInput','moderationResponse'].every(k=>typeof staffContract?.[k]==='function')||assertAdmitted('staff')!==true))throw Error('STAFF_NOT_ADMITTED');
 let disposed=false,loading=false,generation=0,busy=false,unsubscribe;
 const registered=[];
 const currentFrame=f=>{try{const u=new URL(f?.url);return !disposed&&!loading&&!webContents.isDestroyed()&&f===webContents.mainFrame&&u.origin===origin&&u.pathname==='/'&&!u.username&&!u.password&&!u.search&&!u.hash;}catch{return false;}};
 function invalidate(){generation++;workshop.invalidate();if(staff&&staff.invalidate!==workshop.invalidate)staff.invalidate();}
 function start(){loading=true;invalidate();}
 function stop(){loading=false;invalidate();}
 function dispose(){if(disposed)return;disposed=true;invalidate();for(const k of registered)ipcMain.removeHandler(k);for(const [e,f] of events)webContents.removeListener(e,f);unsubscribe?.();}
 const events=[['did-start-loading',start],['did-stop-loading',stop],['render-process-gone',dispose],['destroyed',dispose]];
 function verifyGuest(v){
  if(!exact(v,['scenarioId','versionId','afterId','limit']))throw Error();
  const url=new URL('https://api.erafield.net/v1/workshop/reviews');url.searchParams.set('scenarioId',v.scenarioId);url.searchParams.set('versionId',v.versionId);if(v.afterId!==null)url.searchParams.set('afterId',v.afterId);url.searchParams.set('limit',v.limit);
  const i=workshopContract.reviewQuery(url);if(Object.keys(i).some(k=>i[k]!==v[k]))throw Error();return i;
 }
 async function run(event,args,kind){
  const guest=kind==='reviews',isStaff=kind==='staff',frame=event?.senderFrame;let scope=isStaff?'staff':'workshop';
  try{if(event?.sender!==webContents||!currentFrame(frame)||args.length!==1||assertAdmitted(scope)!==true||isStaff&&!staff)return phase('unavailable');}catch{return phase('unavailable');}
  if(busy)return phase('busy');
  let i;try{i=guest?verifyGuest(args[0]):isStaff?staffContract.moderationInput(args[0]):workshopContract.actionInput(args[0]);}catch{return phase('invalid_input');}
  if(!guest&&!isStaff&&i.operation==='savedScenarios'){scope='savedScenarios';try{if(!savedScenarios||assertAdmitted(scope)!==true)return phase('unavailable');}catch{return phase('unavailable');}}
  const mut=!guest&&(isStaff?i.operation==='decide':workshopContract.mutation(i));
  let before=null;
  try{if(!guest){before=accountRuntime.sessionClient.getState();if(before?.phase!=='verified')return phase('sign_in_required');if(!before.account?.emailVerified||!before.account?.profileComplete)return phase('account_incomplete');if(isStaff&&before.account.mfaSatisfied!==true)return phase('mfa_required');}}catch{return phase('unavailable');}
  const mine=generation;busy=true;
  const stale=()=>phase(mut?'outcome_unknown':'session_changed');
  try{
   const r=await (guest?workshop.reviews(i):isStaff?staff.run(i):workshop.action(i));
   if(!currentFrame(frame)||mine!==generation||assertAdmitted(scope)!==true||!guest&&accountRuntime.sessionClient.getState()!==before)return stale();
   if(exact(r,['phase'])&&resultPhases.has(r.phase))return phase(r.phase);
   if(!guest&&!isStaff&&exact(r,['phase','code'])&&r.phase==='session_invalid'&&r.code==='SESSION_INVALID')return phase('session_invalid');
   if(exact(r,['phase','code'])&&r.phase==='rejected'&&typeof r.code==='string'&&has(isStaff?staffContract.staffModerationErrors:workshopContract.knownErrors,r.code))return Object.freeze({phase:'rejected',code:r.code});
   if(!exact(r,['phase','value'])||r.phase!=='accepted')throw Error();
   const v=guest?page(r.value,i,workshopContract.reviewPageProjection,'revisionId'):isStaff?staffContract.moderationResponse({schemaVersion:1,operation:i.operation,kind:i.kind,result:r.value},i):projectWorkshop(r.value,i,workshopContract);
   return Object.freeze({phase:'accepted',value:v});
  }catch{return phase(mut?'outcome_unknown':'unavailable');}
  finally{busy=false;}
 }
 try{
  for(const [channel,kind] of [['erafield:workshop-lifecycle:action','action'],['erafield:workshop-lifecycle:reviews','reviews'],...(staff?[['erafield:staff-moderation:run','staff']]:[])]){
   ipcMain.handle(channel,(e,...a)=>run(e,a,kind));registered.push(channel);
  }
  for(const [e,f] of events)webContents.on(e,f);
  unsubscribe=accountRuntime.subscribeSessionChange(invalidate);if(typeof unsubscribe!=='function')throw Error('INVALID_SESSION_SUBSCRIPTION');
 }catch(e){dispose();throw e;}
 return Object.freeze({dispose});
}
