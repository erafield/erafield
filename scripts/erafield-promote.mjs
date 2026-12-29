// Read-only by default. --prepare makes a local uncommitted integration for review.
// No remote writes, publishing, changes to access, automatic dispatch or local commits.
import {execFileSync} from "node:child_process";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {files, checkDivergence, plan} from "./erafield-promotion-plan.mjs";
import {checkLegacyDraft} from "./stable/delivery.mjs";
import {workshopPins} from "./desktop/workshop-pins.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const slug = "erafield/erafield";
const run = (bin, ...args) => execFileSync(bin, args, {cwd:root, encoding:"utf8", windowsHide:true,
  env:{...process.env,GH_HOST:"github.com",GH_PROMPT_DISABLED:"1",GIT_OPTIONAL_LOCKS:"0"},
  timeout:60000, maxBuffer:32*1024*1024, stdio:["ignore","pipe","pipe"]});
const git = (...args) => run("git",...args).trimEnd();
const api = (suffix, ...args) => JSON.parse(run("gh","api","repos/"+slug+suffix,...args));
const read = ref => Object.fromEntries(files.map(p=>[p,run("git","show",ref+":"+p)]));
const list = s => s ? s.split(/\r?\n/) : [];
const digest = text => createHash("sha256").update(text).digest("hex");

export function checkRemote(repo) {
  assert(repo.id===1481630439 && repo.full_name===slug && repo.default_branch==="main" &&
    !repo.archived && !repo.fork && ["private","public"].includes(repo.visibility) &&
    repo.private===(repo.visibility==="private"), "Expected the original erafield/erafield with main as default");
}

function snapshot() {
  const repo = api("");
  checkRemote(repo);
  const remote = {};
  for (const name of ["main","beta"]) {
    const sha = api("/branches/"+name).commit.sha;
    assert(/^[a-f0-9]{40}$/.test(sha) && git("rev-parse","refs/remotes/origin/"+name)===sha,
      "Refresh origin/"+name+" and rerun from the latest beta");
    remote[name] = sha;
  }
  return {...remote, visibility:repo.visibility};
}

export function prepare({git, verifyClean, main, beta, name, result, write}) {
  verifyClean();
  git("switch","--no-track","-c",name,main);
  try {
    try {
      git("merge","--no-ff","--no-commit","--no-edit",beta);
    } catch (e) {
      // Only a prior promotion's validated metadata may conflict.
      const conflicts = list(git("diff","--name-only","--diff-filter=U"));
      if (!conflicts.length || conflicts.some(p=>!files.includes(p))) throw e;
    }
    assert.equal(git("rev-parse","HEAD"),main);
    assert.equal(git("rev-parse","MERGE_HEAD"),beta);
    assert.equal(git("branch","--show-current"),name);
    for (const file of files) write(file,result[file]);
    git("add","--",...files);
    assert.equal(git("ls-files","-u"),"");
    const changed = list(git("diff","--cached","--name-only",beta,"--"));
    assert(changed.every(p=>files.includes(p)), "Unexpected changes against beta");
    for (const p of files) assert.equal(git("show",":"+p),result[p].trimEnd(),"Unexpected staged bytes for "+p);
    assert.equal(git("diff","--name-only"),"");
    git("diff","--cached","--check",beta,"--",...files);
  } catch (e) {
    throw Error("Stopped on "+name+". Inspect git status. No commit was made. "+e.message.slice(0,200));
  }
}

function main(args) {
  const [version,flag] = args;
  const apply = flag==="--prepare";
  assert(/^\d+\.\d+\.\d+$/.test(version) && (args.length===1 || args.length===2 && apply),
    "Usage: node scripts/erafield-promote.mjs STABLE_VERSION [--prepare]");
  assert(["https://github.com/"+slug,"git@github.com:"+slug].includes(git("remote","get-url","origin").replace(/\.git$/,"")),
    "Unexpected origin");
  const refs = snapshot();
  const base = git("merge-base","--all",refs.main,refs.beta);
  assert(/^[a-f0-9]{40}$/.test(base) && base!==refs.beta,"No new beta changes or ambiguous merge base");
  const stable = read(refs.main);
  checkDivergence(list(git("diff","--name-only",base,refs.main)),read(base),stable);
  const releases = api("/releases?per_page=100","--paginate","--slurp").flat();
  const draft = checkLegacyDraft(releases, version);
  const {result,beta,published,predecessor} = plan({source:read(refs.beta),main:stable,releases,version});
  const name = "promote/v"+version;
  console.log(slug,refs.visibility,"| default main",refs.main,"\nbeta",refs.beta,"| source",beta);
  console.log("Stable v"+version,"| prior",predecessor||"none","| optional desktop beta",published);
  if (draft) console.log("Known older draft",draft,"will be retained separately by the verified publication step.");
  console.log("Review the following Worker fingerprints against the deployed versions.");
  const admission = workshopPins.find(r=>r.path==="resources/erafield-connected-admission/admission.json").sha256;
  for (const channel of ["beta","stable"]) {
    const file = "tools/"+channel+"-signing/worker.mjs";
    const worker = fs.readFileSync(path.join(root,file),"utf8");
    assert(worker.includes('"'+admission+'"'),channel+" signer admission differs from the reviewed inputs");
    console.log(channel,digest(worker));
  }
  if (predecessor) console.log("Verify the signed predecessor and all native upgrades.");
  console.log("Windows Setup is unsigned pending SignPath. Signed plans and update manifests are required.");
  if (!apply) {
    console.log("Preview only. No changes. Local tool and signer sources may include pending edits.");
    return;
  }
  const verifyClean = () => {
    assert.equal(git("rev-parse","HEAD"),refs.beta,"Use a clean checkout of origin/beta");
    assert.equal(git("status","--porcelain","--untracked-files=normal"),"","Use a clean checkout");
    assert.equal(git("branch","--list",name),"","Local promotion branch already exists");
    for (const item of ["MERGE_HEAD","CHERRY_PICK_HEAD","REVERT_HEAD","rebase-merge","rebase-apply","sequencer"]) {
      assert(!fs.existsSync(path.resolve(root,git("rev-parse","--git-path",item))),"Finish prior Git operation first");
    }
    assert.equal(git("ls-remote","--refs","origin","refs/heads/"+name,"refs/tags/v"+version),"","Branch or tag already exists");
    assert.deepEqual(snapshot(),refs,"Remote heads moved");
  };
  prepare({git,verifyClean,main:refs.main,beta:refs.beta,name,result,write(file,text) {
    const dest = path.join(root,file);
    assert(fs.realpathSync.native(dest)===dest && fs.lstatSync(dest).isFile() && fs.lstatSync(dest).nlink===1);
    fs.writeFileSync(dest,text);
  }});
  console.log("Local review branch",name,"prepared. Review git diff --cached origin/beta and test.");
  console.log("No commit, push or dispatch. After approval, open the promotion PR against main.");
}

if (process.argv[1] && path.resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  try { main(process.argv.slice(2)); }
  catch(e) { console.error("STOP",e.message.slice(0,400)); process.exitCode=1; }
}
