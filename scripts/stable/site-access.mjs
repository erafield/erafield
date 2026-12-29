// Pin the audience before publishing installers and again immediately before Pages.
// Changing repository visibility alone must never expose the browser game.
import assert from "node:assert/strict";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {clientRepository,repositoryId} from "../erafield-private-repository.mjs";

export function requireStableAccess(visibility,access){
  assert(["public","private"].includes(visibility),"Unknown repository visibility");
  const required=visibility==="public"?"public":"protected";
  assert.equal(access,required,"Stable publication requires ERAFIELD_PLAY_ACCESS="+required+" in GitHub and Pages");
  return access;
}

export async function verifySiteSource(env,request=fetch){
  const visibility=env.ERAFIELD_REPOSITORY_VISIBILITY;
  assert.equal(env.GITHUB_REPOSITORY,clientRepository);
  assert.equal(env.GITHUB_REPOSITORY_ID,String(repositoryId));
  assert.equal(env.GITHUB_REF,"refs/heads/main");
  assert.equal(env.GITHUB_EVENT_NAME,"workflow_dispatch");
  assert.equal(env.REVIEWED_COMMIT,env.GITHUB_SHA);
  assert.match(env.GITHUB_SHA,/^[a-f0-9]{40}$/);
  assert(["private","public"].includes(visibility));
  if(env.MODE==="stable-release"){
    requireStableAccess(visibility,env.ERAFIELD_PLAY_ACCESS);
    assert.equal(env.RELEASE_COMMIT,env.GITHUB_SHA);
  }else{
    assert.equal(env.MODE,"website-update");
    // A standalone landing update can preserve a protected preview.
    if(env.ERAFIELD_PLAY_ACCESS!=="protected")requireStableAccess(visibility,env.ERAFIELD_PLAY_ACCESS);
  }
  assert(env.GH_TOKEN,"Read access required to recheck main");
  const get=async suffix=>{
    const response=await request("https://api.github.com/repos/"+clientRepository+suffix,{
      redirect:"error",signal:AbortSignal.timeout(20000),
      headers:{Accept:"application/vnd.github+json",Authorization:"Bearer "+env.GH_TOKEN}
    });
    assert(response.ok,"Cannot recheck website source");
    return response.json();
  };
  const [repo,branch]=await Promise.all([get(""),get("/branches/main")]);
  assert.equal(repo.id,repositoryId);
  assert.equal(repo.full_name,clientRepository);
  assert.equal(repo.default_branch,"main");
  assert.equal(repo.archived,false);
  assert.equal(repo.visibility,visibility);
  assert.equal(repo.private,visibility==="private");
  assert.equal(branch.commit.sha,env.GITHUB_SHA,"A newer revision has reached main");
}

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const env=process.env;
  if(process.argv[2]==="preflight")requireStableAccess(env.ERAFIELD_REPOSITORY_VISIBILITY,env.ERAFIELD_PLAY_ACCESS);
  else {
    assert.equal(process.argv[2],"deploy");
    await verifySiteSource(env);
  }
}
