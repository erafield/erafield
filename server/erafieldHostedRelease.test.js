import test from "node:test";
import assert from "node:assert/strict";
import {generateKeyPairSync,sign,verify} from "node:crypto";
import {createRequire} from "node:module";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import {waitForDesktop} from "../scripts/desktop/launch.mjs";
import {hostedCscHash,hostedCompilerPath,provisionCompiler,checkHostedCompiler} from "../scripts/desktop/compiler.mjs";
import worker,{authorize} from "../tools/beta-signing/worker.mjs";
import {signMetadata} from "../scripts/desktop/sign.mjs";
import {addRuntimeDependencies,reviewRuntimeDependencies} from "../scripts/desktop/runtime-dependencies.mjs";
import {review,gate,checkProduct,hash,game} from "../scripts/desktop/policy.mjs";
import {desktopPlan} from "../scripts/desktop/electron.mjs";
import {workshopPlan,workshopPins,closureSha256} from "../scripts/desktop/workshop-pins.mjs";
const ref="refs/heads/beta",sha="b".repeat(40);
const workflow=game+"/.github/workflows/erafield-beta-release.yml@"+ref;
const bytes=Buffer.from(JSON.stringify({schema:"erafield-desktop/1",channel:"beta",version:"0.1.4",repository:game,commit:sha,
 installers:{"linux-x64":{},"darwin-arm64":{},"win32-x64":{}}}));
