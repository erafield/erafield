import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {spawnSync} from "node:child_process";
import yaml from "js-yaml";
import {packReceipt,resolveDispatch} from "../scripts/erafield-stable-dispatch.mjs";
import {verifyDeploymentPin} from "../scripts/erafield-website-delivery.mjs";
const sha="a".repeat(40),bytes=Buffer.from("exact signed bytes");
const pin=createHash("sha256").update(bytes).digest("hex");
const pack={tag:"v1.0.0",target:sha,manifestSha256:pin,published:false};
const approval=packReceipt(pack,"123");
const read=name=>yaml.load(fs.readFileSync(new URL("../.github/workflows/erafield-"+name+".yml",import.meta.url),"utf8"));

test("release workflows require the original ID and branch, stable and website use one repository",()=>{
  for(const [name,branch] of [["stable-release","main"],["beta-release","beta"],["weekly-beta","main"],
      ["deploy-website","main"],["private-release","main"]]){
    const jobs=Object.values(read(name).jobs);
    for(const job of name==="deploy-website"?jobs:[jobs[0]]){
      if(name==="deploy-website"||name==="stable-release"){
        assert.ok(job.if.startsWith("github.repository == 'erafield/erafield' && "));
        assert.doesNotMatch(job.if,/erafield-internal|repository\.private/);
        for(const v of ["private","public"])assert.ok(job.if.includes("github.event.repository.visibility == '"+v+"'"));
      }else if(name==="beta-release"){
        const privateBeta="((github.repository == 'erafield/erafield' || github.repository == 'erafield/erafield-internal') && github.event.repository.private == true && github.event.repository.visibility == 'private')";
        const publicBeta="(github.repository == 'erafield/erafield' && github.event.repository.private == false && github.event.repository.visibility == 'public' && inputs.route == 'all-platforms')";
        assert.ok(job.if.startsWith("("+privateBeta+" || "+publicBeta+") && "));
      }else assert.ok(job.if.startsWith("(github.repository == 'erafield/erafield' || github.repository == 'erafield/erafield-internal') && github.event.repository.private == true &&"));
      assert.ok(job.if.includes("github.repository_id == '1481630439'"));
      assert.ok(job.if.includes("github.ref == 'refs/heads/"+branch+"'"));
    }
  }
});

test("receipt binds draft review and combined publish to the dispatched revision",()=>{
  assert.deepEqual(resolveDispatch({sha,publish:false}),{mode:"validate"});
  for(const publish of [false,true]){
    assert.deepEqual(resolveDispatch({sha,approval,publish}),{mode:publish?"publish":"check-draft",draft_id:"123",manifest_sha256:pin});
    for(const bad of [approval+"\nmode=publish",approval+"\n",approval.toUpperCase(),approval.slice(1),approval.replace(sha,"b".repeat(40)),null])
      assert.throws(()=>resolveDispatch({sha,publish,approval:bad}));
  }
  assert.throws(()=>resolveDispatch({sha,publish:true}));
  assert.throws(()=>resolveDispatch({sha,approval,publish:"false"}));
  for(const id of ["0","-1","01","9007199254740992","1.2","1:2"])assert.throws(()=>packReceipt(pack,id));
});

test("dispatch CLI produces only validated GitHub outputs",t=>{
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),"stable-dispatch-"));
  t.after(()=>fs.rmSync(tmp,{recursive:true,force:true}));
  const file=path.join(tmp,"pack.json"),out=path.join(tmp,"output");
  fs.writeFileSync(file,JSON.stringify(pack));
  const script=fileURLToPath(new URL("../scripts/erafield-stable-dispatch.mjs",import.meta.url));
  const run=(args,env={})=>spawnSync(process.execPath,[script,...args],{encoding:"utf8",env:{...process.env,GITHUB_SHA:sha,GITHUB_OUTPUT:out,...env}});
  assert.equal(run(["receipt",file,"123"]).stdout.trim(),approval);
  for(const [PUBLISH,APPROVAL] of [["true",""],["yes",approval],["false",approval+"\n"]]){
    assert.notEqual(run(["resolve"],{PUBLISH,APPROVAL}).status,0);
    assert.equal(fs.existsSync(out),false);
  }
  assert.equal(run(["resolve"],{PUBLISH:"true",APPROVAL:approval}).status,0);
  assert.equal(fs.readFileSync(out,"utf8"),"mode=publish\ndraft_id=123\nmanifest_sha256="+pin+"\n");
});

