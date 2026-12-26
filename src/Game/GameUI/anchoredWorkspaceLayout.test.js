import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {workspaceSizeKey,readWorkspaceSize,writeWorkspaceSize,resizeWorkspace,measuredWorkspaceSize} from "./anchoredWorkspaceLayout.js";
const memory=()=>{const m=new Map();return {getItem:k=>m.get(k)??null,setItem:(k,v)=>m.set(k,v),removeItem:k=>m.delete(k)};};
test("five independent device dimensions with bounded untrusted stored values",()=>{
 const s=memory();const keys=["diplomacy","institutions","dispatch-standard","dispatch-expanded","dispatch-compact"];
 keys.forEach((k,i)=>assert.equal(writeWorkspaceSize(s,k,{width:500+i*10,height:300+i}),true));
 keys.forEach((k,i)=>assert.deepEqual(readWorkspaceSize(s,k),{width:500+i*10,height:300+i}));
 s.setItem(workspaceSizeKey("diplomacy"),'{"width":-5,"height":999999,"other":true}');assert.deepEqual(readWorkspaceSize(s,"diplomacy"),{});
 assert.equal(workspaceSizeKey("vox"),null);assert.equal(writeWorkspaceSize(s,"vox",{width:300}),false);
 writeWorkspaceSize(s,"dispatch-standard",{});assert.deepEqual(readWorkspaceSize(s,"dispatch-standard"),{});assert.deepEqual(readWorkspaceSize({getItem(){throw Error()}},keys[0]),{});
});
test("bottom-left anchored resize grows up/right and persists actual clamped axis only",()=>{
 const rect={width:800,height:500};assert.deepEqual(resizeWorkspace(rect,"both",100,-50),{width:900,height:550});
 assert.deepEqual(resizeWorkspace(rect,"height",100,90),{height:410});assert.deepEqual(resizeWorkspace(rect,"width",-900,500),{width:80});
 assert.deepEqual(measuredWorkspaceSize({width:2000},{width:950,height:500},{height:670}),{width:950,height:670});
});
test("only explicit left workspaces, no Vox/right or generic blur override",()=>{
 const css=fs.readFileSync(new URL("./anchoredWorkspace.css",import.meta.url),"utf8");assert.match(css,/backdrop-filter:none!important/);
 assert.doesNotMatch(css,/opacity:\s*[.\d]/);assert.doesNotMatch(css,/data-ef-vox|country-panel|advisor-drawer/);assert.match(css,/prefers-reduced-transparency/);
 for(const p of ["chat.jsx","time.jsx"]){const s=fs.readFileSync(new URL("./"+p,import.meta.url),"utf8");assert.match(s,/AnchoredWorkspaceHandles/);assert.match(s,/data-ef-resizable/);}
});