test("GitHub authorizes dispatchers. Wrong repository, stale source, fork, PR or unverified retry fails",()=>{
 const env={GITHUB_REPOSITORY:game,GITHUB_REPOSITORY_ID:"1481630439",GITHUB_EVENT_NAME:"workflow_dispatch",GITHUB_WORKFLOW_REF:workflow,GITHUB_REF:ref,
  GITHUB_RUN_ATTEMPT:"1",RUNNER_ENVIRONMENT:"github-hosted",GITHUB_SHA:sha,ERAFIELD_BETA_VISIBILITY:"private"};
 const repo={id:1481630439,full_name:game,private:true,visibility:"private",archived:false,fork:false};
 const renamed="erafield/erafield-internal";
 const changed={...env,GITHUB_REPOSITORY:renamed,GITHUB_WORKFLOW_REF:workflow.replace(game,renamed)};
 gate(changed,{...repo,full_name:renamed},sha);
 const publicJob={...env,ERAFIELD_BETA_VISIBILITY:"public"};
 const publicRepo={...repo,private:false,visibility:"public"};
 gate(publicJob,publicRepo,sha);
 assert.throws(()=>gate({...changed,ERAFIELD_BETA_VISIBILITY:"public"},{...publicRepo,full_name:renamed},sha));
 assert.throws(()=>gate(publicJob,repo,sha));
 assert.throws(()=>gate(env,publicRepo,sha));
 for(const delta of [{visibility:"internal"},{private:true},{archived:true},{fork:true},{id:1},{full_name:"other/erafield"}])
  assert.throws(()=>gate(publicJob,{...publicRepo,...delta},sha));
 for(const key of Object.keys(publicJob))assert.throws(()=>gate({...publicJob,[key]:"wrong"},publicRepo,sha),key);
 assert.throws(()=>gate(changed,repo,sha));
 assert.throws(()=>gate({...changed,GITHUB_WORKFLOW_REF:workflow},{...repo,full_name:renamed},sha));
 for(const actor of ["owner","other-admin","maintainer"])gate({...env,GITHUB_ACTOR:actor},repo,sha);
 for(const key of Object.keys(env))assert.throws(()=>gate({...env,[key]:"wrong"},repo,sha),key);
 for(const change of [{private:false},{archived:true},{id:1},{full_name:"test"}])assert.throws(()=>gate(env,{...repo,...change},sha));
 assert.throws(()=>gate(env,repo,"a".repeat(40)));
});
test("the signer accepts one exact document from an authenticated beta job and rejects altered claims or bytes",async()=>{
 const {privateKey,publicKey}=generateKeyPairSync("rsa",{modulusLength:2048});
 const jwk={...publicKey.export({format:"jwk"}),alg:"RS256",kid:"test",use:"sig"};
 const k=async()=>[jwk],part=x=>Buffer.from(JSON.stringify(x)).toString("base64url");
 const claims={iss:"https://token.actions.githubusercontent.com",repository:game,repository_id:"1481630439",repository_visibility:"private",
  ref,event_name:"workflow_dispatch",runner_environment:"github-hosted",run_attempt:"1",workflow_ref:workflow,workflow_sha:sha,
  sha,run_id:"123",nbf:999,iat:999,exp:1300,aud:"erafield-beta:"+hash(bytes)};
 function jwt(changes={},alg="RS256"){
  const msg=part({alg,kid:"test"})+"."+part({...claims,...changes});
  return msg+"."+sign("sha256",Buffer.from(msg),privateKey).toString("base64url");
 }
 await authorize(jwt(),bytes,k,1000);
 const publicClaims={repository_visibility:"public"};
 await authorize(jwt(publicClaims),bytes,k,1000);
 for(const change of [{repository_id:"1"},{repository:"other/erafield"},{ref:"refs/heads/main"},
  {event_name:"pull_request"},{run_attempt:"2"},{repository_visibility:"internal"},{workflow_sha:"d".repeat(40)}])
  await assert.rejects(authorize(jwt({...publicClaims,...change}),bytes,k,1000));
 const repository="erafield/erafield-internal",workflow_ref=workflow.replace(game,repository);
 await authorize(jwt({repository,workflow_ref}),bytes,k,1000);
 for(const bad of [{repository},{workflow_ref},{repository,workflow_ref,repository_visibility:"public"},
   {repository,workflow_ref,repository_id:"1"}])await assert.rejects(authorize(jwt(bad),bytes,k,1000));
 // Exercise the same admission digest as the reviewed desktop plan. The
 // separately deployed signer deliberately keeps its own independent pin.
 const approved=workshopPlan({image:[],archiveInventory:[]}).admissionSha256;
 const checkPlan=async (admissionSha256,visibility="private")=>{
  const plan=Buffer.from(JSON.stringify({schema:"erafield-windows-build/2",admissionSha256,
   identity:{channel:"beta",platform:"desktop",sourceState:"clean",sourceCommit:sha,build:claims.run_id,gameVersion:"0.1.7"}}));
  await authorize(jwt({aud:"erafield-beta:"+hash(plan),repository_visibility:visibility}),plan,k,1000);
 };
 await checkPlan(approved);
 await checkPlan(approved,"public");
 await assert.rejects(checkPlan(hash("unreviewed admission"),"public"),e=>e.check==="admission");
 const identity={channel:"beta",platform:"desktop",sourceState:"clean",sourceCommit:sha,build:claims.run_id,gameVersion:"0.3.1"};
 const manifest=Buffer.from(JSON.stringify({schema:"erafield-release-delivery/2",channel:"beta",web:null,
  sourceCommit:sha,gameVersion:identity.gameVersion,desktop:{identity}}));
 const auth={...publicClaims,aud:"erafield-beta:"+hash(manifest)};
 await authorize(jwt(auth),manifest,k,1000);
 await assert.rejects(authorize(jwt({...auth,run_id:"456"}),manifest,k,1000));
 await assert.rejects(checkPlan(hash("unreviewed admission")),e=>e.check==="admission");
 for(const key of Object.keys(claims))await assert.rejects(authorize(jwt({[key]:"invalid"}),bytes,k,1000),key);
 await assert.rejects(authorize(jwt(),bytes,k,1300));
 await assert.rejects(authorize(jwt(),Buffer.concat([bytes,Buffer.from("\n")]),k,1000));
 await assert.rejects(authorize(jwt({},"none"),bytes,k,1000));
 await assert.rejects(authorize(jwt(),bytes,async()=>[],1000));
 const now=Math.floor(Date.now()/1000);
 const issue=jwt({...publicClaims,nbf:now-5,iat:now-5,exp:now+60});
 const signer=generateKeyPairSync("ed25519");
 const env={BETA_SIGNING_KEY:signer.privateKey.export({format:"der",type:"pkcs8"}).toString("base64")};
 const request=data=>new Request("https://sign.example/sign",{method:"POST",body:data,
  headers:{Authorization:"Bearer "+issue,"Content-Length":String(data.length)}});
 const previous=globalThis.fetch,warning=console.warn;
 const messages=[];
 console.warn=(...args)=>messages.push(args);
 try{
  globalThis.fetch=async (url,options)=>{
   assert.equal(options.redirect,"manual");
   assert.equal(url,"https://token.actions.githubusercontent.com/.well-known/jwks");
   return Response.json({keys:[jwk]});
  };
  const response=await worker.fetch(request(bytes),env);
  assert.equal(response.status,200);
  assert(verify(null,bytes,signer.publicKey,new Uint8Array(await response.arrayBuffer())));
  const denied=async(req,label)=>{
   const response=await worker.fetch(req,env);
   assert.equal(response.status,403);
   assert.equal(await response.text(),"Denied");
   assert.equal(response.headers.get("Cache-Control"),"no-store");
   assert.deepEqual(messages.splice(0),[["beta signer denied",label]]);
  };
  await denied(request(Buffer.from("other")),"audience");
  const noToken=request(bytes);
  noToken.headers.delete("Authorization");
  await denied(noToken,"authorization");
  for(const status of [301,302,307,308,403,503]){
   let calls=0;
   globalThis.fetch=async (url,options)=>{
    calls++;
    assert.equal(url,"https://token.actions.githubusercontent.com/.well-known/jwks");
    assert.equal(options.redirect,"manual");
    return Response.json({keys:[jwk]},{status,headers:{Location:"https://other.invalid/keys"}});
   };
   await denied(request(bytes),"github-response");
   assert.equal(calls,1);
  }
  globalThis.fetch=async()=>{throw Error("private diagnostic detail");};
  await denied(request(bytes),"github-keys");
 }finally{globalThis.fetch=previous;console.warn=warning;}
 const stable=Buffer.from(bytes.toString().replace('"channel":"beta"','"channel":"stable"'));
 await assert.rejects(authorize(jwt({aud:"erafield-beta:"+hash(stable)}),stable,k,1000));
});
test("signer client verifies the pinned Ed25519 key before accepting metadata",async()=>{
 const {privateKey,publicKey}=generateKeyPairSync("ed25519");
 const env={GITHUB_RUN_ATTEMPT:"1",ERAFIELD_SIGNER_URL:"https://sign.example/sign",ACTIONS_ID_TOKEN_REQUEST_URL:"https://a.actions.githubusercontent.com/test",
  ACTIONS_ID_TOKEN_REQUEST_TOKEN:"fixture"};
 const request=async(url,params)=>{
  assert.equal(params.redirect,"error");
  if(url.hostname==="sign.example"){
   assert.equal(params.headers.Authorization,"Bearer "+"x".repeat(50));
   return new Response(sign(null,params.body,privateKey));
  }
  assert.equal(url.searchParams.get("audience"),"erafield-beta:"+hash(bytes));
  return Response.json({value:"x".repeat(50)});
 };
 const sig=await signMetadata(bytes,publicKey,env,request);
 assert(verify(null,bytes,publicKey,sig));
 await assert.rejects(signMetadata(bytes,generateKeyPairSync("ed25519").publicKey,env,request));
 await assert.rejects(signMetadata(bytes,publicKey,{...env,ERAFIELD_SIGNER_URL:"http://example.org/sign"},request));
});
test("only metadata jobs can request identity. Only deliberate publication jobs have write access",()=>{
 const yaml=createRequire(import.meta.url)("js-yaml");
 const {jobs,on,permissions,env}=yaml.load(fs.readFileSync(new URL("../.github/workflows/erafield-beta-release.yml",import.meta.url),"utf8"));
 assert.deepEqual(Object.keys(on),["workflow_dispatch"]);assert.equal(on.workflow_dispatch.inputs.publish.default,false);
 assert.equal(permissions.contents,"read");
 assert.equal(env.ERAFIELD_BETA_VISIBILITY,"${{ github.event.repository.visibility }}");
 assert.ok(jobs.test.if.includes("github.event_name == 'workflow_dispatch' && (github.run_attempt == 1 || github.event.repository.visibility == 'public')"));
 assert.deepEqual(jobs.publish.needs,["test","verify"]);
 assert.match(jobs.publish.if,/inputs\.route == 'all-platforms'/);
 assert.match(jobs.publish.if,/needs\.verify\.result == 'success'/);
 assert.match(jobs["windows-draft"].if,/github\.event\.repository\.private == true/);
 for(const [name,j] of Object.entries(jobs)){
  assert.equal(j.permissions?.["id-token"]==="write",["authorize","verify"].includes(name));
  assert.equal(j.permissions?.contents==="write",["publish","windows-draft"].includes(name));
  assert(!JSON.stringify(j).includes("secrets."));
  for(const s of j.steps)if(s.uses)assert.match(s.uses,/^actions\/[a-z-]+@[0-9a-f]{40}$/);
 }
 assert.deepEqual(jobs.build.strategy.matrix.include.map(m=>m.target),["win32-x64","darwin-arm64","linux-x64"]);
 assert.match(jobs.publish.if,/inputs.publish/);
 assert.equal(jobs.test.steps.filter(s=>s.run?.includes("build.mjs propose")).length,1);
});
test("beta renderer compilation has the same heap budget in PRs and installer builds",()=>{
 const yaml=createRequire(import.meta.url)("js-yaml");
 const jobs=kind=>yaml.load(fs.readFileSync(new URL("../.github/workflows/erafield-beta-"+kind+".yml",import.meta.url),"utf8")).jobs;
 const pr=jobs("tests"),release=jobs("release");
 const compile="node scripts/erafield-compile-desktop.mjs";
 // The all-platform proposal launches the compiler as a child process.
 for(const [job,command] of [[pr.test,compile],[release.test,compile],[release.test,"node scripts/desktop/build.mjs propose"]]){
  const step=job.steps.find(s=>s.run===command);
  assert.equal(step?.env?.NODE_OPTIONS,"--max-old-space-size=4096",command);
 }
});