test("stable has beta's default-off Publish switch and always pairs desktop with Pages",()=>{
  const stable=read("stable-release"),site=read("deploy-website");
  const inputs=stable.on.workflow_dispatch.inputs;
  assert.deepEqual(Object.keys(inputs),["publish"]);
  assert.equal(inputs.publish.default,false);
  assert.equal(inputs.publish.type,"boolean");
  const {validate,site_preflight,release,website}=stable.jobs;
  assert.match(validate.if,/github\.repository_id == '1481630439'/);
  assert.equal(site_preflight.needs,"validate");
  assert.deepEqual(release.needs,["pack","site_preflight"]);
  assert.match(release.if,/inputs\.publish && needs\.site_preflight\.result == 'success' && needs\.pack\.result == 'success'/);
  assert.match(release.steps.find(s=>s.id==="review").env.SITE_KEY,/needs\.site_preflight.outputs.fingerprint/);
  assert.deepEqual(Object.keys(website.secrets).sort(),["CLOUDFLARE_ACCOUNT_ID","CLOUDFLARE_API_TOKEN"]);
  for(const name of Object.keys(website.secrets))assert.equal(site.on.workflow_call.secrets[name].required,true);
  assert.equal(website.needs,"release");
  assert.equal(website.if,"inputs.publish && needs.release.result == 'success' && github.ref == 'refs/heads/main'");
  assert.equal(website.with.mode,"stable-release");
  assert.equal(website.with.release_commit,website.with.reviewed_commit);
  for(const key of ["manifest_sha256","release_version","release_commit","reviewed_commit","mode"])
    assert.ok(site.on.workflow_call.inputs[key]&&website.with[key]);
  assert.equal(site.on.workflow_call.inputs.manifest_sha256.required,true);
  assert.ok(site.jobs.deploy.env.MANIFEST_SHA256.includes("inputs.manifest_sha256"));
  assert.equal(website.permissions.contents,"read");
  assert.equal(site.jobs.deploy.environment,"erafield-website-production");
});

test("Pages rejects replacement or missing manifest pins, preserving landing-only continuity",()=>{
  assert.equal(verifyDeploymentPin("stable-release",bytes,pin),bytes);
  for(const bad of ["",undefined,pin.toUpperCase(),"1".repeat(64)])assert.throws(()=>verifyDeploymentPin("stable-release",bytes,bad));
  assert.throws(()=>verifyDeploymentPin("stable-release",Buffer.concat([bytes,Buffer.from("\n")]),pin));
  assert.throws(()=>verifyDeploymentPin("website-update",bytes,pin));
  assert.equal(verifyDeploymentPin("website-update",bytes,""),bytes);
});

test("stable Windows checks use canonical temp paths before creating test fixtures",()=>{
  const steps=read("stable-release").jobs.validate.steps;
  const i=steps.findIndex(s=>s.run?.includes("realpathSync.native(process.env.RUNNER_TEMP)"));
  assert.ok(i>=0 && i<steps.findIndex(s=>s.run?.includes("node --test")));
  assert.match(steps[i].run,/"TEMP=\$dir","TMP=\$dir".*GITHUB_ENV/);
});

test("stable gives the desktop compiler the same 4 GiB heap as beta",()=>{
  const script="node scripts/erafield-compile-desktop.mjs";
  const beta=read("beta-release").jobs.test.steps.find(s=>s.run===script);
  const steps=read("stable-release").jobs.validate.steps;
  const compiler=steps.filter(s=>s.run?.includes(script));
  assert.equal(compiler.length,1);
  assert.equal(compiler[0].env?.NODE_OPTIONS,"--max-old-space-size=4096");
  assert.equal(compiler[0].env.NODE_OPTIONS,beta.env.NODE_OPTIONS);
});
