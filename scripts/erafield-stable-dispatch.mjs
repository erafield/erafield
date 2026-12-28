// A receipt identifies reviewed bytes. Only the protected release job can publish.
import fs from "node:fs";
import {pathToFileURL} from "node:url";

export function resolveDispatch({sha,approval="",publish}){
  if(!/^[a-f0-9]{40}$/.test(sha)||typeof publish!=="boolean"||typeof approval!=="string")
    throw Error("Invalid stable dispatch");
  if(!publish&&approval==="")return {mode:"validate"};
  const parts=/^([a-f0-9]{40}):([1-9][0-9]{0,15}):([a-f0-9]{64})$/.exec(approval);
  if(!parts||parts[1]!==sha||!Number.isSafeInteger(Number(parts[2])))
    throw Error("Supply the approved commit:draft:manifest receipt for this main revision");
  return {mode:publish?"publish":"check-draft",draft_id:parts[2],manifest_sha256:parts[3]};
}

export function packReceipt(pack,id){
  const approval=[pack.target,id,pack.manifestSha256].join(":");
  if(pack.published!==false||!/^v\d+\.\d+\.\d+$/.test(pack.tag))throw Error("Expected offline stable pack");
  resolveDispatch({sha:pack.target,approval,publish:false});
  return approval;
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  const [command,...args]=process.argv.slice(2);
  if(command==="receipt"&&args.length===2){
    console.log(packReceipt(JSON.parse(fs.readFileSync(args[0],"utf8").replace(/^\uFEFF/,"")),args[1]));
  }else if(command==="resolve"&&!args.length){
    const {GITHUB_OUTPUT,GITHUB_SHA,APPROVAL,PUBLISH}=process.env;
    if(!["true","false"].includes(PUBLISH))throw Error("Invalid Publish input");
    const plan=resolveDispatch({sha:GITHUB_SHA,approval:APPROVAL,publish:PUBLISH==="true"});
    fs.appendFileSync(GITHUB_OUTPUT,Object.entries(plan).map(([k,v])=>k+"="+v+"\n").join(""));
  }else throw Error("Use resolve or receipt PACK_JSON DRAFT_ID");
}
