import test from "node:test";
import {readFileSync} from "node:fs";
import assert from "node:assert/strict";
import {createHash,createPublicKey,generateKeyPairSync,sign,verify} from "node:crypto";
import {audience,authorize,checkDocument,handle} from "../tools/stable-signing/worker.mjs";
import {hostedCscHash} from "../scripts/desktop/compiler.mjs";
import {workshopPins} from "../scripts/desktop/workshop-pins.mjs";
import {reviewManifest,reviewFoundation,signDocument,verifyAuthority} from "../scripts/stable/sign.mjs";
import {authority as betaKey} from "../electron/erafieldDesktopIndex.mjs";
import {windows100Warning,windowsUnsignedWarning} from "../electron/erafieldReleaseVerification.mjs";

const provider=generateKeyPairSync("rsa",{modulusLength:2048});
const stable=generateKeyPairSync("ed25519");
const keys=async()=>[{...provider.publicKey.export({format:"jwk"}),kid:"fixture",alg:"RS256",use:"sig"}];
const metadata=x=>Buffer.from(JSON.stringify(x));
const digest=x=>createHash("sha256").update(x).digest("hex");
const commit="a".repeat(40),build="1798400000000",run="13545",actor="29899";
const stamp=Math.floor(Date.now()/1000);
// A beta-only runtime update does not approve an equivalent change on stable.
// Stable checkouts must keep using the real release plan for all positive cases.
const beta=JSON.parse(readFileSync(new URL("../package.json",import.meta.url),"utf8")).erafieldChannel==="beta";
const currentAdmission=workshopPins.find(r=>r.path.endsWith("/admission.json"));
const admission=beta ? {
  path:"resources/erafield-connected-admission/admission.json",bytes:1550,
  sha256:"80bac51292225a02d144fdeea165bba711d5ee3dddae435f85563e91ca04b6a5"
} : currentAdmission;
const row=(path,sha256="2".repeat(64))=>({path,bytes:1024,sha256});
const desktop={schemaVersion:1,gameVersion:"1.0.0",channel:"stable",stage:"stable",platform:"desktop",
  build,sourceState:"clean",sourceCommit:commit,baseCommit:commit};
const plan={schema:"erafield-windows-build/1",identity:desktop,predecessor:null,sourceTree:"b".repeat(40),
  admissionSha256:admission.sha256,cscSha256:hostedCscHash,image:[admission,row("resources/app.asar")],
  archiveInventory:[row("package.json")],evidence:{packagingReviewSha256:"2".repeat(64)}};
const setup=ext=>row("erafield-stable-1.0.0-setup."+ext);
const platform=ext=>({installer:setup(ext),receiptSha256:"9".repeat(64)});
const manifest={schema:"erafield-release-delivery/3",channel:"stable",sourceCommit:commit,gameVersion:"1.0.0",
  desktop:{identity:desktop,installer:setup("exe"),platforms:{"darwin-arm64":platform("command"),"linux-x64":platform("run")}},
  web:{identity:{...desktop,platform:"web"},files:[row("index.html"),row("play/assets/erafield-build.json"),row("play/index.html")]},
  evidence:{runtimeSha256:"2".repeat(64),packagingSha256:"5".repeat(64),geographyRightsSha256:"6".repeat(64),
    windowsPublisher:"unsigned",installerReviewSha256:"7".repeat(64),webAcceptanceSha256:"7".repeat(64)}};
const repo="erafield/erafield",workflow=repo+"/.github/workflows/erafield-stable-release.yml@refs/heads/main";
const claims={iss:"https://token.actions.githubusercontent.com",repository:repo,repository_id:"1481630439",
  repository_visibility:"private",ref:"refs/heads/main",ref_type:"branch",event_name:"workflow_dispatch",
  runner_environment:"github-hosted",environment:"erafield-stable-release",workflow_ref:workflow,workflow_sha:commit,
  sha:commit,actor_id:actor,run_id:run,run_attempt:"1",iat:stamp,nbf:stamp-20,exp:stamp+300};
