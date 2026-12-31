import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {checkRemote,prepare} from "../scripts/erafield-promote.mjs";
import {files,identity,landing,plan,checkDivergence} from "../scripts/erafield-promotion-plan.mjs";
import {checkLegacyDraft} from "../scripts/stable/delivery.mjs";
import {windows100Warning,windowsUnsignedWarning} from "../electron/erafieldReleaseVerification.mjs";

const page = fs.readFileSync(new URL("../erafield-site/index.html",import.meta.url),"utf8");
const fixture = (channel,version,html=page) => ({
  [files[0]]: JSON.stringify({name:"erafield",private:true,version,erafieldChannel:channel},null,2)+"\n",
  [files[1]]: JSON.stringify({name:"erafield",version,packages:{"":{name:"erafield",version,
    dependencies:{lib:"1.2.3"}},"node_modules/lib":{version:"1.2.3"}}},null,2)+"\n",
  [files[2]]: html
});
const asset = name => ({name,state:"uploaded",size:5});
const release = (tag_name,names) => ({tag_name,draft:false,prerelease:tag_name.startsWith("beta-"),assets:names.map(asset)});
const platform = (channel,v) => ["exe","command","run"].map(e=>"erafield-"+channel+"-"+v+"-setup."+e);
const receipts = ["release-manifest.json","release-manifest.sig"];
const first = () => ({
  source:fixture("beta","0.3.1"),main:fixture("stable","1.0.0"),version:"1.0.0",
  releases:[
    release("beta-v0.3.0",[...platform("beta","0.3.0"),...receipts,"desktop-index.json","desktop-index.sig"]),
    {...release("beta-v0.3.1",[]),draft:true},
    release("beta-build-inputs-v1",["base.tar.gz"]),
    release("beta-v0.2.3",[...page.matchAll(/\/(erafield-geo-\w+-\d+\.part)"/g)].map(m=>m[1]))
  ]
});

test("first promotion reads source from beta but advertises only published installers",()=>{
  const input=first(), original=structuredClone(input);
  const {result,published,predecessor}=plan(input);
  assert.deepEqual(input,original);
  assert.equal(published,"0.3.0");
  assert.equal(predecessor,null);
  assert.equal(identity(result,"stable"),"1.0.0");
  assert.equal(JSON.parse(result[files[1]]).packages["node_modules/lib"].version,"1.2.3");
  const html=result[files[2]];
  if (page.includes("Browser access is password-protected"))
    assert(page.includes('<section id="stable-install" hidden>'));
  assert(html.includes('<section id="stable-install">') && html.includes('<section id="beta-install">'));
  assert(html.includes(windows100Warning) && !html.includes("Browser access is password-protected"));
  assert.equal((html.match(/beta-v0\.2\.3\/erafield-geo-/g)||[]).length,9);
  assert.equal((html.match(/beta-v0\.3\.0\/erafield-beta-0\.3\.0-setup/g)||[]).length,3);
  assert.equal(landing(html,"1.0.0","0.3.0"),html);
});
test("next cycle allows only generated differences on main and preserves dependencies",()=>{
  const input=first(), prior=plan(input).result;
  checkDivergence(files,input.source,prior);
  const data={...input,main:prior,version:"1.1.0",source:fixture("beta","0.4.0")};
  data.releases.push(release("v1.0.0",[...platform("stable","1.0.0"),...receipts,"stable-review.json"]));
  const next=plan(data);
  assert.equal(next.predecessor,"v1.0.0");
  assert.equal(identity(next.result,"stable"),"1.1.0");
  const upgraded=next.result[files[2]];
  assert(!upgraded.includes(windows100Warning));
  assert(upgraded.includes(windowsUnsignedWarning("1.1.0")));
  assert(landing(upgraded,"1.1.1","0.4.0").includes(windowsUnsignedWarning("1.1.1")));
  assert.throws(()=>landing(upgraded.replace(windowsUnsignedWarning("1.1.0"),""),"1.1.1","0.4.0"));
  checkDivergence(files,data.source,next.result);
  assert.throws(()=>plan({...data,version:"1.0.0"}));
  assert.throws(()=>checkDivergence(["src/feature.js"],input.source,prior));
  assert.throws(()=>checkDivergence(files,input.source,{...prior,[files[2]]:page+"edited"}));
});
test("invalid versions, mismatched identities and missing or incomplete installer sets stop",()=>{
  for(const version of ["0.9.9","1.0.1","1.0.0-beta.3","1.0.0;foo"])assert.throws(()=>plan({...first(),version}));
  const input=first();
  input.source[files[1]]=input.source[files[1]].replace("0.3.1","0.2.0");
  assert.throws(()=>plan(input),/mismatch/);
  for(const i of [0,2,3]) {
    const data=first();
    data.releases[i].assets.pop();
    assert.throws(()=>plan(data),/asset/);
  }
  assert.throws(()=>landing(page.replace("erafield-geo-","wrong-"),"1.0.0","0.3.0"));
  assert.throws(()=>landing(page.replace("setup.exe","setup.other"),"1.0.0","0.3.0"));
  assert.throws(()=>checkLegacyDraft([{draft:true,tag_name:"v1.0.0",id:345}],"1.0.0"));
});
test("only the original canonical repository on main can promote",()=>{
  const repo={id:1481630439,full_name:"erafield/erafield",default_branch:"main",archived:false,fork:false,
    visibility:"private",private:true};
  checkRemote(repo);
  checkRemote({...repo,visibility:"public",private:false});
  for(const diff of [{id:1},{default_branch:"beta"},{fork:true},{archived:true},{full_name:"other/erafield"},
    {private:false},{visibility:"internal"}])assert.throws(()=>checkRemote({...repo,...diff}));
});
test("mock preparation stages only a local review, rejects unrelated conflicts or a dirty checkout",()=>{
  const result=plan(first()).result;
  const name="promote/v1.0.0",main="a".repeat(40),beta="b".repeat(40);
  function exercise(conflict,dirty=false){
    const calls=[],writes={};
    const git=(...args)=>{
      calls.push(args[0]);
      const op=args.join(" ");
      if(args[0]==="merge" && conflict) throw Error("merge conflict");
      if(op==="diff --name-only --diff-filter=U")return conflict;
      if(op==="rev-parse HEAD")return main;
      if(op==="rev-parse MERGE_HEAD")return beta;
      if(op==="branch --show-current")return name;
      if(args[0]==="show")return writes[args[1].slice(1)].trimEnd();
      if(op.startsWith("diff --cached --name-only"))return files.join("\n");
      return "";
    };
    prepare({git,main,beta,name,result,verifyClean(){if(dirty)throw Error("dirty");},write(p,s){writes[p]=s;}});
    assert.deepEqual(writes,result);
    assert.deepEqual(calls.filter(c=>["commit","push","tag"].includes(c)),[]);
  }
  exercise("");
  exercise("package.json\npackage-lock.json");
  assert.throws(()=>exercise("src/unexpected.js"),/Stopped/);
  assert.throws(()=>exercise("",true),/dirty/);
});
