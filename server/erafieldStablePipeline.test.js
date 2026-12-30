import {fixtureVersion,stableTestRoot} from "../scripts/stable/release-test-root.mjs";
import assert from "node:assert/strict";
import {test} from "node:test";
import fs from "node:fs";
import yaml from "js-yaml";
import os from "node:os";
import path from "node:path";
import {dispatch,latest,checkLanding,priorState,assembleWebMaps,requireUnsignedWindows} from "../scripts/stable/inputs.mjs";
import {checkSmoke,checkLegacyDraft,stableInstallNotes} from "../scripts/stable/delivery.mjs";
import {requireStableAccess,verifySiteSource} from "../scripts/stable/site-access.mjs";
import {verifyHead} from "../scripts/erafield-stable-release.mjs";
import {hash,encode} from "../scripts/desktop/policy.mjs";
import {readGameVersion} from "../scripts/erafield-version.mjs";

const sourceCommit="a".repeat(40),repo="erafield/erafield";
const expected={sourceCommit,channel:"stable",gameVersion:"1.0.0"};
const config=yaml.load(fs.readFileSync(new URL("../.github/workflows/erafield-stable-release.yml",import.meta.url),"utf8"));
const {jobs}=config;
const steps=name=>jobs[name].steps;
const has=(name,script)=>steps(name).some(s=>s.run?.includes(script));

test("an original-repository dispatch accepts both visibilities without accepting forks, renamed mirrors or a changed main",()=>{
  for(const visibility of ["private","public"]){
    const env={GITHUB_SHA:sourceCommit,GITHUB_REPOSITORY:repo,GITHUB_REPOSITORY_ID:"1481630439",GITHUB_REF:"refs/heads/main",
      GITHUB_WORKFLOW_REF:repo+"/.github/workflows/erafield-stable-release.yml@refs/heads/main",RUNNER_ENVIRONMENT:"github-hosted",
      GITHUB_EVENT_NAME:"workflow_dispatch",GITHUB_RUN_ATTEMPT:"1",ERAFIELD_REPOSITORY_VISIBILITY:visibility};
    const isPrivate=dispatch(env,expected);
    assert.equal(isPrivate,visibility==="private");
    const state={id:1481630439,private:isPrivate,archived:false,main:sourceCommit,tag:null,releases:[]};
    verifyHead(state,expected,isPrivate);
    for(const override of [{id:1},{private:!isPrivate},{main:"b".repeat(40)},{tag:sourceCommit},{archived:true},
      {releases:[{tag_name:"v1.0.0",draft:false,prerelease:false}]}])
      assert.throws(()=>verifyHead({...state,...override},expected,isPrivate));
    for(const key in env)assert.throws(()=>dispatch({...env,[key]:"other"},expected));
  }
});

test("stable release runs the complete build and test path on every dispatch and isolates writers",()=>{
  assert.deepEqual(Object.keys(config.on),["workflow_dispatch"]);
  assert.deepEqual(config.permissions,{contents:"read"});
  assert.deepEqual(Object.keys(jobs).filter(k=>jobs[k].permissions?.contents==="write"),["release"]);
  for(const job of ["approve","sign"]){
    assert.deepEqual(jobs[job].permissions,{contents:"read",actions:"read","id-token":"write"});
    assert.equal(jobs[job].environment,"erafield-stable-release");
    assert.ok(has(job,"sign.mjs "+(job==="approve"?"plan":"manifest")));
    assert.doesNotMatch(JSON.stringify(steps(job)),/npm |smoke\.mjs|install-dependencies|delivery\.mjs|browser\.mjs/);
  }
  for(const job of ["web","propose","build","smoke","assemble","pack"]){
    assert(!jobs[job].permissions&&!jobs[job].environment&&!jobs[job].if);
    assert.doesNotMatch(JSON.stringify(steps(job)),/secrets\.|id-token|CLOUDFLARE/);
  }
  assert.ok(has("web","inputs.mjs web")&&has("web","stable/browser.mjs"));
  assert.deepEqual(jobs.build.strategy,jobs.smoke.strategy);
  assert.deepEqual(jobs.smoke.strategy.matrix.include.map(i=>i.target).sort(),["darwin-arm64","linux-x64","win32-x64"]);
  assert(has("smoke","inputs.mjs smoke")&&has("smoke","stable/smoke.mjs"));
  assert(jobs.smoke.needs.includes("windows")&&jobs.assemble.needs.includes("smoke")&&jobs.sign.needs.includes("assemble"));
  assert(jobs.pack.needs.includes("sign")&&jobs.release.needs.includes("pack"));
  assert.match(jobs.release.if,/^inputs\.publish &&/);
  assert.equal(jobs.website.needs,"release");
  assert.match(jobs.website.with.manifest_sha256,/needs\.release\.outputs\.manifest_sha256/);
  assert.equal(config.env.ERAFIELD_WINDOWS_PUBLISHER,"unsigned");
  assert.deepEqual(jobs.windows.permissions,{contents:"read"});
  assert.doesNotMatch(JSON.stringify(jobs.windows),/azure\/|id-token|AZURE_|1\.0\.0|secrets\./i);
  const inspect=steps("windows").find(s=>s.run?.includes("Get-AuthenticodeSignature"));
  assert(!inspect.if);
  assert.match(inspect.run,/Get-FileHash/);
  assert.match(inspect.run,/NotSigned/);
  assert.deepEqual(Object.keys(jobs).filter(j=>jobs[j].permissions?.["id-token"]==="write"),["approve","sign"]);
});

