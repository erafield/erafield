import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {createNativeAccountPresentation,getNativeAccountLifecycle} from '../src/runtime/erafieldNativeAccountPresentation.js';
import {createAccountLifecycleActions,createNativeAccountLifecycleDialog} from './erafieldAccountLifecycleDialog.mjs';
import {installNativeAccountEventBridge} from './erafieldAccountEventBridge.mjs';
import {getCommunitySelf,beginStaffSetup} from '../src/runtime/staffSetupPrompt.js';

test('opt-in self falls back once on a legacy API, never infers eligibility on errors', async()=>{
 for (const code of ['INVALID_BODY','invalid_input','COMMUNITY_INVALID','busy','COMMUNITY_FORBIDDEN','SESSION_INVALID','unavailable']){
  const reads=[];
  const result=await getCommunitySelf(async p=>{
   reads.push(p);
   return p.staffSetup?{ok:false,code}:{ok:true,value:{role:null}};
  });
  assert.deepEqual(reads[0],{operation:'self',staffSetup:true});
  if (['INVALID_BODY','invalid_input','COMMUNITY_INVALID'].includes(code)) {
   assert.equal(reads.length,2);
   assert.deepEqual(reads[1],{operation:'self'});
   assert.equal(result.value.staffSetup,undefined);
  } else {
   assert.equal(reads.length,1);
   assert.equal(result.code,code);
  }
 }
});

test('only a current unpaired account can request the trusted setup handoff', async()=>{
 for (const failure of ['epoch','queued','paired','denied',null]){
  const calls=[];
  let state={phase:'verified',assurance:{emailVerified:true,profileComplete:true,mfaSatisfied:failure==='paired'}};
  let epoch=failure==='epoch'?'changed':'same';
  const controller={getPresentationEpoch:()=>epoch,getSnapshot:()=>state,
   eventDriven:true,refreshPresentation:async()=>{if(failure==='queued')epoch='changed';return state;}};
  const native={signOut:assert.fail,openSignIn:async mode=>{
   calls.push(mode);return {phase:failure==='denied'?'unavailable':'cancelled'};
  }};
  assert.equal(await beginStaffSetup(controller,native,'same'),failure===null);
  assert.deepEqual(calls,['epoch','queued','paired'].includes(failure)?[]:['staff_setup']);
 }
});

test('sandboxed preload forwards only a single fixed preset to the current native bridge', async()=>{
 const source=readFileSync(new URL('./erafieldAccountStatusPreload.cjs',import.meta.url),'utf8');
 for(const eventDriven of [true,false]){
  const calls=[],exposed={};
  const argv=['--erafield-account-lifecycle',...(eventDriven?['--erafield-account-event-presentation']:[])];
  const ipcRenderer={invoke:(...args)=>{calls.push(args);}};
  const contextBridge={exposeInMainWorld:(k,v)=>{exposed[k]=v;}};
  runInNewContext(source,{process:{isMainFrame:true,argv},require:()=>({contextBridge,ipcRenderer})});
  const signIn=exposed.erafieldAccountLifecycle.openSignIn;
  signIn('staff_setup');signIn({user:'no'});signIn('staff_setup','no');
  const key='erafield:account-lifecycle:open-sign-in';
  assert.deepEqual(calls,[eventDriven?[key,'staff_setup']:[key],[key],[key]]);
 }
});

