// Canonical game version: root package.json. package-lock.json is a checked
// mirror; Community Services and the legacy updater keep independent identities.
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {execFileSync} from "node:child_process";
import {parseGameVersion,normalizeGameBuildIdentity} from "../src/runtime/erafieldVersion.js";
const ROOT = fileURLToPath(new URL("../",import.meta.url));

export function readGameVersion(root=ROOT) {
  const pkg=JSON.parse(fs.readFileSync(path.join(root,"package.json"),"utf8"));
  const lock=JSON.parse(fs.readFileSync(path.join(root,"package-lock.json"),"utf8"));
  const version=parseGameVersion(pkg.version,pkg.erafieldChannel);
  if (!version || (pkg.erafieldChannel===undefined && !pkg.version.includes("-")) || pkg.name!=="erafield" || pkg.private!==true ||
      lock.name!==pkg.name || lock.version!==pkg.version ||
      lock.packages?.[""]?.name!==pkg.name || lock.packages[""].version!==pkg.version) {
    throw Error("erafield game version, release channel and package lock do not agree.");
  }
  return version;
}
const git=(root,...args)=>execFileSync("git",["-C",root,...args],{
  encoding:"utf8",stdio:["ignore","pipe","ignore"],windowsHide:true,timeout:10000,maxBuffer:16*1024*1024
}).trimEnd();

export function inspectGameSource(root, runGit=git) {
  const unknown={sourceState:"unknown",sourceCommit:null,baseCommit:null};
  try {
    const real=p=>fs.realpathSync.native(p);
    if(real(runGit(root,"rev-parse","--show-toplevel"))!==real(root)) return unknown;
    const base=runGit(root,"rev-parse","HEAD");
    if(!/^[a-f0-9]{40}$/.test(base)) return unknown;
    const dirty=runGit(root,"status","--porcelain=v1","--untracked-files=normal","--ignore-submodules=none")!=="";
    if(runGit(root,"rev-parse","HEAD")!==base) return unknown;
    return {sourceState:dirty?"modified":"clean",sourceCommit:dirty?null:base,baseCommit:base};
  } catch {return unknown;}
}

export function createGameBuildIdentity({root=ROOT,platform,build,runGit=git}={}) {
  const v=normalizeGameBuildIdentity({schemaVersion:1,...readGameVersion(root),platform,build,
    ...inspectGameSource(root,runGit)});
  if(!v) throw Error("Invalid erafield build identity.");
  return v;
}
