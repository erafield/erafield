// Use the final tag and the actual upload inventory, never a draft or "latest".
import {releaseTag} from "../../electron/erafieldReleaseVerification.mjs";
import {clientRepository} from "../erafield-private-repository.mjs";

export function installerLinks(channel,version,files){
 const base="https://github.com/"+clientRepository+"/releases/download/"+releaseTag(channel,version)+"/";
 const table=["## Download erafield","","| Operating system | Installer |","| --- | --- |"];
 const terminal=[];
 for(const [system,label,ext] of [
  ["Windows x64","Windows","exe"],
  ["macOS (Apple silicon)","macOS","command"],
  ["Linux x64","Linux","run"]
 ]){
  const name="erafield-"+channel+"-"+version+"-setup."+ext;
  if(files.filter(file=>file===name).length!==1)throw Error("Missing or duplicate installer "+name);
  table.push("| "+system+" | [**"+label+" installer (."+ext+")**]("+base+name+") |");
  if(ext!=="exe")terminal.push("**"+label+"**","","```bash",'/bin/bash "$HOME/Downloads/'+name+'"',"```","");
 }
 return {base,table:table.join("\n"),terminal:[
  "<details>","<summary>How to install on macOS and Linux</summary>","",
  "Save the installer in Downloads. Open Terminal and run the command for your system.","",
  ...terminal,"</details>"
 ].join("\n")};
}