function assertion(bytes,overrides={},privateKey=provider.privateKey) {
  const kind=JSON.parse(bytes).identity ? "plan" : "manifest";
  const aud=audience({kind,build,actor,run,digest:digest(bytes)});
  const head=[{alg:"RS256",kid:"fixture"},{...claims,aud,...overrides}]
    .map(x=>metadata(x).toString("base64url")).join(".");
  return head+"."+sign("RSA-SHA256",Buffer.from(head),privateKey).toString("base64url");
}

function patchRelease(value){
  return JSON.parse(JSON.stringify(value).replaceAll("1.0.0","1.0.1"));
}
const previous={identity:{...desktop,sourceCommit:"e".repeat(40),baseCommit:"e".repeat(40),build:"1798399999999"},
  rows:[row("erafield.exe"),row("resources/app.asar"),row("uninstall.exe")]};
const upgradePlan={...patchRelease(plan),predecessor:previous};
const upgradeManifest=patchRelease(manifest);

test("isolated Worker signs only the requested stable bytes for an authorized main dispatch before and after launch",async()=>{
  for (const doc of [plan,manifest,upgradePlan,upgradeManifest]) for (const repository_visibility of ["private","public"]) {
    const bytes=metadata(doc);
    const req=new Request("https://signer.invalid/sign",{method:"POST",body:bytes,headers:{
      Authorization:"Bearer "+assertion(bytes,{repository_visibility}),
      "Content-Type":"application/json","Content-Length":String(bytes.length)
    }});
    const result=await handle(req,{STABLE_ACTOR_IDS:"99,"+actor,
      STABLE_SIGNING_KEY:stable.privateKey.export({format:"der",type:"pkcs8"}).toString("base64")},keys);
    assert.equal(result.status,200);
    assert.equal(result.headers.get("cache-control"),"no-store");
    const sig=Buffer.from(await result.arrayBuffer());
    assert.equal(sig.length,64);
    assert.ok(verify(null,bytes,stable.publicKey,sig));
  }
});

test("stable signing denies other repositories, workflows, ref types, runners, actors, retries, stale or substituted assertions",async()=>{
  const b=metadata(plan);
  for(const [field,value] of Object.entries({
      repository:"erafield/erafield-internal",repository_id:"12",repository_visibility:"internal",
      ref:"refs/heads/beta",ref_type:"tag",event_name:"pull_request_target",
      runner_environment:"self-hosted",environment:"another-environment",workflow_ref:workflow.replace("stable","beta"),
      workflow_sha:"e".repeat(40),job_workflow_ref:"unreviewed",job_workflow_sha:"5".repeat(40),
      iss:"https://example.invalid",run_attempt:"2",actor_id:"7000",run_id:"9",nbf:stamp+10,
      iat:stamp-700,exp:stamp,aud:"erafield-beta:"+digest(b)
  })) await assert.rejects(authorize(assertion(b,{[field]:value}),b,"7000,"+actor,keys,stamp),undefined,field);
  const token=assertion(b);
  await assert.rejects(authorize(token,b,"7000",keys,stamp));
  await assert.rejects(authorize(token,b,undefined,keys,stamp));
  await assert.rejects(authorize(token,b,actor,async()=>[],stamp));
  const other=generateKeyPairSync("rsa",{modulusLength:2048});
  await assert.rejects(authorize(assertion(b,{},other.privateKey),b,actor,keys,stamp));
  for (const swapped of [Buffer.concat([b,Buffer.of(10)]),metadata(manifest),metadata({...plan,identity:{...desktop,build:"1798400000001"}})])
    await assert.rejects(authorize(token,swapped,actor,keys,stamp));
});

test("the stable authority rejects both retired admissions even if the image repeats them",()=>{
  for(const retired of [
    {...admission,bytes:1564,sha256:"461c7ec5573a705c1fb452825dac7bbe5070968e72d0af7d471b9e6465ff5332"},
    {...admission,bytes:1550,sha256:"35950e378229dbed4f3fa44c26c921c50cc2b6e5acf117b084f1c141075e5bf0"}
  ]){
    const stale={...plan,admissionSha256:retired.sha256,image:[retired,row("resources/app.asar")]};
    assert.throws(()=>checkDocument(stale,commit),e=>e.message==="foundation");
  }
});

