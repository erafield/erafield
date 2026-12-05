// Exact already-local FMG input preparation, not approval or acquisition.
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {digest,verifyPayloadTree} from "./erafield-payload-stage.mjs";
import {FMG_BRIDGE_MARK,readFmgPin} from "../server/erafieldFmgAssets.js";
import {FMG_CONTENT_SECURITY_POLICY,PREPARED_MARK} from "./fmg-vendor.mjs";
const ROOT=path.resolve(fileURLToPath(new URL("../",import.meta.url)));
const row=(p,b)=>({path:p,bytes:b.length,sha256:digest(b)});
function once(s,a,b){
 if(s.split(a).length!==2)throw Error("Unexpected FMG preparation anchor: "+a.slice(0,100));
 return s.replace(a,b);
}
export function privateFmgIndex(bytes){
 let s=Buffer.from(bytes).toString("utf8");
 if(!s.includes(PREPARED_MARK)||s.includes(FMG_BRIDGE_MARK))throw Error("Expected original prepared FMG index.");
 const meta='<meta http-equiv="Content-Security-Policy" content="'+FMG_CONTENT_SECURITY_POLICY+'" />';
 s=once(s,meta,meta.replace(" 'unsafe-eval'","")+'\n    <!-- '+FMG_BRIDGE_MARK+' -->\n    <script src="erafield-bridge.js"></script>');
 // This frame produces geometry only. The inherited vendor preparation already
 // excludes images/; the decorative ocean raster must not fetch a missing file.
 s=once(s,'<image id="oceanicPattern" href="./images/pattern1.png" opacity="0.2"></image>','<image id="oceanicPattern" opacity="0.2"></image>');
 return Buffer.from(s);
}
export function privateFmgDefaultStyle(bytes){
 // Preserve every other style attribute (including the ocean layer depths
 // required by generation). d3.attr(name, null) removes the absent raster href.
 const s=Buffer.from(bytes).toString("utf8");
 const before='"#oceanicPattern": {\n    "href": "./images/pattern1.png",\n    "opacity": 0.2\n  }';
 return Buffer.from(once(s,before,before.replace('"./images/pattern1.png"',"null")));
}
export function privateFmgMain(bytes){
 let s=Buffer.from(bytes).toString("utf8");
 const start='document.addEventListener("DOMContentLoaded", async () => {';
 const end="\n\nfunction hideLoading()";
 if(s.split(start).length!==2||s.split(end).length!==2)throw Error("Unexpected FMG startup anchor.");
 const i=s.indexOf(start),j=s.indexOf(end,i);
 if(j<=i||!s.slice(i,j).includes("initiateAutosave();")||!s.slice(i,j).includes("await checkLoadParameters();"))throw Error("Unexpected FMG startup contract.");
 s=s.slice(0,i)+'document.addEventListener("DOMContentLoaded", () => {\n  // erafield headless adapter: no automatic map loading, generation or autosave.\n  restoreDefaultEvents();\n});'+s.slice(j);
 const catchStart="  } catch (error) {\n    ERROR && console.error(error);\n    const parsedError = parseError(error);";
 const catchEnd="\n}\n\n// set map seed (string!)";
 if(s.split(catchStart).length!==2||s.split(catchEnd).length!==2)throw Error("Unexpected FMG generation error anchor.");
 const a=s.indexOf(catchStart),b=s.indexOf(catchEnd,a);
 if(b<=a||!s.slice(a,b).includes('title: "Generation error"'))throw Error("Unexpected FMG generation error contract.");
 s=s.slice(0,a)+"  } catch (error) {\n    throw error; // erafield: report failure to the single-flight bridge, not a hidden dialog.\n  }"+s.slice(b);
 return Buffer.from(s);
}
function canonical(dir){
 if(!path.isAbsolute(dir)||path.normalize(dir)!==dir||path.relative(fs.realpathSync.native(dir),dir)!==""||!fs.lstatSync(dir).isDirectory()||fs.lstatSync(dir).isSymbolicLink())throw Error("Canonical absolute FMG directory required.");
 return dir;
}
function contains(a,b){const r=path.relative(a,b);return !r||(!path.isAbsolute(r)&&r!==".."&&!r.startsWith(".."+path.sep));}
export function materializePrivateFmg({sourceRoot=ROOT,historicalRoot,workspaceParent}){
 const source=canonical(sourceRoot),historical=canonical(historicalRoot),parent=canonical(workspaceParent);
 for(const [a,b] of [[source,historical],[source,parent],[historical,parent]])if(contains(a,b)||contains(b,a))throw Error("FMG input and output roots must be disjoint.");
 const pin=readFmgPin(source);
 verifyPayloadTree(historical,pin.historical);
 const prepared=new Map(pin.historical.map(e=>{
  const b=fs.readFileSync(path.join(historical,e.path));
  return [e.path,e.path==="index.html"?privateFmgIndex(b):e.path==="main.js"?privateFmgMain(b):e.path==="styles/default.json"?privateFmgDefaultStyle(b):b];
 }));
 prepared.set("erafield-bridge.js",fs.readFileSync(path.join(source,"scripts/erafield-fmg-bridge.js")));
 const entries=[...prepared].map(([p,b])=>row(p,b)).sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0);
 if(JSON.stringify(entries)!==JSON.stringify(pin.privateEntries))throw Error("Private FMG preparation differs from reviewed source pin.");
 const workspace=fs.mkdtempSync(path.join(parent,"erafield-fmg-"));
 const input=path.join(workspace,"input"),dist=path.join(input,"fmg/dist");
 fs.mkdirSync(dist,{recursive:true});
 for(const [p,b] of prepared){const file=path.join(dist,p);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,b,{flag:"wx"});}
 verifyPayloadTree(dist,entries);
 const receipt={status:"unapproved-local-fmg-inputs",upstreamCommit:pin.upstreamCommit,entries:entries.map(e=>({...e,path:"fmg/dist/"+e.path})),approved:false,runtimeAccepted:false};
 fs.writeFileSync(path.join(workspace,"fmg-input-receipt.json"),JSON.stringify(receipt,null,2)+"\n",{flag:"wx"});
 return {workspace,input,receipt};
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{
  if(process.argv.length!==4)throw Error("Supply exact local historical FMG root and external workspace parent.");
  const r=materializePrivateFmg({historicalRoot:process.argv[2],workspaceParent:process.argv[3]});
  console.log(JSON.stringify({workspace:r.workspace,entries:r.receipt.entries.length,status:r.receipt.status}));
 }catch(e){console.error(e.message);process.exitCode=1;}
}
