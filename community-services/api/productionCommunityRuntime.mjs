import {createFlagPublishing} from './flagIntakeService.mjs';
// Production service composition. Explicit deployment mode, no QA allowlist,
// no client-authored privileges or fallback admission.
import {createHash} from 'node:crypto';
import {createIssuerPolicyGuard,validAuthProviders} from './issuerPolicyGuard.mjs';
import {createAlphaReadSurfaces} from './alphaReadSurfaces.mjs';
import {createAccountSessionReadService} from './accountSessionReadService.mjs';
import {createProductionWorkshopLifecycleService,createDownloadVerifier} from './productionWorkshopLifecycleService.mjs';
import {createProductionStaffModerationService,staffModerationPath} from './productionStaffModerationService.mjs';
import {createProductionSessionControlService} from './productionSessionControlService.mjs';
import {sessionControlPath} from './sessionControlContract.mjs';
import {createProductionAccountPrivacyService} from './productionAccountPrivacyService.mjs';
import {privacyPath} from './accountPrivacyContract.mjs';
import {createProductionAccountManagementService} from './productionAccountManagementService.mjs';
import {createProductionProfileService} from './productionProfileService.mjs';
import {createProductionBridge} from './productionBridge.mjs';
import {createProductionDeliveryRepository,createProductionCloudRepository,createProductionDependencyRepository} from './productionRepositories.mjs';
import {createPublicContentDelivery} from './publicContentDelivery.mjs';
import {createPortableSaves} from './portableSaves.mjs';
import {createCloudReadService} from './cloudReadService.mjs';
import {createAlphaContentReadHandler} from './contentReadRoutes.mjs';
import {createFilesystemObjectStore} from '../contracts/filesystemObjectStore.mjs';
import {createContentWriterCoordinator} from './contentWriterService.mjs';
import {createContentWriterRequestHandler} from './contentWriterRequestHandler.mjs';
import {createPostgresContentWriterRepository} from './postgresContentWriterRepository.mjs';
import {isProductionVerifiedAdmission,isProductionDistributionForAdmission} from './verifiedAdmission.mjs';
import {createWorkshopAdmissionInspector} from './workshopAdmissionInspector.mjs';
import {exact,check} from './contentWriterContracts.mjs';
export const origin='https://api.erafield.net';
const project='dojiwnpjggufhpimpzmz',provider='https://'+project+'.supabase.co',host='aws-1-eu-west-1.pooler.supabase.com';
const roles=Object.freeze({catalogue:'erafield_catalogue_login',session:'erafield_session_login',profile:'erafield_onboard_login',account:'erafield_account_login',privacy:'erafield_privacy_login',sessionControl:'erafield_session_control_login',social:'erafield_social_login',delivery:'erafield_delivery_login',cloud:'erafield_cloud_read_login',dependency:'erafield_dependency_login',writer:'erafield_content_login',community:'erafield_community_login',staff:'erafield_staff_login'});
const caSha='700723581420dd1ac98fd7e9ac529f0ef210eadcaf87fc868a3ad7d114c2f3b7';
export function productionRoles(mode,accountManagement=false,staffModeration=false,sessionControl=false,accountPrivacy=false,ordinaryWorkshop=false,communityAdministration=false){
 if(typeof communityAdministration!=='boolean'||communityAdministration&&(!ordinaryWorkshop||mode!=='community-full'||!accountManagement||staffModeration))throw Error('INVALID_PRODUCTION_MODE');
 if(typeof accountPrivacy!=='boolean'||accountPrivacy&&(!sessionControl||!accountManagement)||typeof sessionControl!=='boolean'||sessionControl&&!accountManagement||typeof accountManagement!=='boolean'||typeof staffModeration!=='boolean'||staffModeration&&(!accountManagement||mode==='accounts'))throw Error('INVALID_PRODUCTION_MODE');
 const base=['catalogue','session','profile',...(accountManagement?['account']:[]),...(sessionControl?['sessionControl']:[]),...(accountPrivacy?['privacy']:[])];
 if(mode==='accounts')return base;
 if(mode==='community-read')return [...base,'social','delivery','cloud',...(staffModeration?['staff']:[])];
 if(mode==='community-full')return [...base,'social','delivery','cloud',...(ordinaryWorkshop?[]:['dependency']),'writer',...(communityAdministration?['community']:[]),...(staffModeration?['staff']:[])];
 throw Error('INVALID_PRODUCTION_MODE');
}
const password=v=>typeof v==='string'&&v.length>=32&&v.length<=128&&!/[^\x21-\x7e]/.test(v);
const fail=()=>Error('INVALID_PRODUCTION_CONFIG');
const err=(code,status)=>Response.json({error:{code}},{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
export async function createProductionCommunityRuntime({config,Pool,createClient,fetchImpl=globalThis.fetch,admission=null,workshopDistribution=null}={}){
 if(!config||typeof Pool!=='function'||typeof createClient!=='function'||typeof fetchImpl!=='function')throw fail();
 const management=Object.hasOwn(config,'accountManagement')?config.accountManagement:false;
 const socialOnboarding=Object.hasOwn(config,'socialOnboarding')?config.socialOnboarding:false;
 if(typeof socialOnboarding!=='boolean'||socialOnboarding&&(!management||!Array.isArray(config.authProviders)||config.authProviders.join(',')!=='email,google,discord'||config.staffModeration===true||config.sessionControl===true||config.mode==='accounts'||config.savedScenarios!==true))throw fail();
 const staffEnabled=Object.hasOwn(config,'staffModeration')?config.staffModeration:false;
 const savedEnabled=Object.hasOwn(config,'savedScenarios')?config.savedScenarios:false;
 const sessionControlEnabled=Object.hasOwn(config,'sessionControl')?config.sessionControl:false;
 const sessionRecovery=Object.hasOwn(config,'sessionRecovery')?config.sessionRecovery:false;
 const accountPrivacy=Object.hasOwn(config,'accountPrivacy')?config.accountPrivacy:false;
 if(typeof accountPrivacy!=='boolean'||accountPrivacy&&!sessionRecovery)throw fail();
 if(typeof sessionRecovery!=='boolean'||sessionRecovery&&!sessionControlEnabled)throw fail();
 if(typeof savedEnabled!=='boolean'||savedEnabled&&(!management||config.mode==='accounts'))throw fail();
 const ordinaryWorkshop=config.ordinaryWorkshop===true;
 const portableSaves=config.portableSaves===true;
 if(portableSaves&&!ordinaryWorkshop)throw fail();
 const flagPublishing=config.flagPublishing===true;
 if(flagPublishing&&!portableSaves)throw fail();
 const communityAdministration=config.communityAdministration===true;
 if(communityAdministration&&!flagPublishing)throw fail();
 let portable=null,flags=null;
 if(ordinaryWorkshop&&(!socialOnboarding||config.mode!=='community-full'||admission!==null||workshopDistribution!==null))throw fail();
 const selected=productionRoles(config.mode,management,staffEnabled,sessionControlEnabled,accountPrivacy,ordinaryWorkshop,communityAdministration),content=config.mode!=='accounts',write=config.mode==='community-full';
 if(!exact(config,['mode','passwords','ca','publishableKey','storage','authProviders',...(ordinaryWorkshop?['ordinaryWorkshop']:[]),...(portableSaves?['portableSaves']:[]),...(flagPublishing?['flagPublishing']:[]),...(communityAdministration?['communityAdministration']:[]),...(Object.hasOwn(config,'socialOnboarding')?['socialOnboarding']:[]),...(Object.hasOwn(config,'accountManagement')?['accountManagement']:[]),...(Object.hasOwn(config,'staffModeration')?['staffModeration']:[]),...(Object.hasOwn(config,'savedScenarios')?['savedScenarios']:[]),...(Object.hasOwn(config,'sessionControl')?['sessionControl']:[]),...(Object.hasOwn(config,'sessionRecovery')?['sessionRecovery']:[]),...(Object.hasOwn(config,'accountPrivacy')?['accountPrivacy']:[])])||!exact(config.passwords,selected)||!selected.every(k=>password(config.passwords[k]))||new Set(Object.values(config.passwords)).size!==selected.length||typeof config.ca!=='string'||config.ca.length>32768||createHash('sha256').update(config.ca).digest('hex')!==caSha||typeof config.publishableKey!=='string'||!/^sb_publishable_[A-Za-z0-9_-]+$/.test(config.publishableKey)||config.publishableKey.length>256)throw fail();
 if(!validAuthProviders(config.authProviders)||config.authProviders.length>1&&(!management||!['email,google','email,google,discord'].includes(config.authProviders.join(','))))throw fail();
 if(!ordinaryWorkshop&&(write!==Boolean(admission)||write&&!isProductionVerifiedAdmission(admission)))throw fail();
 const dynamic=write&&!ordinaryWorkshop&&admission.policyProfile.schema==='erafield-publication-policy-profile/2';
 if(dynamic?(!socialOnboarding||!isProductionDistributionForAdmission(workshopDistribution,admission)):workshopDistribution!==null)throw fail();
 if(content?!exact(config.storage,['publicRoot','privateRoot','publicMaxBytes','privateMaxBytes','maxObjects']):config.storage!==null)throw fail();
 const guard=createIssuerPolicyGuard({providers:config.authProviders,publishableKey:config.publishableKey,fetchImpl,socialOnboarding});
 const pools=new Map(),stores=[];let closed=false,unhealthy=false;
 async function close(){
  if(closed)return;closed=true;guard.close();
  const results=await Promise.allSettled([...stores.map(s=>s.close()),...Array.from(pools.values(),p=>p.end())]);
  if(results.some(r=>r.status==='rejected'))throw Error('PRODUCTION_CLOSE_FAILED');
 }
 try{
  await guard.check();
  for(const k of selected){
   // Keep the existing single connection per role across menu navigation.
   const idleTimeoutMillis=['catalogue','session','social','community','delivery','dependency','profile'].includes(k)?30000:1000;
   const p=new Pool({host,port:5432,database:'postgres',user:roles[k]+'.'+project,password:config.passwords[k],ssl:{ca:config.ca,rejectUnauthorized:true,servername:host},max:1,connectionTimeoutMillis:10000,idleTimeoutMillis,query_timeout:25000,application_name:'erafield_production_'+k});
   pools.set(k,p);
   p.on('error',(error,client)=>{
    // pg-pool removes a disconnected idle client before emitting. The
    // next checkout still runs its role guard. Never replay a transaction.
    if(client&&error?.client===client){
     console.warn('Community database idle connection was discarded.');
     return;
    }
    unhealthy=true;
   });
  }
  const authFetch=(input,init)=>{
   const r=new Request(input,init),u=new URL(r.url);
   // Server verifier only: SDK may retrieve signing keys or a user to verify
   // legacy JWTs. It cannot register, log in, alter users or refresh tokens.
   check(u.origin===provider&&!u.username&&!u.password&&!u.search&&!u.hash&&r.method==='GET'&&['/auth/v1/.well-known/jwks.json','/auth/v1/user'].includes(u.pathname),'AUTH_ORIGIN_NOT_ALLOWED');
   return fetchImpl(new Request(r,{redirect:'error',signal:AbortSignal.any([r.signal,AbortSignal.timeout(12000)]),cache:'no-store',credentials:'omit'}));
  };
  const sdk=createClient(provider,config.publishableKey,{auth:{persistSession:false,autoRefreshToken:false,detectSessionInUrl:false},global:{fetch:authFetch}});
  const auth=Object.freeze({getClaims:async token=>{await guard.check();return sdk.auth.getClaims(token);}});
  const surfaces=createAlphaReadSurfaces({cataloguePool:pools.get('catalogue'),sessionPool:pools.get('session'),auth,admission:'public-verified',ordinaryWorkshop});
  const profileBridge=createProductionBridge(pools.get('profile'),'profile');
  const profile=createProductionProfileService({origin,auth,bridge:profileBridge});
  const base=createAccountSessionReadService(surfaces);
  let account=null,staff=null,sessionControl=null,privacy=null;
  if(management){const bridge=createProductionBridge(pools.get('account'),'account');await bridge.probe();account=createProductionAccountManagementService({origin,sessionAuthority:surfaces.sessionAuthority,bridge});}
  if(sessionControlEnabled){const bridge=createProductionBridge(pools.get('sessionControl'),sessionRecovery?'sessionRecovery':'sessionControl');await bridge.probe();sessionControl=createProductionSessionControlService({origin,sessionAuthority:surfaces.sessionAuthority,bridge,recovery:sessionRecovery});}
  if(accountPrivacy){const bridge=createProductionBridge(pools.get('privacy'),'privacy');await bridge.probe();privacy=createProductionAccountPrivacyService({origin,sessionAuthority:surfaces.sessionAuthority,bridge});}
  if(staffEnabled){staff=createProductionStaffModerationService({origin,sessionAuthority:surfaces.sessionAuthority,pool:pools.get('staff')});await staff.probe();}
  let reader=async r=>{const p=new URL(r.url).pathname;return p===privacyPath?(privacy?privacy(r):err('NOT_FOUND',404)):p===sessionControlPath?(sessionControl?sessionControl(r):err('NOT_FOUND',404)):p===staffModerationPath?(staff?staff.handle(r):err('NOT_FOUND',404)):p==='/v1/me/profile'?profile(r):p==='/v1/me/account'?(account?account(r):err('NOT_FOUND',404)):base(r);},writer=null,completedTransfer=null,workshopEvidence=null,workshopPublicStats=null;
  await surfaces.probe();await profileBridge.probe();
  if(content){
   const delivery=createProductionBridge(pools.get('delivery'),ordinaryWorkshop?'deliveryOrdinary':'delivery'),cloud=createProductionBridge(pools.get('cloud'),'cloud');
   await delivery.probe();await cloud.probe();
   const pub=await createFilesystemObjectStore({root:config.storage.publicRoot,kind:'public',ordinaryWorkshop,requirePrivateRoot:process.platform==='linux',maxBytes:config.storage.publicMaxBytes,maxObjects:config.storage.maxObjects});stores.push(pub);
   const priv=await createFilesystemObjectStore({root:config.storage.privateRoot,kind:'private',portableSaves,requirePrivateRoot:process.platform==='linux',maxBytes:config.storage.privateMaxBytes,maxObjects:config.storage.maxObjects});stores.push(priv);
   const deliveryRepository=createProductionDeliveryRepository(delivery);
   if(ordinaryWorkshop)completedTransfer=async target=>{
    check(!closed&&!unhealthy,'COMMUNITY_UNAVAILABLE');
    await guard.check();
    check(!closed&&!unhealthy,'COMMUNITY_UNAVAILABLE');
    await deliveryRepository.completedTransfer(target);
   };
   const community=communityAdministration?createProductionBridge(pools.get('community'),'community'):null;
   if(community)await community.probe();
   const social=createProductionWorkshopLifecycleService({origin,community,publicStore:pub,fallback:reader,sessionAuthority:surfaces.sessionAuthority,pool:pools.get('social'),savedScenarios:savedEnabled,ordinaryWorkshop:config.ordinaryWorkshop===true,verifyDownload:ordinaryWorkshop?createDownloadVerifier(deliveryRepository,pub):null});
   await social.probe();
   if(dynamic){workshopPublicStats=()=>pub.stats();const read=admission.createEvidenceBroker({repository:deliveryRepository,publicStore:pub});workshopEvidence=(input,signal)=>{check(!closed&&!unhealthy,'WORKSHOP_EVIDENCE_UNAVAILABLE');return read(input,signal);};}
   reader=social.handle;
   reader=createAlphaContentReadHandler({origin,fallback:reader,publicDelivery:createPublicContentDelivery({fallback:reader,repository:deliveryRepository,store:pub,distribution:workshopDistribution}),cloudRead:createCloudReadService({origin,repository:createProductionCloudRepository(cloud),store:priv,sessionAuthority:surfaces.sessionAuthority})});
   if(write){
    const repository=createPostgresContentWriterRepository(pools.get('writer'),{ordinaryWorkshop,portableSaves,flagPublishing});
    await repository.probe();
    if(flagPublishing)flags=createFlagPublishing({sessionAuthority:surfaces.sessionAuthority,
     reader:createProductionCloudRepository(cloud),writer:repository,store:pub});
    if(portableSaves)portable=createPortableSaves({sessionAuthority:surfaces.sessionAuthority,
     reader:createProductionCloudRepository(cloud),writer:repository,store:priv});
    if(ordinaryWorkshop){writer=createContentWriterRequestHandler({origin,ordinaryWorkshop:true,writer:createContentWriterCoordinator({repository,sessionAuthority:surfaces.sessionAuthority,publicStore:pub,privateStore:priv,ordinaryWorkshop:true,assessCloud:async()=>{throw Error('CLOUD_DISABLED');}})});}
    else{const dependency=createProductionBridge(pools.get('dependency'),'dependency');await dependency.probe();
    const inspectWorkshop=createWorkshopAdmissionInspector({db:createProductionDependencyRepository(dependency),runtimeProfile:admission.runtimeProfile,paths:admission.paths,policyProfile:admission.policyProfile,expectedPolicyProfileSha256:admission.expectedPolicyProfileSha256,permanentHoldProfile:admission.permanentHoldProfile,assess:admission.assess});
    writer=createContentWriterRequestHandler({origin,writer:createContentWriterCoordinator({repository,sessionAuthority:surfaces.sessionAuthority,publicStore:pub,privateStore:priv,inspectWorkshop,assessCloud:admission.assessCloud,verifyAdmissionBinding:admission.assertCurrentBinding,prepareAdmissionBindingFence:admission.prepareCurrentBindingFence})});}
   }
  }
  const gate=fn=>async r=>{
   if(closed||unhealthy)return err('COMMUNITY_UNAVAILABLE',503);
   if(!(r instanceof Request))return err('INVALID_REQUEST',400);
   const u=new URL(r.url);
   if(u.origin!==origin||u.hash||u.username||u.password||r.headers.has('cookie')||r.headers.has('origin')&&r.headers.get('origin')!==origin||r.headers.has('sec-fetch-site')&&!['same-origin','none'].includes(r.headers.get('sec-fetch-site')))return err('ORIGIN_NOT_ALLOWED',403);
   if(['/v1/flags/publish','/v1/flags/activity'].includes(u.pathname))return flags?flags(r):err('NOT_FOUND',404);
   const backup=portable&&(u.pathname==='/v1/me/cloud/portable'||u.pathname.startsWith('/v1/me/cloud/portable/'));
   // Legacy cloud endpoints remain closed to ordinary Workshop clients.
   if(!backup&&socialOnboarding&&(u.pathname==='/v1/me/cloud'||u.pathname.startsWith('/v1/me/cloud/')))return err('NOT_FOUND',404);
   try{await guard.check();}catch{return err('COMMUNITY_UNAVAILABLE',503);}
   if(closed||unhealthy||r.signal.aborted)return err('COMMUNITY_UNAVAILABLE',503);
   return backup?portable(r):fn(r);
  };
  return Object.freeze({handle:gate(reader),completedTransfer,accountManagement:management,sessionControl:sessionControlEnabled,sessionRecovery,accountPrivacy,staffModeration:staffEnabled,savedScenarios:savedEnabled,contentRead:content,contentWriter:writer===null?null:gate(writer),workshopEvidence,workshopPublicStats,close});
 }catch(e){await close().catch(()=>{});throw e;}
}

