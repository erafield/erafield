// Run only on a fresh signing runner. No application install, launch or private key.
import assert from "node:assert/strict";
import {createPublicKey,verify} from "node:crypto";
import {execFileSync} from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {authority as betaKey} from "../../electron/erafieldDesktopIndex.mjs";
import {directory,verifySignedReleaseManifest,identity,small,windowsUnsignedWarning} from "../../electron/erafieldReleaseVerification.mjs";
import {readReleaseExpectation} from "../erafield-release-delivery.mjs";
import {validateInventory,validateInstallImageInventory} from "../erafield-payload-stage.mjs";
import {deriveReviewedImageRows,verifyWindowsBuildPlan} from "../erafield-windows-install-plan.mjs";
import {basePlan,hash,encode} from "../desktop/policy.mjs";
import {hostedCscHash} from "../desktop/compiler.mjs";
import {reviewRuntimeDependencies} from "../desktop/runtime-dependencies.mjs";
import {workshopPlan} from "../desktop/workshop-pins.mjs";
import {audience,checkDocument} from "../../tools/stable-signing/worker.mjs";
import {stableEvidence} from "./build-evidence.mjs";

const repo="erafield/erafield", repoId=1481630439, ref="refs/heads/main";
const workflow=".github/workflows/erafield-stable-release.yml";
const max=16*1024*1024;
const root=fileURLToPath(new URL("../../",import.meta.url));
const fingerprint=key=>hash(key.export({format:"der",type:"spki"}));

export function verifyAuthority(pem,pin) {
  assert.match(pem,/^-----BEGIN PUBLIC KEY-----\r?\n[A-Za-z0-9+/=\r\n]+-----END PUBLIC KEY-----\s*$/);
  const key=createPublicKey(pem);
  assert.equal(key.asymmetricKeyType,"ed25519");
  assert.equal(fingerprint(key),pin,"Stable signer fingerprint differs from the protected environment");
  assert.notEqual(fingerprint(createPublicKey(betaKey)),pin,"Stable and beta signing keys must differ");
  return key;
}

export function reviewFoundation(plan,base,prior,tree) {
  assert.equal(hash(base),basePlan,"Unexpected build foundation");
  const foundation=workshopPlan(JSON.parse(base));
  assert.equal(plan.sourceTree,tree);
  assert.equal(plan.cscSha256,hostedCscHash);
  for (const field of ["admissionSha256","nsis","electronDistribution"])
    assert.deepEqual(plan[field],foundation[field],"Changed reviewed foundation: "+field);
  assert.deepEqual(plan.predecessor,prior.predecessor,"Unexpected upgrade predecessor");
  const staticImage=p=>p.image.filter(r=>r.path!=="resources/app.asar");
  assert.deepEqual(staticImage(plan),staticImage(foundation),"Unreviewed native runtime change");
  deriveReviewedImageRows(plan);
  validateInventory(plan.archiveInventory);
  reviewRuntimeDependencies(plan.archiveInventory,foundation.archiveInventory);
  const held=r=>/^(?:fmg\/dist|dist\/audio)\//.test(r.path);
  assert.deepEqual(plan.archiveInventory.filter(held),foundation.archiveInventory.filter(held),
    "Unreviewed bundled runtime change");
  const fixed=r=>r.path.endsWith(".geojson") ||
    ["scripts/map-assets.json","electron/erafield-connected-launch.json","electron/erafield-desktop-geography.json"].includes(r.path);
  const input=new Map(plan.archiveInventory.map(r=>[r.path,r]));
  for (const entry of foundation.archiveInventory.filter(fixed)) {
    assert.deepEqual(input.get(entry.path),entry,"Changed foundation file: "+entry.path);
  }
  assert.deepEqual(plan.evidence,stableEvidence(plan,foundation.evidence.geographyRightsSha256),
    "Build evidence differs from the pinned runtime and candidate");
}