test("installers cannot be substituted across jobs",()=>{
 const id={commit:sha,build:"321",version:"0.1.4",target:"linux-x64",plan:"p",archive:"a"};
 const receipt={...id,installer:{path:"app.run",bytes:bytes.length,sha256:hash(bytes)}};
 checkProduct(receipt,bytes,{...id,name:"app.run"});
 assert.throws(()=>checkProduct(receipt,Buffer.from("other"),{...id,name:"app.run"}));
 for(const key of Object.keys(id))assert.throws(()=>checkProduct(receipt,bytes,{...id,[key]:"wrong",name:"app.run"}),key);
});

test("hosted Windows packaging rejects unverified compiler archives and substituted executables",async t=>{
 const temp=fs.mkdtempSync(path.join(os.tmpdir(),"ef-compiler-"));
 t.after(()=>fs.rmSync(temp,{recursive:true,force:true}));
 assert.equal(hostedCscHash,"2dc1461b1a6e95be9c1beceb4b263141b7bb90e704029344a0c2d1a5693d9007");
 if(process.platform==="win32"){
  await assert.rejects(provisionCompiler(temp,async(url,options)=>{
   assert.equal(new URL(url).hostname,"api.nuget.org");
   assert.equal(options.redirect,"error");
   return new Response("wrong package");
  }),/package digest mismatch/);
  assert.deepEqual(fs.readdirSync(temp),[]);
 }
 const csc=hostedCompilerPath(temp);
 fs.mkdirSync(path.dirname(csc),{recursive:true});
 fs.writeFileSync(csc,"wrong compiler");
 assert.throws(()=>checkHostedCompiler(csc),/compiler digest mismatch/);
});

