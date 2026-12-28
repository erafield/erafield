// Isolated hosted-runner only. Exercise the installed game through ordinary
// UI actions and its shipped save API, then read the saved campaign on disk.
import fs from 'node:fs';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {createHash,randomBytes} from 'node:crypto';
import {createServer} from 'node:net';
import {setTimeout as delay} from 'node:timers/promises';
const env=process.env,windows=process.platform==='win32',mac=process.platform==='darwin';
const [exe,base,out,source,archive,resumeFile,...rest]=process.argv.slice(2);
const {join,dirname,resolve}=path;
const expect=(ok,code)=>{if(!ok)throw Error(code)};
const norm=s=>windows?resolve(s).toLowerCase():resolve(s);
const eq=(a,b)=>norm(a)===norm(b);
const canonical=p=>{expect(path.isAbsolute(p)&&eq(fs.realpathSync.native(p),p)&&!fs.lstatSync(p).isSymbolicLink(),'path');return p};
const below=(dir,p)=>norm(p).startsWith(norm(dir)+path.sep);
expect(!rest.length&&env.GITHUB_ACTIONS==='true'&&env.GITHUB_REPOSITORY==='erafield/erafield'&&env.RUNNER_ENVIRONMENT==='github-hosted'&&env.STABLE_ISOLATED==='1','disposable hosted VM with egress blocked required');
expect(/^[0-9a-f]{40}$/.test(source)&&/^[0-9a-f]{64}$/.test(archive)&&typeof WebSocket==='function','host refused');
const tmp=canonical(fs.realpathSync.native(env.RUNNER_TEMP));
expect(path.isAbsolute(out)&&below(tmp,out)&&!fs.existsSync(out),'fresh evidence required');
fs.mkdirSync(out,{recursive:true,mode:0o700});canonical(out);
const report={schema:'erafield-installed-campaign/1',platform:process.platform,arch:process.arch,source,result:'running',events:[]};
const log=(event,details={})=>{
  const row={time:new Date().toISOString(),event,...details};
  report.events.push(row);
  fs.appendFileSync(join(out,'steps.jsonl'),JSON.stringify(row)+'\n');
  console.log('Stable native QA',event);
};
const hash=b=>createHash('sha256').update(b).digest('hex');
const digest=async p=>{const h=createHash('sha256');for await(const b of fs.createReadStream(canonical(p)))h.update(b);return h.digest('hex')};
const stable=join(base,'erafield-connected-stable-data'),profile=join(stable,'erafield-private-desktop');
const games=join(profile,'server/data/games');
const asar=join(dirname(exe),mac?'../Resources/app.asar':'resources/app.asar');
const origin='http://127.0.0.1:4180';
const title='Native QA '+randomBytes(6).toString('hex');
const childEnv={};
for(const [k,v] of Object.entries(env))if(/^(?:path|systemroot|windir|systemdrive|userprofile|username|homedrive|homepath|localappdata|appdata|temp|tmp|tmpdir|programfiles(?:\(x86\))?|programdata|public|pathext|comspec|os|processor_architecture|home|user|lang|lc_all|display|xauthority|xdg_(?:config_home|runtime_dir|data_home|cache_home)|cffixed_user_home|__cf_user_text_encoding|__cfbundleidentifier|logname|shell|tz|dbus_session_bus_address|libgl_always_software)$/i.test(k))childEnv[k]=v;
async function preflight(){
  expect(['win32-x64','darwin-arm64','linux-x64'].includes(process.platform+'-'+process.arch),'platform');
  canonical(base);canonical(stable);canonical(exe);
  if(windows){
    expect(/^C:\\Users\\[^\\]+$/i.test(env.USERPROFILE)&&below(env.USERPROFILE,base)&&eq(env.APPDATA,base)&&eq(exe,join(env.LOCALAPPDATA,'Programs/erafield/erafield.exe')),'Windows path');
  }else{
    const home=canonical(env.HOME);
    expect(process.getuid()>0&&below(tmp,home)&&eq(base,join(home,mac?'Library/Application Support':'.config')),'disposable home');
    expect(mac?eq(home,env.CFFIXED_USER_HOME):eq(base,env.XDG_CONFIG_HOME)&&!!env.DISPLAY,'desktop environment');
    expect(eq(exe,join(home,mac?'Applications/erafield.app/Contents/MacOS/erafield':'.local/opt/erafield/erafield')),'installed path');
  }
  expect(fs.existsSync(profile)===!!resumeFile,'unexpected profile state');
  report.archive=await digest(asar);
  expect(report.archive===archive,'archive pin');
  report.executable=await digest(exe);
  log('pristine-install-checked',{archive:report.archive,executable:report.executable});
}
async function free(port){
  const srv=createServer();
  return new Promise((ok,no)=>{
    srv.on('error',()=>no(Error('loopback port already used')));
    srv.listen(port,'127.0.0.1',()=>{const p=srv.address().port;srv.close(()=>ok(p))});
  });
}
async function connect(port,alive){
  const deadline=Date.now()+(windows?205000:65000);
  let inspect=0;
  let page;
  while(Date.now()<deadline){
    expect(alive(),'process stopped during boot');
    const pages=await fetch('http://127.0.0.1:'+port+'/json/list',{redirect:'error',signal:AbortSignal.timeout(2000)}).then(r=>r.json()).catch(()=>[]);
    page=pages.find(p=>p.type==='page'&&p.url.split('#')[0]===origin+'/');
    if(windows&&!page&&Date.now()>inspect){
      inspect=Date.now()+12000;
      const state={targets:pages?.length??0,profile:fs.existsSync(profile),blank:pages.some(p=>p.url==='about:blank'),local:pages.some(p=>p.url.startsWith(origin+'/'))};
      const file=join(games,'../logs/app.log');
      if(fs.existsSync(file)&&fs.lstatSync(file).isFile()&&fs.statSync(file).size<3000000){
        const tail=fs.readFileSync(canonical(file),'utf8').slice(-16384);
        state.events=[...new Set(tail.match(/(?:main|window|gpu|server|community)\.[a-zA-Z]{2,36}/g)??[])].slice(-10);
        const err=tail.split(/\r?\n/).reverse().find(s=>s.includes('main.bootFailed'));
        if(err){
          const reason=err.match(/(?:missing|refused|invalid|ACL|mismatch|profile|startup|runtime|worker|provider|custody|geography|map|account|denied|EACCES|EPERM|ENOENT|locked|timeout|handshake|server|session|storage|community|path|unavailable|certificate|cannot|integrity)/gi);
          const entry=JSON.parse(err);
          const msg=String(entry.message).split(/\r?\n/)[0].replace(/(?:[a-zA-Z]:[\\/]|https?:)[^\s]+/g,'[path]').replace(/[A-Za-z0-9_=-]{23,}/g,'[id]').replace(/[^a-zA-Z0-9_.\[\] :,()-]/g,' ').slice(0,200);
          state.bootError=/password|authorization|cookie|secret|bearer|token|key=/i.test(msg)?'redacted':msg;
          state.bootMessageSha256=hash(entry.message);
          state.milestones=['community','community/journal','server/data/games','server/data/scenarios','.erafield-profile.json','server/data/logs'].filter(f=>fs.existsSync(join(profile,f)));
          log('startup-fatal',state);
          throw Error('startup failure in main process');
        }
      }
      log('waiting-for-window',state);
    }
    if(page)break;
    await delay(500);
  }
  expect(page,'game renderer not found on loopback');
  const wsUrl=new URL(page.webSocketDebuggerUrl);
  expect(wsUrl.origin==='ws://127.0.0.1:'+port&&/^\/devtools\/page\/[\da-f-]+$/i.test(wsUrl.pathname),'CDP target');
  const ws=new WebSocket(wsUrl);
  let seq=0;
  const pending=new Map();
  await new Promise((ok,no)=>{
    const timer=setTimeout(()=>no(Error('renderer attach timeout')),7000);
    ws.onopen=()=>{clearTimeout(timer);ok()};
    ws.onerror=()=>{clearTimeout(timer);no(Error('renderer attach error'))};
  });
  ws.onmessage=e=>{
    const v=JSON.parse(e.data);
    if(pending.has(v.id))pending.get(v.id)(v);
  };
  ws.onclose=()=>{for(const receive of [...pending.values()])receive({error:true})};
  function send(method,params={}){
    return new Promise((ok,no)=>{
      const id=++seq,t=setTimeout(()=>{pending.delete(id);no(Error(method+' timeout'))},method==='Page.captureScreenshot'?90000:65000);
      pending.set(id,v=>{clearTimeout(t);pending.delete(id);if(v.error)no(Error(method+' failed'));else ok(v.result)});
      ws.send(JSON.stringify({id,method,params}));
    });
  }
  async function evaluate(fn,...args){
    const wrapper='(async()=>{if(location.origin!=="'+origin+'")throw Error("origin");return ('+fn.toString()+')(...'+JSON.stringify(args)+')})()';
    const r=await send('Runtime.evaluate',{expression:wrapper,returnByValue:true,awaitPromise:true,userGesture:true});
    if(r.exceptionDetails){
      const m=r.exceptionDetails.exception?.description??'';
      const reason=['origin','Failed to fetch','NetworkError','is not defined','reading','SyntaxError','is not a function','null','undefined','SecurityError'].find(k=>m.includes(k))??'other';
      throw Error('renderer '+fn.name+' '+reason);
    }
    return r.result.value;
  }
  return {evaluate,snapshot:async clip=>Buffer.from((await send('Page.captureScreenshot',
    {format:'png',clip,fromSurface:true})).data,'base64'),close:async()=>{
    try{await evaluate(function quit(){setTimeout(()=>window.close(),50);return true})}
    catch{try{await send('Page.close')}catch{}}finally{ws.close()}
  }};
}

