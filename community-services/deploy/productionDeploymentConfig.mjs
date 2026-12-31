// Public deployment configuration contains no passwords, tokens or TLS keys.
import path from 'node:path';
import {validAuthProviders} from '../api/issuerPolicyGuard.mjs';
import {exact,check,digest} from '../api/contentWriterContracts.mjs';
import {productionRoles} from '../api/productionCommunityRuntime.mjs';
const abs=v=>typeof v==='string'&&v.length<=1024&&path.isAbsolute(v)&&path.normalize(v)===v&&!v.includes('\0');
const cap=(v,max)=>Number.isSafeInteger(v)&&v>0&&v<=max;
export function parseProductionDeployment(v){
 const keys=['schema','origin','mode','publishableKey','storage','admission'];
 const v1=v?.schema==='erafield-production-deployment/1'&&exact(v,keys),v2=v?.schema==='erafield-production-deployment/2'&&exact(v,[...keys,'authProviders'])&&validAuthProviders(v.authProviders),v3=v?.schema==='erafield-production-deployment/3'&&exact(v,[...keys,'authProviders','accountManagement'])&&v.accountManagement===true&&validAuthProviders(v.authProviders);
 const v4=v?.schema==='erafield-production-deployment/4'&&exact(v,[...keys,'authProviders','accountManagement','staffModeration'])&&v.accountManagement===true&&v.staffModeration===true&&validAuthProviders(v.authProviders);
 const socialOnboarding=v?.socialOnboarding===true;
 const v5=v?.schema==='erafield-production-deployment/5'&&exact(v,[...keys,'authProviders','accountManagement','staffModeration','savedScenarios',...(socialOnboarding?['socialOnboarding']:[])])&&v.accountManagement===true&&typeof v.staffModeration==='boolean'&&v.savedScenarios===true&&v.mode!=='accounts'&&validAuthProviders(v.authProviders);
 const v6=v?.schema==='erafield-production-deployment/6'&&exact(v,[...keys,'authProviders','accountManagement','staffModeration','savedScenarios','sessionControl'])&&v.accountManagement===true&&typeof v.staffModeration==='boolean'&&typeof v.savedScenarios==='boolean'&&v.sessionControl===true&&(v.mode!=='accounts'||!v.staffModeration&&!v.savedScenarios)&&validAuthProviders(v.authProviders);
 const v7=v?.schema==='erafield-production-deployment/7'&&exact(v,[...keys,'authProviders','accountManagement','staffModeration','savedScenarios','sessionControl','sessionRecovery'])&&v.accountManagement===true&&typeof v.staffModeration==='boolean'&&typeof v.savedScenarios==='boolean'&&v.sessionControl===true&&v.sessionRecovery===true&&(v.mode!=='accounts'||!v.staffModeration&&!v.savedScenarios)&&validAuthProviders(v.authProviders);
 const v8=v?.schema==='erafield-production-deployment/8'&&exact(v,[...keys,'authProviders','accountManagement','staffModeration','savedScenarios','sessionControl','sessionRecovery','accountPrivacy'])&&v.accountManagement===true&&typeof v.staffModeration==='boolean'&&typeof v.savedScenarios==='boolean'&&v.sessionControl===true&&v.sessionRecovery===true&&v.accountPrivacy===true&&(v.mode!=='accounts'||!v.staffModeration&&!v.savedScenarios)&&validAuthProviders(v.authProviders);
 const v9=v?.schema==='erafield-production-deployment/9'&&exact(v,[...keys,'authProviders','accountManagement','staffModeration','savedScenarios','socialOnboarding','distribution'])&&v.mode==='community-full'&&v.accountManagement===true&&v.staffModeration===false&&v.savedScenarios===true&&socialOnboarding&&validAuthProviders(v.authProviders);
 const community=v?.schema==='erafield-production-deployment/13'&&v.communityAdministration===true;
 const flags=(community||v?.schema==='erafield-production-deployment/12')&&v.flagPublishing===true;
 const portable=(flags||v?.schema==='erafield-production-deployment/11')&&v.portableSaves===true;
 const ordinary=(portable||v?.schema==='erafield-production-deployment/10')&&exact(v,[...keys,'authProviders','accountManagement','staffModeration','savedScenarios','socialOnboarding','ordinaryWorkshop',...(portable?['portableSaves']:[]),...(flags?['flagPublishing']:[]),...(community?['communityAdministration']:[])])&&v.ordinaryWorkshop===true&&v.mode==='community-full'&&v.accountManagement===true&&v.staffModeration===false&&v.savedScenarios===true&&socialOnboarding&&validAuthProviders(v.authProviders);
 check((v1||v2||v3||v4||v5||v6||v7||v8||v9||ordinary)&&v.origin==='https://api.erafield.net','INVALID_PRODUCTION_CONFIG');
 const authProviders=Object.freeze(v1?['email']:[...v.authProviders]);
 check(!socialOnboarding||(v5||v9||ordinary)&&v.staffModeration===false&&authProviders.join(',')==='email,google,discord','INVALID_PRODUCTION_CONFIG');
 check(authProviders.length===1||(v3||v4||v5||v6||v7||v8||v9||ordinary)&&['email,google','email,google,discord'].includes(authProviders.join(',')),'INVALID_PRODUCTION_CONFIG');
 const roles=productionRoles(v.mode,v3||v4||v5||v6||v7||v8||v9||ordinary,v4||(v5||v6||v7||v8)&&v.staffModeration,v6||v7||v8,v8,ordinary,community);
 check(typeof v.publishableKey==='string'&&v.publishableKey.length<=256&&/^sb_publishable_[A-Za-z0-9_-]+$/.test(v.publishableKey),'INVALID_PRODUCTION_CONFIG');
 if(v.mode==='accounts')check(v.storage===null,'INVALID_PRODUCTION_CONFIG');
 else{
  const s=v.storage;
  check(exact(s,['publicRoot','privateRoot','publicMaxBytes','privateMaxBytes','maxObjects'])&&abs(s.publicRoot)&&abs(s.privateRoot)&&s.publicRoot!==s.privateRoot&&cap(s.publicMaxBytes,10_000_000_000)&&cap(s.privateMaxBytes,10_000_000_000)&&cap(s.maxObjects,10000),'INVALID_PRODUCTION_CONFIG');
 }
 if(v.mode==='community-full'&&!ordinary){
  const a=v.admission;
  const overlap=(x,y)=>{const nested=(a,b)=>{const r=path.relative(a,b);return r===''||(!path.isAbsolute(r)&&r!=='..'&&!r.startsWith('..'+path.sep));};return nested(x,y)||nested(y,x);};
  check(exact(a,['profileFile','profileSha256','evidenceRoot','evidenceMaxBytes','evidenceMaxRecords','issuerPolicyFile','issuerPolicySha256'])&&abs(a.profileFile)&&a.profileFile.endsWith('.json')&&digest(a.profileSha256)&&abs(a.evidenceRoot)&&cap(a.evidenceMaxBytes,10_000_000_000)&&cap(a.evidenceMaxRecords,10000)&&!overlap(a.evidenceRoot,v.storage.publicRoot)&&!overlap(a.evidenceRoot,v.storage.privateRoot)&&!overlap(a.evidenceRoot,a.profileFile)&&!overlap(v.storage.publicRoot,a.profileFile)&&!overlap(v.storage.privateRoot,a.profileFile)&&abs(a.issuerPolicyFile)&&a.issuerPolicyFile.endsWith('.json')&&digest(a.issuerPolicySha256)&&a.issuerPolicyFile!==a.profileFile&&!overlap(a.evidenceRoot,a.issuerPolicyFile)&&!overlap(v.storage.publicRoot,a.issuerPolicyFile)&&!overlap(v.storage.privateRoot,a.issuerPolicyFile),'INVALID_PRODUCTION_CONFIG');
 }
 else check(v.admission===null,'INVALID_PRODUCTION_CONFIG');
 if(v9){const d=v.distribution,a=v.admission;const overlap=(x,y)=>{const nested=(a,b)=>{const r=path.relative(a,b);return r===''||(!path.isAbsolute(r)&&r!=='..'&&!r.startsWith('..'+path.sep));};return nested(x,y)||nested(y,x);};check(exact(d,['policyFile','policySha256'])&&abs(d.policyFile)&&d.policyFile.endsWith('.json')&&digest(d.policySha256)&&[v.storage.publicRoot,v.storage.privateRoot,a.evidenceRoot,a.profileFile,a.issuerPolicyFile].every(x=>!overlap(x,d.policyFile)),'INVALID_PRODUCTION_CONFIG');}
 return Object.freeze({mode:v.mode,authProviders,...(ordinary?{ordinaryWorkshop:true}:{}),...(portable?{portableSaves:true}:{}),...(flags?{flagPublishing:true}:{}),...(community?{communityAdministration:true}:{}),...(socialOnboarding?{socialOnboarding:true}:{}),...((v3||v4||v5||v6||v7||v8||v9||ordinary)?{accountManagement:true}:{}),...(v4||(v5||v6||v7||v8)&&v.staffModeration?{staffModeration:true}:{}),...(v5||v9||ordinary||(v6||v7||v8)&&v.savedScenarios?{savedScenarios:true}:{}),...(v6||v7||v8?{sessionControl:true}:{}),...(v7||v8?{sessionRecovery:true}:{}),...(v8?{accountPrivacy:true}:{}),publishableKey:v.publishableKey,storage:v.storage===null?null:Object.freeze({...v.storage}),admission:v.admission===null?null:Object.freeze({...v.admission}),roles:Object.freeze(roles),...(v9?{distribution:Object.freeze({...v.distribution})}:{})});
}