export function reviewManifest(doc,approval,reviewBytes,runId) {
  verifyAuthority(approval.publicKey,approval.expectedKeySha256);
  const plan=verifyWindowsBuildPlan(approval);
  assert.deepEqual(doc.desktop.identity,plan.identity,"Manifest and signed plan identify different builds");
  identity(doc.web.identity,approval.expected,"web");
  for (const field of ["runtimeSha256","geographyRightsSha256"]) {
    assert.equal(doc.evidence[field],plan.evidence[field],"Changed evidence: "+field);
  }
  const review=JSON.parse(reviewBytes);
  assert.equal(review.schema,"erafield-stable-review/1");
  assert.equal(review.status,"approved");
  assert.equal(review.reviewedBy,"GitHub Actions run "+runId);
  assert.equal(review.planSha256,hash(approval.bytes));
  assert.equal(review.receiptSha256,doc.evidence.packagingSha256);
  assert.equal(review.predecessor,plan.predecessor?.identity.gameVersion??null);
  assert.equal(review.archiveSha256,plan.image.find(r=>r.path==="resources/app.asar").sha256);
  assert.equal(review.webAccepted,true);
  assert.equal(review.webSha256,hash(encode(doc.web)));
  assert.equal(doc.evidence.webAcceptanceSha256,hash(reviewBytes));
  assert.equal(review.windowsPublisher,doc.evidence.windowsPublisher);
  if (review.windowsPublisher==="unsigned") {
    assert.equal(review.unsignedWarning,windowsUnsignedWarning(doc.gameVersion));
    assert(!Object.hasOwn(doc.evidence,"installerSignatureSha256"));
    assert.equal(review.signerCertificateSha256,null);
    assert.equal(doc.evidence.installerReviewSha256,hash(reviewBytes));
  } else {
    assert.match(review.signerCertificateSha256,/^[a-f0-9]{64}$/);
    assert.equal(doc.evidence.installerSignatureSha256,hash(reviewBytes));
  }
  function accepted(checks,asset) {
    assert.equal(checks.installerSha256,asset.sha256);
    assert.equal(checks.upgrade,!!plan.predecessor);
    for (const item of ["freshInstall","geographyProvisioned","campaignReopened","betaProfilePreserved"])
      assert.equal(checks[item],true,"Missing native check: "+item);
  }
  accepted(review,doc.desktop.installer);
  for (const target of ["darwin-arm64","linux-x64"]) {
    const item=doc.desktop.platforms[target];
    accepted(review.platforms[target],item.installer);
    assert.equal(review.platforms[target].receiptSha256,item.receiptSha256);
  }
  // The builder stamps the application icon. NSIS adds the uninstaller.
  validateInstallImageInventory(review.installed);
  const unchanged=r=>r.path!=="erafield.exe" && r.path!=="uninstall.exe";
  assert.deepEqual(review.installed.filter(unchanged),plan.image.filter(unchanged));
  for(const name of ["erafield.exe","uninstall.exe"])
    assert.ok(review.installed.some(r=>r.path===name && r.bytes>0));
}

async function checkedFetch(request,url,params) {
  const reply=await request(url,{redirect:"error",signal:AbortSignal.timeout(30000),...params});
  if (!reply.ok) throw Error("Stable signing request declined (HTTP "+reply.status+")");
  return reply;
}

// Confirm current main even when a queued dispatch arrived after another merge.
export async function assertCurrentDispatch(env,request=fetch) {
  assert.equal(env.GITHUB_REPOSITORY,repo);
  assert.equal(env.GITHUB_REPOSITORY_ID,String(repoId));
  assert.equal(env.GITHUB_REF,ref);
  assert.equal(env.GITHUB_EVENT_NAME,"workflow_dispatch");
  assert.equal(env.GITHUB_WORKFLOW_REF,repo+"/"+workflow+"@"+ref);
  assert.equal(env.GITHUB_WORKFLOW_SHA,env.GITHUB_SHA);
  assert.match(env.GITHUB_SHA,/^[a-f0-9]{40}$/);
  assert.equal(env.RUNNER_ENVIRONMENT,"github-hosted");
  assert.equal(env.GITHUB_RUN_ATTEMPT,"1");
  assert.match(env.GITHUB_RUN_ID,/^[1-9]\d{0,19}$/);
  assert.match(env.GITHUB_ACTOR_ID,/^[1-9]\d{0,19}$/);
  assert.ok(env.GITHUB_ACTOR && env.GITHUB_ACTOR===env.GITHUB_TRIGGERING_ACTOR);
  assert.ok(env.GH_TOKEN,"Missing read-only repository access");
  const get=async suffix=>(await checkedFetch(request,"https://api.github.com/repos/"+repo+suffix,
    {headers:{Authorization:"Bearer "+env.GH_TOKEN,Accept:"application/vnd.github+json"}})).json();
  const [head,run]=await Promise.all([get("/branches/main"),get("/actions/runs/"+env.GITHUB_RUN_ID)]);
  assert.equal(head.commit.sha,env.GITHUB_SHA,"A newer revision has reached main");
  assert.equal(run.repository.id,repoId);
  assert.equal(run.head_repository.id,repoId);
  assert.equal(String(run.id),env.GITHUB_RUN_ID);
  assert.equal(run.event,"workflow_dispatch");
  assert.equal(run.head_branch,"main");
  assert.equal(run.head_sha,env.GITHUB_SHA);
  assert.equal(run.run_attempt,1);
  assert.equal(run.status,"in_progress");
  assert.equal(run.path,workflow);
  assert.equal(String(run.actor.id),env.GITHUB_ACTOR_ID);
  assert.equal(String(run.triggering_actor.id),env.GITHUB_ACTOR_ID);
}

