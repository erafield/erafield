import assert from "node:assert/strict";
import {generateKeyPairSync,sign,verify} from "node:crypto";
import {readFileSync} from "node:fs";
import {createRequire} from "node:module";
import test from "node:test";
import {checkProduct,encode,game,gate,hash,verifiedInstalls} from "../scripts/desktop/policy.mjs";
import {signMetadata} from "../scripts/desktop/sign.mjs";
import {workshopPlan} from "../scripts/desktop/workshop-pins.mjs";
import worker,{authorize} from "../tools/beta-signing/worker.mjs";

const sha="a".repeat(40),ref="refs/heads/beta",workflow=".github/workflows/erafield-beta-release.yml";
const repo={id:1481630439,full_name:game,private:false,archived:false,fork:false,visibility:"public"};
const env={GITHUB_REPOSITORY:game,GITHUB_REPOSITORY_ID:String(repo.id),GITHUB_REF:ref,GITHUB_SHA:sha,
 GITHUB_WORKFLOW_REF:game+"/"+workflow+"@"+ref,GITHUB_WORKFLOW_SHA:sha,GITHUB_EVENT_NAME:"workflow_dispatch",
 GITHUB_ACTOR:"operator",GITHUB_TRIGGERING_ACTOR:"operator",GITHUB_ACTOR_ID:"537",RUNNER_ENVIRONMENT:"github-hosted",
 ERAFIELD_BETA_VISIBILITY:"public",GITHUB_RUN_ID:"123456789",GITHUB_RUN_ATTEMPT:"2"};
const run={id:Number(env.GITHUB_RUN_ID),run_attempt:2,event:"workflow_dispatch",path:workflow,
 head_branch:"beta",head_sha:sha,repository:repo,head_repository:repo,actor:{id:537},triggering_actor:{id:537},
 status:"in_progress",conclusion:null};
const check=(changes={},changedRun={},head=sha)=>gate({...env,...changes},repo,head,id=>{
 assert.equal(id,env.GITHUB_RUN_ID);
 return {...run,...changedRun};
});

test("only the original dispatcher can retry the current public beta run",()=>{
 check();
 check({GITHUB_RUN_ATTEMPT:"3"},{run_attempt:3,status:"queued"});
 gate({...env,GITHUB_RUN_ATTEMPT:"1"},repo,sha,()=>assert.fail("first attempt needs no retry lookup"));
 assert.throws(()=>check({},{},"b".repeat(40)));
 for(const value of ["","0","02","-1","1.5","2e0","NaN","9007199254740993",2,undefined]){
  assert.throws(()=>check({GITHUB_RUN_ATTEMPT:value}));
 }
 for(const change of [{GITHUB_ACTOR:"other"},{GITHUB_TRIGGERING_ACTOR:"other"},{GITHUB_ACTOR_ID:"555"},
  {GITHUB_RUN_ID:"872"},{GITHUB_REF:"refs/heads/main"},{GITHUB_WORKFLOW_SHA:"b".repeat(40)},
  {RUNNER_ENVIRONMENT:"self-hosted"},{GITHUB_EVENT_NAME:"pull_request"}])assert.throws(()=>check(change));
 for(const change of [{run_attempt:1},{run_attempt:3},{id:300},{actor:{id:999}},{triggering_actor:{id:999}},
  {path:".github/workflows/other.yml"},{head_branch:"main"},{event:"push"},{head_sha:"b".repeat(40)},
  {repository:{id:777}},{head_repository:{id:888}},{status:"completed"},{conclusion:"failure"}]){
  assert.throws(()=>check({},change),JSON.stringify(change));
 }
 assert.throws(()=>gate({...env,ERAFIELD_BETA_VISIBILITY:"private"},{...repo,visibility:"private",private:true},sha,()=>run));
 assert.throws(()=>gate(env,repo,sha,()=>{throw Error("GitHub unavailable");}),/GitHub unavailable/);
});

test("retrying a missing Mac test reuses the same three builds and requires all four reports",()=>{
 const files=new Map(),products=[];
 const previous="0.3.0";
 for(const target of ["win32-x64","linux-x64","darwin-arm64"]){
  const payload=Buffer.from(target),name="setup-"+target;
  const expected={target,version:"0.3.1",commit:sha,build:env.GITHUB_RUN_ID,plan:hash("plan"),archive:hash("archive")};
  const receipt={...expected,installer:{path:name,bytes:payload.length,sha256:hash(payload)}};
  checkProduct(receipt,payload,{...expected,name});
  products.push(receipt);
  if(target!=="darwin-arm64")for(const start of target==="win32-x64"?["fresh",previous]:["fresh"]){
   files.set("verified-"+target+"-"+start,{receipt,start,passed:true});
  }
 }
 const collect=()=>products.flatMap(receipt=>verifiedInstalls(receipt,previous,key=>structuredClone(files.get(key))));
 assert.throws(collect);
 check();
 const mac=products[2],key="verified-darwin-arm64-fresh";
 const result={receipt:mac,start:"fresh",passed:true};
 files.set(key,result);
 assert.equal(collect().length,4);
 for(const change of [{passed:false},{start:previous},{receipt:{...mac,build:"other"}},
   {receipt:{...mac,plan:hash("modified")}},{receipt:{...mac,installer:{...mac.installer,sha256:hash("other")}}}]){
  files.set(key,{...result,...change});
  assert.throws(collect);
 }
});