test('setup selector rejects spoofed methods, stale accounts and failed lookups before sign-out',async()=>{
 const handlers=new Map(),wc=new EventEmitter(),opened=[];
 wc.mainFrame={url:'http://127.0.0.1:4180/'};wc.isDestroyed=()=>false;wc.send=()=>{};
 const current=()=>({phase:'verified',presentationEpoch:'first',assurance:{username:'Example',emailVerified:true,profileComplete:true,mfaSatisfied:false}});
 let view=current(),signOuts=0,reads=0,mode='valid';
 const runtime={
  getPresentation:()=>view,subscribePresentation:()=>()=>{},
  reconcilePresentation:async()=>{},
  async readPresentationDetails({force}){
   reads++;
   assert.equal(force,true);
   if(mode==='offline')throw Error('offline');
   if(mode==='switched')view={...current(),presentationEpoch:'second'};
   const linkedProviders=mode==='missing'?[]:mode==='invalid'?['fake']:mode==='unsupported'?['discord']:['email','google'];
   return {detail:{phase:'complete',username:mode==='wrong'?'Another':'Example',mfaSatisfied:mode==='paired',
    linkedProviders,nextRenameEpoch:null}};
  },
  async signOut(){
   signOuts++;
   if(mode==='denied')return {phase:'revocation_unconfirmed'};
   if(mode!=='still_signed_in')view={phase:'signed_out'};
   return {phase:'signed_out'};
  }
 };
 const bridge=installNativeAccountEventBridge({ipcMain:{handle:(k,v)=>handlers.set(k,v),removeHandler:k=>handlers.delete(k)},webContents:wc,runtime,
  setupMethods:['email','google'],
  openSignIn:async(...a)=>{opened.push(a);return {phase:'cancelled'};}});
 const event={sender:wc,senderFrame:wc.mainFrame},open=handlers.get('erafield:account-lifecycle:open-sign-in');
 view={phase:'signed_out'};
 assert.equal((await open(event,'staff_setup')).phase,'unavailable');
 view=current();
 for(const args of [['other'],['staff_setup','extra'],[{staff_setup:true}]]){
  assert.equal((await open(event,...args)).phase,'unavailable');
 }
 assert.equal((await open({...event,senderFrame:{url:wc.mainFrame.url}},'staff_setup')).phase,'unavailable');
 for(mode of ['missing','offline','wrong','invalid','unsupported','paired','switched']){
  view=current();
  assert.equal((await open(event,'staff_setup')).phase,'unavailable',mode);
 }
 assert.equal(signOuts,0);
 for(mode of ['denied','still_signed_in']){
  view=current();
  assert.equal((await open(event,'staff_setup')).phase,'unavailable');
 }
 assert.equal(opened.length,0);
 mode='valid';
 const count=reads;
 const status=handlers.get('erafield:account-security:accountStatus')(event);
 const opening=open(event,'staff_setup');
 assert.equal((await open(event,'staff_setup')).phase,'busy');
 assert.equal((await status).phase,'complete');
 assert.equal((await opening).phase,'cancelled');
 assert.equal(reads,count+1);
 await open(event);
 assert.deepEqual(opened,[['staff_setup',['email','google']],[]]);bridge.dispose();
});

test('preset opens the existing setup form without a challenge or factor creation',async()=>{
 for(const [enabled,requested,pref,expected] of [
  [true,true,'known','setup_start'],[true,false,'known','sign_in'],
  [true,true,'unavailable','sign_in'],[false,true,'known','sign_in']
 ]){
  const never=async()=>{throw Error('unexpected authentication');};
  const runtime={
   signIn:never,signUp:never,verifySignupEmail:never,profileStatus:async()=>({phase:'signed_out'}),
   completeProfile:never,signOut:never,sessionClient:{verify:never},
   rememberSession:never,signInChosen:never,finishChosenSignIn:never,
   getRememberPreference:async()=>pref==='known'?{phase:pref,remember:false}:{phase:pref},
   beginAuthenticatorSetup:never,verifyAuthenticatorSetup:never,cancelAuthenticatorSetup:never
  };
  const flow=createAccountLifecycleActions({runtime,acquireChallenge:never,validateNewPassword:()=>true,authenticatorSetupEnabled:enabled,setupMethods:requested?['email']:[]});
  const result=await flow.dispatch('init',{});
  assert.equal(result.screen,expected);
  if(expected==='setup_start')assert.equal((await flow.dispatch('cancel_setup',{})).screen,'sign_in');
  await flow.close();
 }
});

