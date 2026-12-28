// Offline proof tests. No installer, desktop client, user account, firewall or network access.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import {acceptSmoke,requireGuest} from "../scripts/stable/smoke.mjs";
import {hash,installerName,inspectFile,inspectTree} from "../scripts/stable/native/checks.mjs";

const source = "a".repeat(40);
const digest = "d".repeat(64);
const row = (path,bytes=1000) => ({path,bytes,sha256:digest});
const uninstaller = row("uninstall.exe",8192);

function stage(target,version) {
  const prior = version === "1.0.0";
  const image = [row("erafield.exe"),row("resources/app.asar",357305323)];
  if (prior) image.push(uninstaller);
  return {installer:row(installerName(version,target)),sourceCommit:prior ? "b".repeat(40) : source,
    archiveSha256:digest,image:target === "win32-x64" ? image : null};
}

function sample(target,upgrade = false) {
  const current = stage(target,"1.0.1");
  const previous = upgrade ? stage(target,"1.0.0") : null;
  const config = {target,current,previous,geography:{manifestSha256:digest},signerCertificateSha256:null,
    build:"1800000000000",planSha256:digest};
  function proof(mode,stages) {
    const id = mode + "-game";
    return {mode,target,checks:stages.map((s,i) => {
      const events = [];
      const campaign = {id,name:"Native QA aaaaaaaaaaaa",country:"Canada",scenario:"current",date:"2026-01-01",round:1,status:200};
      for (let launch=0;launch<2;launch++) {
        const resume = i>0 || launch>0;
        events.push({event:"process-start",resume},{event:"owned-renderer",resume});
        if (resume) events.push({event:"reopened-in-library",id});
        events.push({event:"campaign-HUD",...campaign,resume,canvases:1});
        if(target==="linux-x64")events.push({event:"map-frame",resume,hits:20,webgl2:true,bytes:200000});
        if (!resume) events.push({event:"campaign-save-and-disk-match",id,title:campaign.name});
        events.push({event:"process-end",resume,exitCode:0,forced:false,profileCreated:true},
          {event:"saved-after-quit",id,gameSha256:digest,metaSha256:digest});
      }
      events.push({event:"verified",launches:2,metadataSaved:i===0,upgradedCampaign:i>0,gameplayTurn:false});
      const [platform,arch] = target.split("-");
      const report = {schema:"erafield-installed-campaign/1",result:"pass",platform,arch,events,
        source:s.sourceCommit,archive:s.archiveSha256,executable:digest,campaign};
      const installed = s.image && (s===previous ? s.image : [...s.image,uninstaller]);
      return structuredClone({installer:s.installer,report,installed,manifestSha256:digest,betaProfilePreserved:true});
    })};
  }
  return [config,proof("fresh",[current]),upgrade ? proof("upgrade",[previous,current]) : null];
}

test("only the unprivileged hosted main dispatch accepts native QA on either repository visibility",()=>{
  const env = {GITHUB_REPOSITORY:"erafield/erafield",GITHUB_REPOSITORY_ID:"1481630439",GITHUB_SHA:source,
    GITHUB_EVENT_NAME:"workflow_dispatch",GITHUB_REF:"refs/heads/main",GITHUB_RUN_ATTEMPT:"1",GITHUB_ACTIONS:"true",
    GITHUB_WORKFLOW_REF:"erafield/erafield/.github/workflows/erafield-stable-release.yml@refs/heads/main",
    ERAFIELD_REPOSITORY_VISIBILITY:"private",RUNNER_ENVIRONMENT:"github-hosted"};
  requireGuest(env,source);
  requireGuest({...env,ERAFIELD_REPOSITORY_VISIBILITY:"public"},source);
  for (const patch of [{GITHUB_EVENT_NAME:"pull_request"},{GITHUB_REF:"refs/heads/beta"},
    {GITHUB_REPOSITORY_ID:"1"},{GITHUB_SHA:"2".repeat(40)},{RUNNER_ENVIRONMENT:"self-hosted"},
    {GH_TOKEN:"present"},{GITHUB_TOKEN:"present"},{ACTIONS_ID_TOKEN_REQUEST_TOKEN:"present"}]) {
    assert.throws(()=>requireGuest({...env,...patch},source));
  }
});