// UI text and labels only. No account handling or provider setup.
function ui(action=null){
  const visible=x=>x.offsetWidth&&!x.disabled&&getComputedStyle(x).visibility!=='hidden';
  const label=b=>b.innerText.trim().split('\n')[0].trim();
  const buttons=[...document.querySelectorAll('button')].filter(visible);
  if(action){
    const button=buttons.find(b=>label(b).toLowerCase()===action.toLowerCase());
    if(!button)return false;
    button.click();return true;
  }
  const text=document.body.innerText;
  return {labels:buttons.map(label).filter(Boolean).map(s=>s.toLowerCase()),canada:text.includes('Canada'),
    hud:buttons.some(b=>/^advance time$/i.test(label(b)))||text.includes('Advance time'),
    loading:/loading campaign/i.test(text),setup:!!document.querySelector('[data-setup-choice-open],[data-setup-choice]'),
    language:buttons.some(b=>label(b)==='English')&&buttons.some(b=>/Deutsch|FranÃ§ais|EspaÃ±ol|LatvieÅ¡u/.test(label(b))),
    canvas:[...document.querySelectorAll('canvas')].filter(visible).length};
}
async function library(){
  const r=await fetch('/api/library',{cache:'no-store',redirect:'error'});
  if(!r.ok)return {status:r.status};
  const j=await r.json();
  if(!Array.isArray(j.games))return {status:'not a library'};
  return {status:r.status,games:j.games.map(g=>g.id),id:j.activeGameId,scenario:j.selectedScenarioId};
}
async function gameRecord(id,name){
  const url='/api/games/'+encodeURIComponent(id);
  const r=await fetch(url,{cache:'no-store',redirect:'error',...(name?{method:'PUT',body:JSON.stringify({name}),headers:{'Content-Type':'application/json'}}:{})});
  if(!r.ok)return {status:r.status};
  const j=await r.json(),g=j.data.game;
  return {status:r.status,id:j.game.id,name:j.game.name,scenario:j.game.scenarioId,country:g.country,date:g.gameDate,round:g.round};
}
function fromDisk(id){
  const folder=canonical(join(games,id));
  const read=n=>JSON.parse(fs.readFileSync(canonical(join(folder,n)),'utf8'));
  const m=read('game-instance.json'),g=read('game.json');
  return {id:m.id,name:m.name,scenario:m.scenarioId,country:g.country,date:g.gameDate,round:g.round};
}
function compare(a,b){
  for(const k of ['id','name','scenario','country','date','round'])expect(JSON.stringify(a[k])===JSON.stringify(b[k]),'save mismatch '+k);
}
// The Linux guest can save a campaign even if GPU initialization failed.
// Verify the installed renderer on both launches, using software WebGL in Xvfb.
async function verifyLinuxMap(client,resume){
  const deadline=Date.now()+96000;
  while(Date.now()<deadline){
    const view=await client.evaluate(async function readMap(){
      const canvas=document.querySelector('canvas.maplibregl-canvas');
      if(!canvas||document.querySelector('.oh-setup,dialog.ef-ed-modal[open]'))return null;
      const gl=canvas.getContext('webgl2');
      if(!gl||gl.isContextLost()||gl.drawingBufferWidth<=150||gl.drawingBufferHeight<=120)return null;
      const ext=gl.getExtension('WEBGL_debug_renderer_info');
      if(!String(gl.getParameter(ext?.UNMASKED_RENDERER_WEBGL??gl.RENDERER)).includes('SwiftShader'))return null;
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
      if(gl.isContextLost()||!canvas.isConnected)return null;
      const r=canvas.getBoundingClientRect();
      const x=Math.ceil(Math.max(0,r.left)),y=Math.ceil(Math.max(0,r.top));
      const width=Math.floor(Math.min(innerWidth,r.right)-x),height=Math.floor(Math.min(innerHeight,r.bottom)-y);
      if(width<=150||height<=120)return null;
      let hits=0;
      for(const fx of [.24,.37,.53,.67,.78])for(const fy of [.29,.43,.58,.72]){
        if(document.elementFromPoint(x+width*fx,y+height*fy)?.closest('.maplibregl-map'))hits++;
      }
      return {hits,clip:{x,y,width,height,scale:1}};
    });
    if(view&&view.hits>=10){
      const png=await client.snapshot(view.clip);
      if(png.length>16000&&png.length<15000000&&png.subarray(0,8).toString('hex')==='89504e470d0a1a0a'){
        log('map-frame',{resume:!!resume,hits:view.hits,webgl2:true,bytes:png.length});
        return;
      }
    }
    await delay(1100);
  }
  throw Error('No visible WebGL 2 map in the installed campaign');
}