test("only Windows sets the smoke process owner, in the same step as the launch",()=>{
 const yaml=createRequire(import.meta.url)("js-yaml");
 const {jobs}=yaml.load(fs.readFileSync(new URL("../.github/workflows/erafield-beta-release.yml",import.meta.url),"utf8"));
 const launch=jobs.install.steps.filter(s=>s.run?.includes("smoke.mjs"));
 assert.deepEqual(launch.map(s=>s.if).sort(),["runner.os == 'Linux'","runner.os == 'Windows'","runner.os == 'macOS'"]);
 const win=launch.find(s=>s.if==="runner.os == 'Windows'");
 assert.equal(win.shell,"pwsh");
 assert.equal(win.run.trim(),"./scripts/desktop/windows-owner.ps1\nnode scripts/desktop/smoke.mjs");
 assert.equal(JSON.stringify(jobs).split("windows-owner.ps1").length,2);
});
test("desktop verification requires two matching responses from a live launch and reports safe failure stages",async()=>{
 const html='<meta name="erafield-game-version" content="0.1.4"><meta name="erafield-release-channel" content="beta">';
 const launch=async (responses,exited=()=>null)=>{
  const waits=[];
  await waitForDesktop({version:"0.1.4",exited,diagnose:()=>"profile rejected",
   request:async()=>{const body=responses.shift();if(!body)throw Error("sensitive path");return new Response(body);},
   delay:async ms=>waits.push(ms)});
  return waits;
 };
 assert.deepEqual(await launch([null,html,html]),[1500,4000]);
 for(const [text,reason] of [[null,/no response/],[html.replace("beta","stable"),/channel/],[html.replace("0.1.4","0.1.3"),/version/]]){
  await assert.rejects(launch(Array(101).fill(text)),e=>reason.test(e.message)&&e.message.includes("profile rejected")&&!e.message.includes("sensitive"));
 }
 await assert.rejects(launch([html,null]),/no response/);
 await assert.rejects(launch([...Array(100).fill(null),html]),/no response/);
 let live=true;
 await assert.rejects(launch([html,html],()=>{if(live){live=false;return null;}return "exit 1";}),/exit 1/);
});

