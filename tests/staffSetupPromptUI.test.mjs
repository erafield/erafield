// Offline renderer with a synthetic native bridge. No auth, provider or Workshop traffic.
import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {mkdtempSync,readFileSync,writeFileSync,rmSync} from 'node:fs';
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
import {AccountStatus} from './src/Game/GameUI/ErafieldCommunityPanel.jsx';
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
 return <CommunityAccess controller={controller}><CommunityLinks section="home" select={()=>{}}/><AccountStatus controller={controller}/></CommunityAccess>;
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
 await new Promise(r=>setTimeout(r,60));
 check(!dialog()&&reads===previous,'dialog focus triggered another self read');
 const trigger=()=>document.querySelector('.ef-atlas-account-trigger');
 const card=()=>document.querySelector('.ef-account-authenticator');
 const setup=()=>card()?.querySelector('button');
 trigger().click();
 await wait(setup);
 check(card().scrollWidth<=card().clientWidth+1&&setup().getBoundingClientRect().right<=innerWidth,'account setup overflow');
 setup().click();
 await wait(()=>button('Sign out and set up'));
 check(dialog().textContent.includes('Two-factor authentication')&&!events.length,'manual confirmation missing after Later');
 button('Cancel').click();
 await wait(()=>!dialog());
 check(!events.length&&setup(),'cancel signed out or lost setup');
 setup().click();
 await wait(dialog);
 // Another remembered user, promoted without restarting or signing in again.
 const priorReads=reads;
 epoch++;eligible=false;role='moderator';signal();
 await wait(()=>reads>priorReads&&!dialog());
 check(!dialog()&&!button('Staff'),'ordinary player saw controls');
 check(!events.length&&setup(),'stale confirmation survived account switch');
 eligible=true;
 button('Check account').click();
 await wait(()=>reads>priorReads+1);
 document.querySelector('.ef-account-close').click();
 await wait(()=>!card());
 await wait(dialog);
 button('Set up authenticator').click();
 await wait(()=>button('Sign out and set up'));
 check(dialog().scrollWidth<=dialog().clientWidth && dialog().getBoundingClientRect().right<=innerWidth,'confirmation overflow');
 check(!button('Staff')&&events.length===0,'setup without confirmation');
 button('Sign out and set up').click();
 await wait(()=>button('Staff'));
 check(events.join(',')==='staff_setup'&&!dialog(),'handoff or verified state');
 window.dispatchEvent(new Event('focus'));
 await wait(()=>button('Staff'));
 check(!dialog()&&events.length===1,'second enrolment');
 trigger().click();
 await wait(card);
 check(!setup()&&card().textContent.includes('Verified for this sign-in'),'paired account offered setup');
 // An ordinary player can initiate the same protected handoff without a staff hint.
 paired=false;eligible=false;role=null;epoch++;signal();
 await wait(setup);
 setup().click();
 await wait(()=>button('Sign out and set up'));
 check(events.length===1&&!button('Staff'),'opened private setup without explicit confirmation');
 button('Sign out and set up').click();
 await wait(()=>card()?.textContent.includes('Verified for this sign-in'));
 check(events.join(',')==='staff_setup,staff_setup'&&!setup()&&!dialog(),'manual setup did not complete');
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
  format:'esm',loader:{'.woff2':'dataurl','.svg':'dataurl','.png':'dataurl','.jpg':'dataurl'},outfile:'app.js',minify:true,
  define:{'window.location.origin':'"http://127.0.0.1:4180"','location.origin':'"http://127.0.0.1:4180"',
   'import.meta.url':'"http://127.0.0.1:4180/panel.js"','import.meta.env':'{"VITE_ERAFIELD_PRIVATE_DESKTOP":true}','process.env.NODE_ENV':'"production"'}});
 const get=ext=>b.outputFiles.find(f=>f.path.endsWith(ext)).text;
 return '<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \x27none\x27;script-src \x27unsafe-inline\x27;style-src \x27unsafe-inline\x27;font-src data:">'+
  '<style>'+get('.css')+'</style><body><main></main><script type="module">'+get('.js')+'</script>';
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
function checkWindow(html){
 const dir=mkdtempSync(join(tmpdir(),'staff-setup-ui-'));
 try{
  const file=join(dir,'test.html');
  writeFileSync(file,html);
  const run=spawnSync(chrome,['--headless=new','--no-first-run','--disable-background-networking','--disable-sync',
   '--disable-extensions','--disable-gpu','--user-data-dir='+join(dir,'profile'),'--window-size=1200,900',
   '--virtual-time-budget=12000','--dump-dom',pathToFileURL(file).href],
   {windowsHide:true,encoding:'utf8',timeout:35000,maxBuffer:16000000});
  assert.equal(run.status,0,run.error?.message||run.stderr?.slice(-500));
  assert.equal(run.stdout.match(/<body[^>]* data-result="([^"]*)"/)?.[1],'pass');
 }finally{rmSync(dir,{recursive:true,force:true,maxRetries:3});}
}
for (const width of [1100,390])test('existing staff on launch, live promotion and explicit handoff at '+width,{skip:!chrome},async()=>{
 checkWindow(viewport(await fixture(),width));
});