async function play(client,resume){
  const ev=client.evaluate,started=Date.now();
  let initial,reason;
  for(let i=0;i<80;i++){
    try{
      const ready=await ev(function readiness(){
        return document.readyState==='complete'&&!!document.body&&document.visibilityState==='visible'&&
          !!document.querySelector('#root > *')&&document.querySelectorAll('button').length>0
      });
      if(ready){
        initial=await ev(library);
        if(initial.status===200)break;
        reason='catalog '+initial.status;
      }else reason='page loading';
    }catch(err){reason=err.message}
    if(i%12===0)log('wait-for-game',{reason});
    await delay(750);
  }
  expect(initial?.status===200,'renderer start '+reason);
  expect(initial.status===200,'library status '+initial.status);
  if(resume){
    expect(initial.id===resume.id&&initial.games.includes(resume.id),'game missing on restart');
    compare(await ev(gameRecord,resume.id,null),resume);
    log('reopened-in-library',{id:resume.id});
  }
  let entered=0,lastAction='',lastClicked=0,lastCheck=0,advances=0;
  const seen=new Set(),counts=new Map();
  while(Date.now()-started<(windows?175000:95000)){
    const s=await ev(ui);
    const has=b=>s.labels.includes(b.toLowerCase());
    const act=async b=>{
      if(!b||!has(b)||(counts.get(b)||0)>=6||lastAction===b&&Date.now()-lastClicked<1700)return false;
      if(!await ev(ui,b))return false;
      log('ui',{button:b});lastAction=b;lastClicked=Date.now();seen.add(b);counts.set(b,(counts.get(b)||0)+1);
      return true;
    };
    if(s.language&&await act('English')){await delay(1000);continue}
    if((s.setup||has('Not now'))&&await act('Not now')){await delay(800);continue}
    if(s.hud&&s.canada&&!s.loading){
      if(++entered>=3){
        const cat=await ev(library);
        expect(cat.status===200&&typeof cat.id==='string'&&/^[a-zA-Z0-9_-]+$/.test(cat.id),'no active game');
        if(!resume)expect(!initial.games.includes(cat.id)&&seen.has('Begin campaign'),'no new campaign');
        else expect(cat.id===resume.id,'different campaign after resume');
        const record=await ev(gameRecord,cat.id,null);
        expect(record.status===200&&record.country==='Canada'&&record.date&&record.round!=null&&record.scenario,'campaign details');
        log('campaign-HUD',{resume:!!resume,id:cat.id,country:record.country,date:record.date,round:record.round,scenario:record.scenario,canvases:s.canvas});
        if(!windows&&!mac)await verifyLinuxMap(client,resume);
        if(resume){compare(record,resume);compare(fromDisk(cat.id),resume);return resume}
        const saved=await ev(gameRecord,cat.id,title);
        expect(saved.status===200,'metadata save status '+saved.status);
        const expected={...record,name:title};
        compare(saved,expected);compare(await ev(gameRecord,cat.id,null),expected);compare(fromDisk(cat.id),expected);
        log('campaign-save-and-disk-match',{id:cat.id,title});
        return expected;
      }
      await delay(1100);continue;
    }
    entered=0;
    if(Date.now()-lastCheck>12000){
      lastCheck=Date.now();
      log('renderer-state',{buttons:s.labels.length,ready:s.hud,canada:s.canada,loading:s.loading,available:s.labels.filter(b=>/^(english|continue|new game|games|new campaign|resume|resume campaign|canada|begin campaign|configure campaign|next|not now|play|skip|modern day|worlds|play now|skip for now|start game|play scenario|back|close|start campaign)$/.test(b)).slice(0,20)});
    }
    if(!s.loading){
      let next;
      if(resume)next=['Resume campaign','Resume','Continue','Games'].find(b=>has(b)&&(b!=='Games'||!seen.has(b)));
      else if(!seen.has('Begin campaign')){
        next=['Begin campaign','Configure campaign','Canada','New campaign','New game'].find(b=>has(b)&&!seen.has(b));
        if(has('Canada')&&!seen.has('Canada')&&!seen.has('Configure campaign'))next='Canada';
      }
      if(!next&&advances<7)next=['Continue','Next','Skip for now'].find(has);
      if(next&&await act(next)){if(next==='Continue'||next==='Next')advances++;await delay(1050);continue}
    }
    await delay(650);
  }
  throw Error('campaign HUD timeout');
}

