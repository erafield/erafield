// Offline renderer with a synthetic native bridge. No auth, provider or Workshop traffic.
import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';

const chrome=process.env.ERAFIELD_COMMUNITY_CHROME;
const root=fileURLToPath(new URL('../',import.meta.url));
const entry=String.raw`
import {createRoot} from 'react-dom/client';
import {useSyncExternalStore} from 'react';
import {CommunityAccess,CommunityLinks} from './src/Game/GameUI/ErafieldCommunityAdministration.jsx';
import {StaffSetupPrompt} from './src/Game/GameUI/StaffSetupPrompt.jsx';
import {createNativeAccountPresentation} from './src/runtime/erafieldNativeAccountPresentation.js';
import {registerNativeWorkshopPresentation} from './src/runtime/erafieldNativeWorkshopPresentation.js';
import './src/erafieldFoundations.css';

let sequence=0, signal, epoch=1, eligible=true, paired=false, signedIn=true, role='administrator', reads=0;
const events=[];
const packet=async()=>({sequence:++sequence,view:signedIn?
 {phase:'verified',assurance:{username:'Example',emailVerified:true,profileComplete:true,mfaSatisfied:paired},
  presentationEpoch:String(epoch).repeat(32),securityEpoch:String(epoch).repeat(32),displayName:'Example',activity:'idle',persistence:'remembered'}:
 {phase:'signed_out',assurance:null,presentationEpoch:null,displayName:null,activity:'idle',persistence:'opted_out'}});
const config={desktop:true,currentOrigin:'http://127.0.0.1:4180'};
const controller=createNativeAccountPresentation({...config,
 bridge:{read:packet,verify:packet,subscribeSessionChange(f){signal=f;return ()=>{};}},
 lifecycle:{async signOut(){events.push('out');signedIn=false;signal();return {phase:'signed_out'};},
  async openSignIn(preset){events.push(preset);paired=true;signedIn=true;epoch++;signal();return {phase:'signed_in_unverified'};}}
});
registerNativeWorkshopPresentation({...config,controller,workshop:{
 async action(input){
  if(input.operation!=='community'||input.payload?.operation!=='self'||input.payload?.staffSetup!==true)throw Error('wrong call');
  reads++;
  return {phase:'accepted',value:{accountId:'user'+epoch,role:paired?role:null,staffSetup:eligible&&!paired,
   notices:[],sanctions:[],badges:[],displayed:[],badgeRevision:'0'}};
 },async reviews(){throw Error('extra read');}
}});
function App(){
 useSyncExternalStore(controller.subscribe,controller.getSnapshot,controller.getSnapshot);
 return <CommunityAccess controller={controller}><CommunityLinks section="home" select={()=>{}}/></CommunityAccess>;
}
const view=createRoot(document.querySelector('main'));
const dialog=()=>document.querySelector('.ef-staff-setup[open]');
const button=label=>[...document.querySelectorAll('button')].find(el=>el.textContent===label);
const wait=async test=>{
 for(let i=0;i<100;i++){if(test())return;await new Promise(r=>setTimeout(r,25));}
 throw Error('timeout '+test.toString()+' '+document.body.innerText.slice(0,200));
};
const check=(condition,text)=>{if(!condition)throw Error(text);};
async function run(){
 view.render(<App/>);
 await wait(dialog);
 check(!button('Staff')&&events.length===0,'restored admin granted access or signed out');
 check(innerWidth===Number(window.frameElement.width),'unexpected viewport');
 check(dialog().scrollWidth<=dialog().clientWidth && dialog().getBoundingClientRect().right<=innerWidth,'horizontal dialog overflow');
 button('Later').click();
 await wait(()=>!dialog());
 const previous=reads;
 window.dispatchEvent(new Event('focus'));
 await wait(()=>reads>previous);
 check(!dialog(),'dismissal lost on focus');
 // Another remembered user, promoted without restarting or signing in again.
 epoch++;eligible=false;role='moderator';signal();
 await wait(()=>reads>=previous+2);
 check(!dialog()&&!button('Staff'),'ordinary player saw controls');
 eligible=true;
 window.dispatchEvent(new Event('focus'));
 await wait(dialog);
 button('Set up authenticator').click();
 await wait(()=>button('Sign out and set up'));
 check(dialog().scrollWidth<=dialog().clientWidth && dialog().getBoundingClientRect().right<=innerWidth,'confirmation overflow');
 check(!button('Staff')&&events.length===0,'setup without confirmation');
 button('Sign out and set up').click();
 await wait(()=>button('Staff'));
 check(events.join(',')==='out,staff_setup'&&!dialog(),'handoff or verified state');
 window.dispatchEvent(new Event('focus'));
 await wait(()=>button('Staff'));
 check(!dialog()&&events.length===2,'second enrolment');
 // A browser has no native sign-out/setup bridge. Show desktop guidance
 // only, without invoking any action against a different account.
 view.render(<StaffSetupPrompt controller={{}} active session={{}}/>);
 await wait(dialog);
 check(dialog().textContent.includes('In the desktop game')&&!button('Set up authenticator'),'browser offered native setup');
 button('Later').click();
 await wait(()=>!dialog());
 check(events.length===2,'browser initiated setup');
 view.unmount();controller.dispose();
}
run().then(()=>parent.document.body.dataset.result='pass').catch(e=>{parent.document.body.dataset.result=e.message;});
`;

async function fixture(){
 const b=await build({stdin:{contents:entry,resolveDir:root,loader:'jsx'},bundle:true,jsx:'automatic',write:false,
  loader:{'.woff2':'dataurl'},outfile:'app.js',minify:true,define:{'import.meta.env':'{}','process.env.NODE_ENV':'"production"'}});
 const get=ext=>b.outputFiles.find(f=>f.path.endsWith(ext)).text;
 return '<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \x27none\x27;script-src \x27unsafe-inline\x27;style-src \x27unsafe-inline\x27;font-src data:">'+
  '<style>'+get('.css')+'</style><body><main></main><script>'+get('.js')+'</script>';
}
// Headless Chromium can clamp narrow windows to 500px. Use an exact inner
// viewport so the modal portal and its backdrop really fit at phone width.
function viewport(html,width,height=700){
 return '<!doctype html><meta charset="utf-8"><body style="margin:0"><iframe style="border:0;display:block" width="'+width+
  '" height="'+height+'" srcdoc="'+html.replaceAll('&','&amp;').replaceAll('"','&quot;')+'"></iframe>';
}
test('staff prompt bundles with the production Community and account components', async()=>{
 assert.match(await fixture(),/Protect your staff account/);
});
for (const width of [1100,390])test('existing staff on launch, live promotion and explicit handoff at '+width,{skip:!chrome},async()=>{
 const dir=mkdtempSync(join(tmpdir(),'staff-setup-ui-'));
 try{
  const file=join(dir,'test.html');
  writeFileSync(file,viewport(await fixture(),width));
  const run=spawnSync(chrome,['--headless=new','--no-first-run','--disable-background-networking','--disable-sync',
   '--disable-extensions','--disable-gpu','--user-data-dir='+join(dir,'profile'),'--window-size=1200,900',
   '--virtual-time-budget=12000','--dump-dom',pathToFileURL(file).href],
   {windowsHide:true,encoding:'utf8',timeout:35000,maxBuffer:16000000});
  assert.equal(run.status,0,run.error?.message||run.stderr?.slice(-500));
  assert.equal(run.stdout.match(/<body[^>]* data-result="([^"]*)"/)?.[1],'pass');
 }finally{rmSync(dir,{recursive:true,force:true,maxRetries:3});}
});