test("a stable publication cannot silently pair public installers with protected play",()=>{
  for(const [visibility,access] of [["private","protected"],["public","public"]]){
    assert.equal(requireStableAccess(visibility,access),access);
    for(const bad of ["public","protected",undefined,""].filter(x=>x!==access))
      assert.throws(()=>requireStableAccess(visibility,bad));
  }
  assert.throws(()=>requireStableAccess(undefined,"public"));
  const policy=steps("site_preflight").find(s=>s.id==="policy");
  assert.equal(policy.if,"inputs.publish");
  assert.match(policy.run,/node scripts\/stable\/site-access\.mjs preflight/);
  assert.match(policy.run,/node scripts\/erafield-play-probe\.mjs --policy/);
  assert.match(policy.run,/play_access=\$ERAFIELD_PLAY_ACCESS/);
  assert.match(jobs.site_preflight.outputs.play_access,/steps\.policy\.outputs\.play_access/);
  assert.match(steps("release").find(s=>s.id==="review").env.SITE_PLAY_ACCESS,/needs\.site_preflight\.outputs\.play_access/);
  const website=yaml.load(fs.readFileSync(new URL("../.github/workflows/erafield-deploy-website.yml",import.meta.url),"utf8"));
  const deploy=website.jobs.deploy.steps;
  const i=deploy.findIndex(s=>s.run==="node scripts/stable/site-access.mjs deploy");
  assert(i>0&&deploy[i+1].run.includes("wrangler pages deploy"));
  assert.deepEqual(Object.keys(deploy[i].env),["GH_TOKEN"]);
  assert.match(deploy[i].env.GH_TOKEN,/github\.token/);
});

test("website rechecks current main and the audience without publishing from beta or a stale run",async()=>{
  for(const visibility of ["private","public"]){
    const env={GITHUB_SHA:sourceCommit,REVIEWED_COMMIT:sourceCommit,RELEASE_COMMIT:sourceCommit,
      GITHUB_REPOSITORY:repo,GITHUB_REPOSITORY_ID:"1481630439",GITHUB_REF:"refs/heads/main",
      GITHUB_EVENT_NAME:"workflow_dispatch",MODE:"stable-release",ERAFIELD_REPOSITORY_VISIBILITY:visibility,
      ERAFIELD_PLAY_ACCESS:visibility==="private"?"protected":"public",GH_TOKEN:"test-only"};
    const meta={id:1481630439,full_name:repo,default_branch:"main",archived:false,visibility,private:visibility==="private"};
    const api=(change={},sha=sourceCommit)=>async(url,params)=>{
      assert.equal(params.redirect,"error");
      assert.equal(params.headers.Authorization,"Bearer test-only");
      const base="https://api.github.com/repos/"+repo;
      if(url===base)return Response.json({...meta,...change});
      assert.equal(url,base+"/branches/main");
      return Response.json({commit:{sha}});
    };
    await verifySiteSource(env,api());
    await verifySiteSource({...env,MODE:"website-update",RELEASE_COMMIT:"",ERAFIELD_PLAY_ACCESS:"protected"},api());
    for(const [key,value] of Object.entries({GITHUB_REPOSITORY:"fork/erafield",GITHUB_REPOSITORY_ID:"1",
      GITHUB_REF:"refs/heads/beta",GITHUB_EVENT_NAME:"push",REVIEWED_COMMIT:"",RELEASE_COMMIT:"",GH_TOKEN:"",
      MODE:"beta",ERAFIELD_PLAY_ACCESS:visibility==="public"?"protected":"public"}))
      await assert.rejects(verifySiteSource({...env,[key]:value},api()));
    for(const change of [{id:1},{full_name:"fork/erafield"},{default_branch:"beta"},{archived:true},
      {visibility:"internal"},{private:!meta.private}])await assert.rejects(verifySiteSource(env,api(change)));
    await assert.rejects(verifySiteSource(env,api({},"b".repeat(40))),/newer revision/);
    await assert.rejects(verifySiteSource(env,async()=>new Response(null,{status:403})),/Cannot recheck/);
  }
});

