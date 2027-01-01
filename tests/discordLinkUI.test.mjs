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
import {AccountStatus} from './src/Game/GameUI/ErafieldCommunityPanel.jsx';
import {createNativeAccountPresentation} from './src/runtime/erafieldNativeAccountPresentation.js';
import './src/erafieldFoundations.css';

let sequence=0, linked=false, launch=0, reads=0, settle;
const snapshot=async()=>({sequence:++sequence,view:{
 phase:'verified',assurance:{username:'AtlasPilot',emailVerified:true,profileComplete:true,mfaSatisfied:true},
 presentationEpoch:'a'.repeat(32),securityEpoch:'b'.repeat(32),displayName:'AtlasPilot',activity:'idle',persistence:'remembered'}});
const details=()=>({phase:'complete',username:'AtlasPilot',linkedProviders:linked?['email','discord']:['email'],nextRenameEpoch:null,mfaSatisfied:true});
const controller=createNativeAccountPresentation({desktop:true,currentOrigin:'http://127.0.0.1:4180',
 bridge:{read:snapshot,verify:snapshot,subscribeSessionChange(){return ()=>{};}},
 security:{accountStatus:async()=>{reads++;return details();},renameAccount:async()=>details(),
  linkDiscord:async()=>{launch++;
   if(launch===1)return new Promise(done=>{settle=done;});
   if(launch===2)return {phase:'not_linked'};
   linked=true;return details();
  },
  cancelDiscordLink:async()=>{settle({phase:'cancelled'});return {phase:'cancelled'};}
 }
});
const root=createRoot(document.querySelector('main'));
const find=label=>[...document.querySelectorAll('button')].find(el=>el.textContent===label&&!el.disabled);
async function wait(ok){
 for(let i=0;i<100;i++){if(ok())return;await new Promise(r=>setTimeout(r,25));}
 throw Error('timeout '+ok);
}
const click=async label=>{await wait(()=>find(label));find(label).click();};
const check=(v,m)=>{if(!v)throw Error(m);};
async function run(){
 await controller.verify();
 root.render(<AccountStatus controller={controller}/>);
 await click('AtlasPilot');await wait(()=>find('Link Discord'));
 check(launch===0&&reads===1,'unexpected provider launch');
 const box=document.querySelector('.ef-account-connections');
 check(box.getBoundingClientRect().right<=innerWidth&&box.scrollWidth<=box.clientWidth+1,'overflow');
 check(box.textContent.includes('same verified email'),'missing email guidance');
 await click('Link Discord');await click('Cancel');
 await wait(()=>box.textContent.includes('cancelled'));
 await click('Link Discord');await wait(()=>box.textContent.includes("wasn't linked"));
 await click('Link Discord');await wait(()=>box.textContent.includes('Discord linked.'));
 check(!find('Link Discord')&&linked&&launch===3,'stale link action');
 document.querySelector('.ef-account-close').click();await wait(()=>!document.querySelector('.ef-account-connections'));
 await click('AtlasPilot');await wait(()=>document.querySelector('.ef-account-connections')?.textContent.includes('Linked'));
 check(reads===1&&launch===3&&!find('Link Discord'),'cached account was refetched or relinked');
 root.unmount();controller.dispose();
}
run().then(()=>parent.document.body.dataset.result='pass').catch(e=>{parent.document.body.dataset.result=e.message;});
`;

async function fixture(){
 const b=await build({stdin:{contents:entry,resolveDir:root,loader:'jsx'},bundle:true,format:'esm',jsx:'automatic',write:false,
  loader:{'.woff2':'dataurl','.svg':'dataurl','.png':'dataurl','.jpg':'dataurl'},outfile:'app.js',minify:true,define:{'window.location.origin':'"http://127.0.0.1:4180"','location.origin':'"http://127.0.0.1:4180"','import.meta.url':'"http://127.0.0.1:4180/panel.js"','import.meta.env':'{"VITE_ERAFIELD_PRIVATE_DESKTOP":true}','process.env.NODE_ENV':'"production"'}});
 const get=ext=>b.outputFiles.find(f=>f.path.endsWith(ext)).text;
 return '<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \x27none\x27;script-src \x27unsafe-inline\x27;style-src \x27unsafe-inline\x27;font-src data:">'+
  '<style>'+get('.css')+'</style><body><main></main><script>window.onerror=msg=>parent.document.body.dataset.result=String(msg).slice(0,160)</script><script type="module">'+get('.js')+'</script>';
}
// Headless Chromium can clamp narrow windows to 500px. Use an exact inner
// viewport so the account card is checked at the requested width.
function viewport(html,width,height=700){
 return '<!doctype html><meta charset="utf-8"><body style="margin:0"><iframe style="border:0;display:block" width="'+width+
  '" height="'+height+'" srcdoc="'+html.replaceAll('&','&amp;').replaceAll('"','&quot;')+'"></iframe>';
}
test('Discord connection bundles with the desktop Account panel', async()=>{
 assert.match(await fixture(),/Link Discord/);
});
for (const width of [1100,390])test('Discord linking, cancellation, mismatch and cached status at '+width,{skip:!chrome},async()=>{
 const dir=mkdtempSync(join(tmpdir(),'discord-link-ui-'));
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
