import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const read=p=>readFileSync(new URL(p,import.meta.url),"utf8");
test("account settings use modeless dialog, portal, independent dismiss and nonblocking account trigger; staff retains modal",()=>{
 const source=read("../src/Game/GameUI/ErafieldCommunityPanel.jsx"),css=read("../src/Game/GameUI/erafieldCommunity.css");
 assert.match(source,/if\(account\)dialog\.show\(\);else dialog\.showModal\(\)/);
 assert.match(source,/aria-modal=\{account\?false:undefined\}/);
 assert.match(source,/account\?createPortal\(content,document\.body\):content/);
 assert.match(source,/aria-busy=\{!!progress\} onClick=\{\(\)=>setExpanded\(v=>!v\)\}/);
 assert.match(source,/account&&e\.key==="Escape"/);
 assert.match(css,/\.ef-atlas-account-dialog\.ef-account-modeless\{position:fixed;inset:1rem 1rem auto auto/);
});
test("native account windows do not disable game parent; human verification remains isolated to account window",()=>{
 for(const p of ["./erafieldAccountLifecycleDialog.mjs","./erafieldAccountSignInDialog.mjs"]){
  const s=read(p);assert.match(s,/new BrowserWindow\(\{parent,modal:false,/);
  assert.match(s,/contextIsolation:true,sandbox:true,webSecurity:true/);
  assert.match(s,/parent\.once\("closed",state\.close\)/);
 }
 assert.match(read("./erafieldAccountLifecycleDialog.mjs"),/challenge\.acquire\(\{parent:win,signal\}\)/);
 assert.match(read("./erafieldAccountChallenge.mjs"),/new BrowserWindow\(\{parent,modal:true,/);
});