test("the stable authority rejects beta schemas, changed pins and partial desktop or web evidence",()=>{
  if (currentAdmission.sha256!==admission.sha256) {
    const substituted={...plan,admissionSha256:currentAdmission.sha256,image:[currentAdmission,row("resources/app.asar")]};
    assert.throws(()=>checkDocument(substituted,commit),e=>e.message==="foundation");
  }
  for (const doc of [
    {...plan,schema:"erafield-windows-build/2"},{...plan,cscSha256:"a".repeat(64)},
    {...plan,admissionSha256:"3".repeat(64)}, {...plan,image:[row("resources/app.asar")]},
    {...plan,identity:{...desktop,sourceCommit:"4".repeat(40)}},{...plan,identity:{...desktop,channel:"beta"}},
    {...manifest,schema:"erafield-release-delivery/2"},{...manifest,web:null},
    {...upgradePlan,predecessor:null},
    {...upgradeManifest,evidence:{...upgradeManifest.evidence,installerSignatureSha256:pin}},
    {...upgradeManifest,evidence:{...upgradeManifest.evidence,installerReviewSha256:digest("bad")}},
    {...manifest,web:{...manifest.web,identity:{...desktop,platform:"web",build:"1798400000001"}}},
    {...manifest,desktop:{...manifest.desktop,platforms:{}}},
    {...manifest,evidence:{...manifest.evidence,webAcceptanceSha256:"9".repeat(64)}},
    {...manifest,web:{...manifest.web,files:[row("index.html")]}}
  ]) assert.throws(()=>checkDocument(doc,commit));
});

const pem=stable.publicKey.export({format:"pem",type:"spki"});
const pin=digest(stable.publicKey.export({format:"der",type:"spki"}));
const env={GITHUB_REPOSITORY:repo,GITHUB_REPOSITORY_ID:claims.repository_id,GITHUB_REF:claims.ref,
  GITHUB_EVENT_NAME:claims.event_name,GITHUB_WORKFLOW_REF:workflow,GITHUB_WORKFLOW_SHA:commit,GITHUB_SHA:commit,
  RUNNER_ENVIRONMENT:claims.runner_environment,GITHUB_RUN_ATTEMPT:"1",GITHUB_RUN_ID:run,GITHUB_ACTOR_ID:actor,
  GITHUB_ACTOR:"fixture",GITHUB_TRIGGERING_ACTOR:"fixture",GH_TOKEN:"fixture-read",
  ERAFIELD_RELEASE_PUBLIC_KEY:pem,ERAFIELD_RELEASE_KEY_SHA256:pin,ERAFIELD_STABLE_BUILD:build,
  ERAFIELD_STABLE_SIGNER_URL:"https://stable.invalid/sign",
  ACTIONS_ID_TOKEN_REQUEST_URL:"https://fixture.actions.githubusercontent.com/token?api-version=2.0",
  ACTIONS_ID_TOKEN_REQUEST_TOKEN:"fixture-oidc"};
const api="https://api.github.com/repos/"+repo;
const runInfo={repository:{id:Number(claims.repository_id)},head_repository:{id:Number(claims.repository_id)},
  id:Number(run),event:claims.event_name,head_branch:"main",head_sha:commit,run_attempt:1,status:"in_progress",
  path:".github/workflows/erafield-stable-release.yml",actor:{id:Number(actor)},triggering_actor:{id:Number(actor)}};