test("beta fixtures follow a single canonical stable heading and reject stale links",()=>{
  const header="<h3>Stable 1.2.3</h3>";
  const dialog='<dialog aria-label="download" id="downloads">'+header+"<h3>Beta 0.3.1</h3></dialog>";
  assert.equal(fixtureVersion(dialog),"1.2.3");
  for(const bad of ["",dialog+dialog,dialog.replace(header,header+header),dialog.replace(" id="," data-id="),
      ...["0.3.1","01.2.3","1.02.3","1.2","1.2.3-beta.1","1.2.3 "].map(s=>dialog.replace("1.2.3",s))])
    assert.throws(()=>fixtureVersion(bad));
  const html=fs.readFileSync(new URL("../erafield-site/index.html",import.meta.url),"utf8");
  const stale=html.replace(/<h3>Stable [^<]+<\/h3>/,"<h3>Stable 999.0.0</h3>");
  assert.throws(()=>checkLanding(stale,fixtureVersion(stale)),/installer links/);
});

test("the landing page cannot offer stale releases",t=>{
  const html=fs.readFileSync(new URL("../erafield-site/index.html",import.meta.url),"utf8");
  const {gameVersion}=readGameVersion(stableTestRoot(t));
  checkLanding(html,gameVersion);
  assert.throws(()=>checkLanding(html.replace("-setup.run","-setup.wrong"),gameVersion));
  assert.throws(()=>checkLanding(html,"999.0.0"));
});

test("all three native reports bind every acceptance check to the signed plan and exact installer",()=>{
  const planSha256="b".repeat(64),build="1798400000000";
  for(const [target,ext] of Object.entries({"win32-x64":"exe","darwin-arm64":"command","linux-x64":"run"})){
    const row={path:"erafield-stable-1.0.0-setup."+ext,bytes:12000,sha256:"c".repeat(64)};
    const config={target,plan:{identity:{...expected,build},predecessor:null},planSha256,row,certificate:null};
    const ok={target,installer:row,sourceCommit,build,planSha256,signerCertificateSha256:null,upgrade:false,
      freshInstall:true,geographyProvisioned:true,campaignReopened:true,betaProfilePreserved:true};
    assert.equal(checkSmoke(ok,config).installerSha256,row.sha256);
    for(const key of Object.keys(ok))assert.throws(()=>checkSmoke({...ok,[key]:undefined},config));
    config.plan.predecessor={identity:expected};
    assert.throws(()=>checkSmoke(ok,config));
    assert.equal(checkSmoke({...ok,upgrade:true},config).upgrade,true);
  }
});

test("unsigned Windows mode is explicit and refuses publisher downgrade",()=>{
  const policy={ERAFIELD_WINDOWS_PUBLISHER:"unsigned"};
  requireUnsignedWindows(policy);
  requireUnsignedWindows(policy,{evidence:{windowsPublisher:"unsigned"}});
  for(const invalid of [{},{ERAFIELD_WINDOWS_PUBLISHER:"signpath"},{...policy,ERAFIELD_STABLE_CERT_SHA256:"f".repeat(64)}])
    assert.throws(()=>requireUnsignedWindows(invalid));
  assert.throws(()=>requireUnsignedWindows(policy,{evidence:{installerSignatureSha256:"a".repeat(64)}}),/downgrade/);
});

test("upgrade inputs come from the newest ordinary release and its signed inventory",()=>{
  const releases=[{tag_name:"v2.0.0",draft:true},{tag_name:"v1.3.0",prerelease:true},{tag_name:"beta-v0.2.3"}];
  assert.equal(latest(releases,"1.0.0"),undefined);
  assert.throws(()=>latest(releases,"1.0.1"));
  releases.push({tag_name:"v1.0.2"},{tag_name:"v1.0.10"});
  assert.equal(latest(releases,"1.0.11").tag_name,"v1.0.10");
  assert.throws(()=>latest(releases,"1.0.0"));
  const sha256="d".repeat(64),installed=[{path:"resources/app.asar",sha256}];
  const bytes=encode({installed,archiveSha256:sha256,installerSha256:sha256});
  const manifest={schema:"erafield-release-delivery/3",desktop:{identity:expected,installer:{sha256},
    platforms:{"linux-x64":{installer:1},"darwin-arm64":{installer:2}}},evidence:{webAcceptanceSha256:hash(bytes)}};
  assert.deepEqual(priorState(manifest,bytes).predecessor.rows,installed);
  assert.throws(()=>priorState(manifest,Buffer.concat([bytes,Buffer.from(" ")])));
});