test("Workshop source bytes and inventory match the private desktop pins",()=>{
 const file=new URL("../community-services/trusted-runtime-closure.json",import.meta.url);
 const source=fs.readFileSync(file),closure=JSON.parse(source);
 assert.equal(hash(source),closureSha256);
 assert.equal(hash(JSON.stringify(closure.rows.map(({stagedTo,...row})=>row))),closure.sourceClosureInventory);
 const runtime="resources/erafield-connected-admission/trusted-runtime-stage/";
 for(const row of closure.rows.filter(x=>x.source==="service")){
  const b=fs.readFileSync(new URL(row.path,file));
  assert.equal(b.length,row.bytes,row.path);
  assert.equal(hash(b),row.sha256,row.path);
  const pin=workshopPins.find(p=>p.path===runtime+row.path);
  if(pin)assert.deepEqual(pin,{path:runtime+row.path,bytes:b.length,sha256:hash(b)});
 }
});

test("plan review rejects stale Workshop runtime, launch and admission bytes",()=>{
 const launch="electron/erafield-connected-launch.json";
 const old=path=>({path,bytes:16,sha256:hash("old "+path)});
 const base={image:[old("resources/app.asar"),...workshopPins.filter(p=>p.path!==launch).map(p=>old(p.path))],
  admissionSha256:hash("old admission"),archiveInventory:[old(launch)],evidence:{runtimeSha256:sha,geographyRightsSha256:sha}};
 const state={windows:[{id:1},{id:2}]};
 const expected={commit:sha,build:"321",version:"0.1.7",tree:sha};
 const pinned=desktopPlan(base),encode=x=>Buffer.from(JSON.stringify(x,null,2)+"\n");
 addRuntimeDependencies(process.cwd(),(path,bytes)=>pinned.archiveInventory.push({path,bytes:bytes.length,sha256:hash(bytes)}));
 const runtimeSha256=reviewRuntimeDependencies(pinned.archiveInventory,base.archiveInventory);
 const p={...pinned,schema:"erafield-windows-build/2",identity:{schemaVersion:1,gameVersion:expected.version,channel:"beta",stage:"beta",platform:"desktop",
  build:expected.build,sourceState:"clean",sourceCommit:sha,baseCommit:sha},sourceTree:sha,cscSha256:hostedCscHash,
  predecessor:state.windows[0],additionalPredecessors:state.windows.slice(1),
  evidence:{...base.evidence,runtimeSha256,packagingReviewSha256:hash(encode(pinned.archiveInventory)),profileCompatibilitySha256:hash(encode(state.windows))}};
 const accept=candidate=>review(encode(candidate),base,state,expected);
 assert.doesNotThrow(()=>accept(p));
 assert.throws(()=>accept({...p,evidence:{...p.evidence,runtimeSha256:sha}}));
 const stale=p.archiveInventory.map(r=>r.path==="node_modules/proxy-addr/index.js"?old(r.path):r);
 assert.throws(()=>accept({...p,archiveInventory:stale,
  evidence:{...p.evidence,packagingReviewSha256:hash(encode(stale))}}),/Unreviewed desktop dependency/);
 assert.throws(()=>accept({...p,admissionSha256:base.admissionSha256}));
 const staleElectron=p.electronDistribution.map(row=>row.path==="electron.exe"?old(row.path):row);
 assert.throws(()=>accept({...p,electronDistribution:staleElectron}));
 for(const row of p.image.filter(r=>r.path!=="resources/app.asar")){
  assert.throws(()=>accept({...p,image:p.image.map(x=>x===row?old(x.path):x)}),row.path);
 }
 assert.throws(()=>accept({...p,archiveInventory:base.archiveInventory,
  evidence:{...p.evidence,packagingReviewSha256:hash(encode(base.archiveInventory))}}));
});