test("the signing client requests scoped GitHub assertions and verifies both Worker responses",async()=>{
  for (const [kind,doc] of [["plan",plan],["manifest",manifest]]) {
    const bytes=metadata(doc);
    let jwt;
    const request=async(url,params)=>{
      assert.equal(params.redirect,"error");
      const {Authorization}=params.headers;
      if (String(url).startsWith(api+"/")) {
        assert.equal(Authorization,"Bearer "+env.GH_TOKEN);
        if (url===api+"/branches/main") return Response.json({commit:{sha:commit}});
        assert.equal(url,api+"/actions/runs/"+run);
        return Response.json(runInfo);
      }
      if (String(url).startsWith(env.ACTIONS_ID_TOKEN_REQUEST_URL+"&")) {
        assert.equal(Authorization,"Bearer "+env.ACTIONS_ID_TOKEN_REQUEST_TOKEN);
        jwt=assertion(bytes,{aud:url.searchParams.get("audience")});
        return Response.json({value:jwt});
      }
      assert.equal(String(url),env.ERAFIELD_STABLE_SIGNER_URL);
      assert.equal(Authorization,"Bearer "+jwt);
      const req=new Request(url,{...params,headers:{...params.headers,"Content-Length":String(bytes.length)}});
      return handle(req,{STABLE_ACTOR_IDS:actor,
        STABLE_SIGNING_KEY:stable.privateKey.export({format:"der",type:"pkcs8"}).toString("base64")},keys);
    };
    const signature=await signDocument(kind,bytes,env,request);
    assert.ok(verify(null,bytes,stable.publicKey,signature));
  }
});

test("the signing client stops on changes to authority, runner, main, run, attempt or signer response",async()=>{
  const bytes=metadata(plan);
  const betaPin=digest(createPublicKey(betaKey).export({format:"der",type:"spki"}));
  assert.throws(()=>verifyAuthority(betaKey,betaPin));
  assert.throws(()=>reviewFoundation(plan,bytes,{predecessor:null},plan.sourceTree));
  for (const [field,value] of Object.entries({
    ERAFIELD_RELEASE_KEY_SHA256:betaPin,ERAFIELD_STABLE_BUILD:"1798400000001",GITHUB_WORKFLOW_SHA:"6".repeat(40),
    ACTIONS_ID_TOKEN_REQUEST_URL:"https://fixture.invalid/token",ERAFIELD_STABLE_SIGNER_URL:"http://stable.invalid/sign",
    GITHUB_RUN_ATTEMPT:"2",RUNNER_ENVIRONMENT:"self-hosted",GITHUB_TRIGGERING_ACTOR:"unknown"})) {
    let contacted=false;
    await assert.rejects(signDocument("plan",bytes,{...env,[field]:value},()=>{contacted=true;}));
    assert.equal(contacted,false,field);
  }
  for (const [main,info] of [["c".repeat(40),runInfo],[commit,{...runInfo,actor:{id:1234}}],
    [commit,{...runInfo,run_attempt:2}],[commit,{...runInfo,status:"completed"}]]) {
    let requested=false;
    await assert.rejects(signDocument("plan",bytes,env,async url=>{
      if (url===api+"/branches/main") return Response.json({commit:{sha:main}});
      if (url===api+"/actions/runs/"+run) return Response.json(info);
      requested=true;
    }));
    assert.equal(requested,false);
  }
  await assert.rejects(signDocument("plan",bytes,env,async url=>{
    if(url===api+"/branches/main") return Response.json({commit:{sha:commit}});
    if(url===api+"/actions/runs/"+run) return Response.json(runInfo);
    if(String(url)===env.ERAFIELD_STABLE_SIGNER_URL) return new Response(Buffer.alloc(64));
    return Response.json({value:assertion(bytes)});
  }),/Invalid stable signature/);
});