// Run the actual account window and preload with just the Electron IPC boundary
// stubbed out. Each fresh frame receives one possible set of linked methods.
function accountWindow(methods){
 window.process={isMainFrame:true};
 window.require=()=>({ipcRenderer:{
  on(){},
  async invoke(_,action){
   if(action==='init')return {screen:methods.length?'setup_start':'sign_in',phase:'ready',providers:['discord','google'],
    authenticatorSetupEnabled:true,setupMethods:methods,rememberedSession:true};
   if(action==='cancel_setup')return {screen:'sign_in',phase:'setup_cancelled'};
   throw Error('unexpected action');
  }
 }});
 window.addEventListener('load',async()=>{
  const $=id=>document.getElementById(id);
  const check=(element,expected)=>{
   if(!!element.offsetWidth!==expected||expected&&element.disabled)throw Error(element.id||element.dataset.provider||'divider');
  };
  try{
   const social=Array.from(document.querySelectorAll('[data-provider]'));
   if(social.length!==2)throw Error('providers');
   if(methods.length){
    for(const button of social)check(button,methods.includes(button.dataset.provider));
    for(const id of ['email','password','submit'])check($(id),methods.includes('email'));
    check(document.querySelector('.divider'),methods.includes('email')&&methods.length>1);
    check($('cancel-setup'),true);
    $('cancel-setup').click();
    await new Promise(resolve=>setTimeout(resolve,10));
   }else{
    $('open-setup').click();
    if(!$('status').textContent.includes('Sign in first'))throw Error('signed-out guidance');
   }
   for(const element of [...social,$('email'),$('password'),$('submit')])check(element,true);
   if(document.querySelectorAll('iframe').length)throw Error('unexpected frame');
   parent.document.body.dataset.result='pass';
  }catch(e){parent.document.body.dataset.result=methods.join('+')+' failed '+e.message;}
 });
}
for(const brand of ['Beta',''])test('linked methods in the '+(brand||'stable')+' authenticator window',{skip:!chrome},()=>{
 const shell=readFileSync(join(root,'electron/erafieldAccountLifecycle'+brand+'.html'),'utf8');
 const preload=readFileSync(join(root,'electron/erafieldAccountLifecyclePreload.cjs'),'utf8');
 for(const methods of [[],['email'],['google'],['discord'],['email','google'],['email','discord'],['google','discord'],['email','google','discord']]){
  const code='('+accountWindow+')('+JSON.stringify(methods)+');'+preload;
  const html=shell.replace("script-src 'none'","script-src 'unsafe-inline'").replace('</body>',()=>'<script>'+code+'</script></body>');
  checkWindow(viewport(html,520,730));
 }
});