test("hosted builds retry the interrupted locked install only, with bounded network retries", async () => {
 const {installDependencies}=await import("../scripts/desktop/install-dependencies.mjs");
 const yaml=createRequire(import.meta.url)("js-yaml");
 const {jobs}=yaml.load(fs.readFileSync(new URL("../.github/workflows/erafield-beta-release.yml",import.meta.url),"utf8"));
 for(const job of [jobs.test,jobs.build]){
  assert.equal(job.steps.filter(s=>s.run==="node scripts/desktop/install-dependencies.mjs").length,1);
 }
 const ok={status:0},reset={status:202,stderr:"npm error code ECONNRESET\nnpm error syscall read\n"};
 const calls=[],waits=[],results=[ok,reset,ok];
 await installDependencies(args=>{calls.push(args);return results.shift();},ms=>waits.push(ms));
 const flags=["--no-audit","--no-fund","--ignore-scripts"];
 const service=["ci","--prefix","community-services",...flags];
 assert.deepEqual(calls,[["ci",...flags],service,service]);
 assert.deepEqual(waits,[5000]);
 for(const code of ["EINTEGRITY","EUSAGE","E401","ERESOLVE"]){
  let tries=0;
  await assert.rejects(installDependencies(()=>{tries++;return {status:1,stderr:"npm error code "+code};},assert.fail),/failed for root/);
  assert.equal(tries,1);
 }
 let tries=0;
 await assert.rejects(installDependencies(()=>{tries++;return reset;},()=>{}),/failed for root/);
 assert.equal(tries,3);
});