export async function signDocument(kind,bytes,env=process.env,request=fetch) {
  const key=verifyAuthority(env.ERAFIELD_RELEASE_PUBLIC_KEY,env.ERAFIELD_RELEASE_KEY_SHA256);
  const scope=checkDocument(JSON.parse(bytes),env.GITHUB_SHA);
  assert.equal(scope.kind,kind);
  assert.equal(scope.build,env.ERAFIELD_STABLE_BUILD);
  const signer=new URL(env.ERAFIELD_STABLE_SIGNER_URL), endpoint=new URL(env.ACTIONS_ID_TOKEN_REQUEST_URL);
  assert.ok(signer.protocol==="https:" && signer.pathname==="/sign" &&
    !signer.username && !signer.password && !signer.search && !signer.hash);
  assert.ok(endpoint.protocol==="https:" && endpoint.hostname.endsWith(".actions.githubusercontent.com") &&
    !endpoint.username && !endpoint.password && !endpoint.port && env.ACTIONS_ID_TOKEN_REQUEST_TOKEN);
  const aud=audience({run:env.GITHUB_RUN_ID,actor:env.GITHUB_ACTOR_ID,...scope,digest:hash(bytes)});
  endpoint.searchParams.set("audience",aud);
  await assertCurrentDispatch(env,request);
  const jwt=await checkedFetch(request,endpoint,{headers:{Authorization:"Bearer "+env.ACTIONS_ID_TOKEN_REQUEST_TOKEN}});
  const {value}=await jwt.json();
  assert.ok(typeof value==="string" && /^[\w.-]{32,16384}$/.test(value),"Invalid GitHub OIDC response");
  const result=await checkedFetch(request,signer,{method:"POST",
    headers:{Authorization:"Bearer "+value,"Content-Type":"application/json"},body:bytes});
  const signature=Buffer.from(await result.arrayBuffer());
  assert.ok(signature.length===64 && verify(null,bytes,key,signature),"Invalid stable signature");
  return signature;
}

async function main() {
  const env=process.env,kind=process.argv[2];
  assert.ok(process.argv.length===3 && ["plan","manifest"].includes(kind),"Expected plan or manifest");
  const temp=fs.realpathSync.native(env.RUNNER_TEMP);
  const read=(name,limit=max)=>small(path.join(temp,name),limit);
  const plan=kind==="plan";
  const expected=readReleaseExpectation({root,channel:"stable",reviewedCommit:env.GITHUB_SHA});
  const tree=execFileSync("git",["-C",root,"rev-parse","HEAD^{tree}"],{encoding:"utf8"}).trim();
  const bytes=read(plan?"proposal/plan.json":"metadata/release-manifest.json",plan?max:max/2);
  const doc=JSON.parse(bytes);
  identity(plan?doc.identity:doc.desktop.identity,expected,"desktop");
  if (plan) reviewFoundation(doc,read("base/plan.json"),JSON.parse(read("prior/state.json")),tree);
  else reviewManifest(doc,{expected,expectedTree:tree,bytes:read("proposal/plan.json"),
    signature:read("approved/plan.sig",64),publicKey:read("approved/public.pem",16384).toString("utf8"),
    expectedKeySha256:env.ERAFIELD_RELEASE_KEY_SHA256},read("metadata/stable-review.json",1024**2),env.GITHUB_RUN_ID);
  const signature=await signDocument(kind,bytes);
  const verification={expected,signature,publicKey:env.ERAFIELD_RELEASE_PUBLIC_KEY,expectedKeySha256:env.ERAFIELD_RELEASE_KEY_SHA256};
  const output=path.join(temp,plan?"approved":"metadata");
  const write=(name,data)=>fs.writeFileSync(path.join(output,name),data,{flag:"wx",mode:0o600});
  if (plan) {
    verifyWindowsBuildPlan({...verification,expectedTree:tree,bytes});
    fs.mkdirSync(output,{recursive:true});
    directory(output);
    write("public.pem",verification.publicKey);
    write("plan.sig",signature);
  } else {
    verifySignedReleaseManifest({...verification,manifestBytes:bytes});
    directory(output);
    write("release-manifest.sig",signature);
  }
  console.log("Verified stable",kind,"signature for",expected.sourceCommit,"build",env.ERAFIELD_STABLE_BUILD);
}

if (process.argv[1] && path.resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  main().catch(()=>{console.error("Stable signing failed. Check source, pinned inputs, dispatch, operator and Worker policy.");process.exitCode=1;});
}