async function cycle(resume){
  await free(4180);
  const port=await free(0);
  const child=spawn(exe,['--remote-debugging-address=127.0.0.1','--remote-debugging-port='+port,
     ...(mac?['--enable-logging=stderr']:windows?[]:['--use-gl=angle','--use-angle=swiftshader'])],{
    env:childEnv,cwd:dirname(exe),stdio:['ignore','ignore','pipe'],windowsHide:false
  });
  const errors=new Set(),diagnostics=new Set();
  child.stderr.on('data',buf=>{
    const s=buf.toString();
    for(const line of s.split(/\r?\n/)){
      if(diagnostics.size>=10||!/GPU process|sandbox|FATAL|[Ww]eb[Gg][Ll]|OpenGL|Metal|context lost/i.test(line)||/https?:|token|key|password|Bearer|cookie|secret|Authorization/i.test(line))continue;
      const msg=line.replace(/\/[^\s]+/g,'[path]').replace(/[a-z0-9_-]{30,}/ig,'[id]').replace(/[^a-z0-9.,: ()_\[\]-]/ig,' ').slice(0,170);
      if(!diagnostics.has(msg)){log('diagnostic',{msg});diagnostics.add(msg)}
    }
    for(const [code,re] of Object.entries({cdp:/DevTools listening/,display:/missing X server|DISPLAY not set/i,sandbox:/no usable sandbox|sandbox helper binary|Failed to move to new namespace/i,graphics:/GPU process|WebGL|Vulkan|OpenGL/i,boot:/could not start|launch admission|bootFailed/i,missingLibrary:/error while loading shared libraries/,crash:/FATAL|segmentation fault/i})){
      if(re.test(s))errors.add(code);
    }
  });
  let stopped=false,exitCode;
  child.once('error',()=>{errors.add('spawn');stopped=true});
  child.once('exit',(code,signal)=>{if(signal)errors.add(signal);exitCode=code;stopped=true});
  let client,record;
  try{
    log('process-start',{resume:!!resume,pid:child.pid});
    client=await connect(port,()=>!stopped);
    canonical(profile);
    const marker=JSON.parse(fs.readFileSync(canonical(join(profile,'.erafield-profile.json')),'utf8'));
    expect(marker.application==='io.github.erafield.erafield'&&marker.purpose==='private-desktop','wrong profile');
    log('owned-renderer',{resume:!!resume});
    record=await play(client,resume);
  }finally{
    if(client&&!stopped){
      await client.close();
      for(let i=0;i<110&&!stopped;i++)await delay(250);
    }
    const forced=!stopped;
    if(forced){child.kill('SIGKILL');child.stderr.destroy();child.unref()}
    log('process-end',{resume:!!resume,exitCode,forced,signals:[...errors],profileCreated:fs.existsSync(profile)});
  }
  expect(stopped&&exitCode===0,'game did not quit cleanly');
  await free(4180);
  compare(fromDisk(record.id),record);
  log('saved-after-quit',{id:record.id,gameSha256:await digest(join(games,record.id,'game.json')),metaSha256:await digest(join(games,record.id,'game-instance.json'))});
  return record;
}
try{
  await preflight();
  const prior = resumeFile ? JSON.parse(fs.readFileSync(canonical(resumeFile),'utf8')).campaign : null;
  if(resumeFile)expect(prior&&/^[a-zA-Z0-9_-]+$/.test(prior.id),'prior campaign required');
  const record=await cycle(prior);
  await cycle(record);
  expect(report.archive===await digest(asar)&&report.executable===await digest(exe),'installation changed');
  report.result='pass';report.campaign=record;
  log('verified',{launches:2,metadataSaved:!resumeFile,upgradedCampaign:!!resumeFile,gameplayTurn:false});
}catch(e){
  report.result='failed';process.exitCode=1;
  log('failure',{reason:String(e.message||'unknown').replace(/[^\w .:-]/g,'?').slice(0,115),location:String(e.stack).match(/launch\.mjs:\d+:\d+/)?.[0]});
}finally{
  fs.writeFileSync(join(out,'launch.json'),JSON.stringify(report,null,2)+'\n',{flag:'wx'});
}