test("manifest approval needs a verified plan from the same commit, source tree, build and authority",()=>{
  const rows=(...names)=>names.sort().map(n=>row(n));
  const common=["LICENSE","LICENSES.chromium.html","version"];
  const bytes=metadata({...plan,nsis:[row("Bin/makensis.exe")],
    electronDistribution:rows(...common,"electron.exe","resources/default_app.asar"),
    image:[...rows(...common,"erafield.exe","resources/app.asar",
      "resources/erafield-connected-admission/trusted-stage-receipt.json",
      "resources/erafield-connected-admission/verify-profile-acl.exe"),admission].sort((a,b)=>a.path<b.path?-1:1),
    archiveInventory:rows("package.json","electron/erafield-connected-launch.json","electron/erafield-desktop-geography.json",
      "electron/erafieldDesktopGate.cjs","dist/index.html","dist/assets/erafield-build.json","scripts/map-assets.json"),
    evidence:{...plan.evidence,runtimeSha256:manifest.evidence.runtimeSha256,
      geographyRightsSha256:manifest.evidence.geographyRightsSha256,toolchainReviewSha256:digest("tools"),
      profileCompatibilitySha256:digest("profile"),freshGeographyProvisioningSha256:digest("geo")}});
  const approval={expected:{gameVersion:desktop.gameVersion,sourceCommit:commit,channel:"stable"},
    expectedTree:plan.sourceTree,bytes,signature:sign(null,bytes,stable.privateKey),publicKey:pem,expectedKeySha256:pin};
  const checks=installer=>({installerSha256:installer.sha256,freshInstall:true,geographyProvisioned:true,
    campaignReopened:true,betaProfilePreserved:true,upgrade:false});
  const image=JSON.parse(bytes).image;
  const review={schema:"erafield-stable-review/1",status:"approved",reviewedBy:"GitHub Actions run "+run,
    receiptSha256:manifest.evidence.packagingSha256,webAccepted:true,webSha256:digest(JSON.stringify(manifest.web)+"\n"),
    signerCertificateSha256:null,planSha256:digest(bytes),predecessor:null,platforms:{},
    archiveSha256:image.find(r=>r.path==="resources/app.asar").sha256,windowsPublisher:"unsigned",
    unsignedWarning:windows100Warning,...checks(manifest.desktop.installer),
    installed:[...image,row("uninstall.exe")].sort((a,b)=>a.path<b.path?-1:1)};
  for (const [target,item] of Object.entries(manifest.desktop.platforms))
    review.platforms[target]={...checks(item.installer),receiptSha256:item.receiptSha256};
  const reviewed=value=>({...manifest,evidence:{...manifest.evidence,
    webAcceptanceSha256:digest(metadata(value)),installerReviewSha256:digest(metadata(value))}});
  const valid=reviewed(review);
  const upgradedBytes=metadata({...patchRelease(JSON.parse(bytes)),predecessor:previous});
  const upgradedApproval={...approval,bytes:upgradedBytes,signature:sign(null,upgradedBytes,stable.privateKey),
    expected:{...approval.expected,gameVersion:"1.0.1"}};
  const next={...structuredClone(review),planSha256:digest(upgradedBytes),upgrade:true,predecessor:"1.0.0",
    unsignedWarning:windowsUnsignedWarning("1.0.1"),webSha256:digest(JSON.stringify(upgradeManifest.web)+"\n")};
  for(const item of Object.values(next.platforms))item.upgrade=true;
  function approveNext(value){
    const doc={...upgradeManifest,evidence:reviewed(value).evidence};
    checkDocument(doc,commit);
    reviewManifest(doc,upgradedApproval,metadata(value),run);
  }
  approveNext(next);
  for(const patch of [{upgrade:false},{predecessor:null},{signerCertificateSha256:pin},
    {unsignedWarning:windows100Warning},{windowsPublisher:undefined},{planSha256:pin}])
    assert.throws(()=>approveNext({...next,...patch}));
  const check=(doc=valid,approved=approval)=>reviewManifest(doc,approved,metadata(review),run);
  check();
  for (const changes of [{signature:Buffer.alloc(64)},{expectedTree:commit},{expectedKeySha256:digest("bad")},
    {expected:{...approval.expected,sourceCommit:"4".repeat(40)}}])
    assert.throws(()=>check(valid,{...approval,...changes}));
  assert.throws(()=>check({...valid,desktop:{identity:{...desktop,build:"1798400000001"}}}));
  assert.throws(()=>check({...valid,evidence:{...valid.evidence,runtimeSha256:digest("bad")}}));
  assert.throws(()=>check(manifest));
  for(const changes of [{reviewedBy:"GitHub Actions run 7"},{archiveSha256:digest("swapped")},
    {planSha256:pin},{webSha256:pin},{receiptSha256:pin},{webAccepted:false},{betaProfilePreserved:false},
    {installed:image},{platforms:{...review.platforms,"linux-x64":{...review.platforms["linux-x64"],receiptSha256:pin}}}]) {
    const changed={...review,...changes};
    assert.throws(()=>reviewManifest(reviewed(changed),approval,metadata(changed),run));
  }
});