test("unrelated drafts are never moved",()=>{
  const draft={tag_name:"v1.0.0",id:500172907,draft:true,target_commitish:"b201c290f8aecf699ff7bd40204a12457d0d0efb",
    assets:[{name:"release-manifest.json",digest:"sha256:79770ab5e6491516b19eb6975b2845a3cc7b0478270f47180524b50e4c8ad410"}]};
  assert.equal(checkLegacyDraft([draft],"1.0.0"),draft.id);
  assert.equal(checkLegacyDraft([draft],"1.0.1"),null);
  for(const change of [{id:123},{target_commitish:sourceCommit},{assets:[]}])
    assert.throws(()=>checkLegacyDraft([{...draft,...change}],"1.0.0"));
  assert.throws(()=>checkLegacyDraft([draft,draft],"1.0.0"));
});

test("web geography rejoins split parts in order, preserves shared inputs and rejects corrupted data",async t=>{
  const temp=fs.mkdtempSync(path.join(os.tmpdir(),"ef-web-"));
  t.after(()=>fs.rmSync(temp,{recursive:true,force:true}));
  const parts=["start","middle","end"],sha256=hash(parts.join(""));
  const files=["one","two"].map(name=>({path:"public/"+name,sha256,bytes:14}));
  const geo={files,parts:parts.map((_,i)=>({path:"erafield-geo-"+sha256+"-000"+i+".part"}))};
  for(const name of ["valid","changed"]){
    const root=path.join(temp,name),maps=path.join(root,"maps");
    fs.mkdirSync(maps,{recursive:true});
    geo.parts.forEach((p,i)=>fs.writeFileSync(path.join(maps,p.path),name==="valid"?parts[i]:parts[i].toUpperCase()));
    if(name==="changed"){
      await assert.rejects(assembleWebMaps(root,geo),/Hash mismatch/);
      assert.equal(fs.readdirSync(maps).length,3);
      continue;
    }
    await assembleWebMaps(root,geo);
    assert.deepEqual(fs.readdirSync(maps),[]);
    for(const f of files)assert.equal(fs.readFileSync(path.join(root,"cache",f.path),"utf8"),"startmiddleend");
  }
});

test("stable release notes lead with final installer URLs and retain map and publisher guidance",()=>{
  const html=fs.readFileSync(new URL("../erafield-site/index.html",import.meta.url),"utf8");
  const files=["run","command","exe"].map(ext=>"erafield-stable-1.2.3-setup."+ext);
  const manifest={gameVersion:"1.2.3",web:{identity:{build:"42",sourceCommit:"e".repeat(40)}}};
  const notes=stableInstallNotes(manifest,files,html);
  assert.ok(notes.includes("Setup downloads missing maps")&&notes.includes("/OFFLINE")&&notes.includes("--offline"));
  assert.ok(html.includes("Optional offline installation")&&!html.includes("First install? Get the nine map files"));
  assert.ok(html.includes("(stable.hidden ? beta : stable).querySelector")&&html.includes(" : 'Windows installer';"));
  assert.ok(notes.startsWith("## Download erafield"));
  assert.match(notes,/Windows installer \(\.exe\)/);
  const links=[...notes.matchAll(/\]\(([^)]+)\)/g)].map(m=>m[1]);
  assert.deepEqual(links.slice(0,3),[...files].reverse().map(file=>
    "https://github.com/erafield/erafield/releases/download/v1.2.3/"+file));
  assert.equal(links.filter(link=>link.endsWith(".part")).length,9);
  assert.ok(notes.includes("The Windows 1.2.3 installer is unsigned.")&&notes.includes("not notarized"));
  assert.throws(()=>stableInstallNotes(manifest,files.slice(0,2),html),/Missing or duplicate installer/);
  assert.throws(()=>stableInstallNotes(manifest,[...files,files[2]],html),/Missing or duplicate installer/);
  assert.throws(()=>stableInstallNotes(manifest,files,html.replace("erafield-geo-","wrong-")),/map files/);
});