test("accepts clean native receipts with the actual Windows uninstaller and no campaign data",()=>{
  for (const target of ["win32-x64","linux-x64","darwin-arm64"]) {
    for (const upgrade of [false,true]) {
      const receipt = acceptSmoke(...sample(target,upgrade));
      assert.equal(receipt.target,target);
      assert.equal(receipt.upgrade,upgrade);
      assert(receipt.freshInstall && receipt.geographyProvisioned && receipt.campaignReopened && receipt.betaProfilePreserved);
      if (target === "win32-x64") assert.deepEqual(receipt.installed.at(-1),uninstaller);
      else assert.equal(receipt.installed,null);
      assert(!JSON.stringify(receipt).includes("Native QA"));
    }
  }
});

test("rejects stale builds, wrong geography, incomplete saves, forced quits and changed installation",()=>{
  for (const change of [
    r=>r.installer.bytes++, r=>r.manifestSha256="other", r=>r.betaProfilePreserved=false,
    r=>r.report.source="other", r=>r.report.archive="other", r=>r.report.arch="arm64",
    r=>r.report.events.find(e=>e.event==="process-end").forced=true, r=>r.report.events.splice(3,1),
    r=>r.report.events.find(e=>e.event==="saved-after-quit").gameSha256="0".repeat(64),
    r=>r.report.events.findLast(e=>e.event==="campaign-HUD").resume=false, r=>r.report.events.pop(),
    r=>r.installed.pop(), r=>r.installed[1].bytes++, r=>r.installed.at(-1).bytes=0
  ]) {
    const [config,fresh] = sample("win32-x64");
    change(fresh.checks[0]);
    assert.throws(()=>acceptSmoke(config,fresh));
  }
});

test("upgrade must retain and reopen the same saved campaign in the predecessor's profile",()=>{
  const [config,fresh,upgrade] = sample("linux-x64",true);
  assert.throws(()=>acceptSmoke(config,fresh));
  assert.throws(()=>acceptSmoke(config,fresh,fresh));
  upgrade.checks[1].report.campaign.round++;
  assert.throws(()=>acceptSmoke(config,fresh,upgrade));
  const [windows,clean,changed] = sample("win32-x64",true);
  changed.checks[1].installed.at(-1).sha256 = "e".repeat(64);
  assert.throws(()=>acceptSmoke(windows,clean,changed));
});

test("installed tree evidence requires matching bytes, hashes and exact file set",async t=>{
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),"stable-tree-")));
  t.after(()=>fs.rmSync(dir,{recursive:true}));
  fs.mkdirSync(path.join(dir,"assets"));
  const file = path.join(dir,"assets","map");
  fs.writeFileSync(file,"test");
  const expected = [{path:"assets/map",bytes:4,sha256:hash("test")}];
  assert.equal((await inspectFile(file)).bytes,4);
  await inspectTree(dir,expected);
  await assert.rejects(inspectTree(dir,[...expected,...expected]));
  await assert.rejects(inspectTree(dir,[...expected,row("missing")]));
  fs.mkdirSync(path.join(dir,"extra"));
  await assert.rejects(inspectTree(dir,expected));
  fs.rmdirSync(path.join(dir,"extra"));
  fs.writeFileSync(file,"edit");
  await assert.rejects(inspectTree(dir,expected));
});

test("campaign saves alone cannot hide a missing or obscured Linux map",()=>{
  for(const patch of [{webgl2:false},{hits:0},{bytes:1024}]){
    const [config,fresh]=sample("linux-x64");
    Object.assign(fresh.checks[0].report.events.filter(e=>e.event==="map-frame").at(-1),patch);
    assert.throws(()=>acceptSmoke(config,fresh));
  }
});