test('desktop handoff opens protected beta setup through preload, event bridge and lifecycle dialog',async()=>{
 const ipcRenderer=new EventEmitter(),handlers=new Map(),exposed={};
 const ipcMain={handle:(k,v)=>handlers.set(k,v),removeHandler:k=>handlers.delete(k)};
 const webContents=new EventEmitter(),origin='http://127.0.0.1:4180';
 webContents.mainFrame={url:origin+'/'};
 webContents.isDestroyed=()=>false;
 webContents.send=k=>ipcRenderer.emit(k);
 ipcRenderer.invoke=async(k,...args)=>handlers.get(k)({sender:webContents,senderFrame:webContents.mainFrame},...args);
 const argv=['--erafield-account-event-presentation','--erafield-account-lifecycle'];
 const preload=readFileSync(new URL('./erafieldAccountStatusPreload.cjs',import.meta.url),'utf8');
 runInNewContext(preload,{process:{isMainFrame:true,argv},require:()=>({ipcRenderer,contextBridge:{exposeInMainWorld:(k,v)=>{exposed[k]=v;}}})});
 const parent=Object.assign(new EventEmitter(),{isDestroyed:()=>false});
 const session={fromPartition:()=>({webRequest:{onBeforeRequest(){}},setPermissionRequestHandler(){},setPermissionCheckHandler(){},on(){}})};
 const never=async()=>{throw Error('unexpected authentication');};
 const epoch='1'.repeat(32);
 let view={phase:'verified',assurance:{username:'Example',emailVerified:true,profileComplete:true,mfaSatisfied:false},
  presentationEpoch:epoch,securityEpoch:epoch,displayName:'Example',activity:'idle',persistence:'remembered'};
 let notify,received,dialogUrl,protectedWindow=false,signOuts=0;
 const runtime={
  signIn:never,signUp:never,verifySignupEmail:never,profileStatus:async()=>({phase:view.phase}),
  completeProfile:never,sessionClient:{verify:never},rememberSession:never,signInChosen:never,finishChosenSignIn:never,
  getRememberPreference:async()=>({phase:'known',remember:false}),
  beginAuthenticatorSetup:never,verifyAuthenticatorSetup:never,cancelAuthenticatorSetup:never,
  getPresentation:()=>view,subscribePresentation(fn){notify=fn;return ()=>{};},
  readPresentationDetails:async()=>({detail:{phase:'complete',username:'Example',linkedProviders:['email','google'],mfaSatisfied:false,nextRenameEpoch:null}}),
  signInSocial:never,cancelSocial:never,signInSocialChosen:never,beginSocialAuthenticatorSetup:never,reconcilePresentation:never,
  async signOut(){
   signOuts++;
   view={phase:'signed_out',assurance:null,presentationEpoch:null,displayName:null,activity:'idle',persistence:'opted_out'};
   notify();return {phase:'signed_out'};
  }
 };
 class BrowserWindow extends EventEmitter{
  webContents=Object.assign(new EventEmitter(),{setWindowOpenHandler(){}});
  setContentProtection(v){protectedWindow=v;}
  isDestroyed(){return false;}
  destroy(){this.emit('closed');}
  show(){this.destroy();}
  async loadURL(url){
   dialogUrl=url;
   const sender=this.webContents,senderFrame=sender.mainFrame={url};
   received=await handlers.get('erafield:account-lifecycle-dialog:action')({sender,senderFrame},'init',{});
  }
 }
 const dialog=createNativeAccountLifecycleDialog({BrowserWindow,ipcMain,session,parent,runtime,brandChannel:'beta',
  challenge:{acquire:never,dispose(){}},validateNewPassword:()=>true,authenticatorSetupEnabled:true,socialProviders:['google','discord']});
 const bridge=installNativeAccountEventBridge({ipcMain,webContents,runtime,openSignIn:dialog.open,setupMethods:dialog.setupMethods});
 const controller=createNativeAccountPresentation({desktop:true,currentOrigin:origin,bridge:exposed.erafieldAccountStatus,lifecycle:exposed.erafieldAccountLifecycle});
 try{
  await controller.refreshPresentation();
  assert.equal(controller.getPresentationEpoch(),epoch);
  assert.equal(await beginStaffSetup(controller,getNativeAccountLifecycle(controller),epoch),true);
  assert.equal(signOuts,1);
  assert.equal(protectedWindow,true);
  assert.match(dialogUrl,/erafieldAccountLifecycleBeta\.html$/);
  assert.equal(received.screen,'setup_start');
  assert.deepEqual(received.setupMethods,['email','google']);
  assert.deepEqual(received.providers,['google','discord']);
  assert.equal(received.phase,'ready');
  assert.equal(received.authenticatorSetupEnabled,true);
  assert.equal(controller.getSnapshot().phase,'signed_out');
 }finally{controller.dispose();bridge.dispose();dialog.dispose();}
});