test("a fresh retry token binds the actor, attempt, run and exact beta document end to end",async t=>{
 const issuer=generateKeyPairSync("rsa",{modulusLength:2048}),key=generateKeyPairSync("ed25519");
 const jwk={...issuer.publicKey.export({format:"jwk"}),alg:"RS256",kid:"fixture",use:"sig"};
 const stamp=Math.floor(Date.now()/1000);
 const claims={iss:"https://token.actions.githubusercontent.com",repository:game,repository_id:String(repo.id),
  repository_visibility:"public",ref,event_name:"workflow_dispatch",runner_environment:"github-hosted",
  sha,workflow_ref:env.GITHUB_WORKFLOW_REF,workflow_sha:sha,actor_id:env.GITHUB_ACTOR_ID,
  run_id:env.GITHUB_RUN_ID,run_attempt:"2",iat:stamp,nbf:stamp-20,exp:stamp+300};
 const part=obj=>Buffer.from(JSON.stringify(obj)).toString("base64url");
 const jwt=changes=>{
  const msg=part({alg:"RS256",kid:"fixture"})+"."+part({...claims,...changes});
  return msg+"."+sign("sha256",Buffer.from(msg),issuer.privateKey).toString("base64url");
 };
 const options={...env,ERAFIELD_SIGNER_URL:"https://sign.example/sign",
  ACTIONS_ID_TOKEN_REQUEST_URL:"https://test.actions.githubusercontent.com/oidc",ACTIONS_ID_TOKEN_REQUEST_TOKEN:"fixture"};
 const bindings={BETA_SIGNING_KEY:key.privateKey.export({format:"der",type:"pkcs8"}).toString("base64")};
 const oldFetch=globalThis.fetch;
 t.after(()=>{globalThis.fetch=oldFetch;});
 globalThis.fetch=async(url,params)=>{
  assert.equal(url,claims.iss+"/.well-known/jwks");
  assert.equal(params.redirect,"manual");
  return Response.json({keys:[jwk]});
 };
 const identity={channel:"beta",platform:"desktop",sourceState:"clean",sourceCommit:sha,build:claims.run_id,gameVersion:"0.3.1"};
 const plan={schema:"erafield-windows-build/2",identity,admissionSha256:workshopPlan({image:[],archiveInventory:[]}).admissionSha256};
 const manifest={schema:"erafield-release-delivery/2",channel:"beta",web:null,sourceCommit:sha,gameVersion:"0.3.1",desktop:{identity}};
 const index={schema:"erafield-desktop/1",channel:"beta",repository:game,commit:sha,version:"0.3.1",
  installers:{"linux-x64":{},"darwin-arm64":{},"win32-x64":{}}};
 const audience=bytes=>"erafield-beta:retry:123456789:2:537:"+hash(bytes);
 for(const doc of [plan,index,manifest]){
  const body=encode(doc),aud=audience(body);
  const request=async(url,params)=>{
   if(url.hostname==="test.actions.githubusercontent.com"){
    assert.equal(url.searchParams.get("audience"),aud);
    return Response.json({value:jwt({aud})});
   }
   assert.equal(url.href,options.ERAFIELD_SIGNER_URL);
   return worker.fetch(new Request(url,{...params,headers:{...params.headers,"Content-Length":String(body.length)}}),bindings);
  };
  const signature=await signMetadata(body,key.publicKey,options,request);
  assert(verify(null,body,key.publicKey,signature));
  for(const bad of [{aud:"erafield-beta:"+hash(body)},{run_attempt:"1"},{run_attempt:"3"},
   {run_id:"123456788"},{actor_id:"538"},{repository_visibility:"private"},{ref:"refs/heads/main"}]){
   await assert.rejects(authorize(jwt({aud,...bad}),body,async()=>[jwk],stamp));
  }
  await assert.rejects(authorize(jwt({aud}),encode({...doc,modified:true}),async()=>[jwk],stamp));
 }
 for(const invalid of [{...plan,admissionSha256:hash("wrong")},{...manifest,desktop:{identity:{...identity,build:"7"}}}]){
  const body=encode(invalid);
  await assert.rejects(authorize(jwt({aud:audience(body)}),body,async()=>[jwk],stamp));
 }
});

test("beta retries preserve manual dispatch, same-run artifacts, verification and the original publish choice",()=>{
 const yaml=createRequire(import.meta.url)("js-yaml");
 const {jobs,on,permissions}=yaml.load(readFileSync(new URL("../"+workflow,import.meta.url),"utf8"));
 assert.deepEqual(Object.keys(on),["workflow_dispatch"]);
 assert.equal(on.workflow_dispatch.inputs.publish.default,false);
 assert.equal(jobs.test.if.match(/github\.run_attempt/g).length,1);
 assert.match(jobs.test.if,/visibility == 'public' && inputs\.route == 'all-platforms'/);
 assert.match(jobs.test.if,/\(github\.run_attempt == 1 \|\| github\.event\.repository\.visibility == 'public'\)/);
 assert.match(jobs["windows-draft"].if,/github\.run_attempt == 1/);
 for(const name of ["test","authorize","build","install","verify","publish"]){
  const job=jobs[name];
  assert.equal((job.permissions??permissions).actions,"read");
  for(const step of job.steps.filter(s=>s.uses?.startsWith("actions/download-artifact@"))){
   assert.equal(step.with["run-id"],undefined);
   assert.equal(step.with.repository,undefined);
  }
 }
 assert.equal(jobs.install.strategy["fail-fast"],false);
 assert.deepEqual(jobs.verify.needs,["test","install"]);
 assert.deepEqual(jobs.publish.needs,["test","verify"]);
 assert.match(jobs.publish.if,/^inputs\.publish && .*needs\.verify\.result == 'success'/);
 assert.equal(jobs.publish.steps.at(-1).env.PUBLISH,"${{ inputs.publish }}");
});
