import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { CHEATS_WINDOW_KEY, defaultCheatsGeometry, fitCheatsGeometry, compactCheatsViewport, changeCheatsGeometry, readCheatsGeometry, saveCheatsGeometry } from "./cheatsWorkspaceGeometry.js";

const viewport={width:1920,height:1080};
test("1920x1080 default is right aligned and the user geometry overrides it",()=>{
  assert.deepEqual(defaultCheatsGeometry(viewport),{x:948,y:76,width:960,height:740});
  const preferred={x:100,y:140,width:1100,height:680};
  assert.deepEqual(fitCheatsGeometry(preferred,viewport),preferred);
  assert.notDeepEqual(fitCheatsGeometry(preferred,{width:800,height:500}),preferred);
  assert.deepEqual(fitCheatsGeometry(preferred,viewport),preferred);
});
test("drag stays inside the viewport and all eight resize handles keep the minimum and bounds",()=>{
  const start={x:300,y:150,width:960,height:740};
  assert.deepEqual(changeCheatsGeometry(start,"move",-9999,9999,viewport),{...start,x:8,y:332});
  for(const handle of ["n","ne","e","se","s","sw","w","nw"]){
    for(const delta of [-10000,10000]){
      const next=changeCheatsGeometry(start,handle,delta,delta,viewport);
      assert.ok(next.width>=640 && next.height>=420,handle);
      assert.ok(next.x>=8&&next.y>=8&&next.x+next.width<=1912&&next.y+next.height<=1072,handle);
      if(handle.includes("w"))assert.equal(next.x+next.width,start.x+start.width);
      if(handle.includes("n"))assert.equal(next.y+next.height,start.y+start.height);
    }
  }
});
test("compact window ignores geometry temporarily and even tiny viewports produce positive bounds",()=>{
  assert.ok(compactCheatsViewport({width:500,height:900}));
  assert.ok(compactCheatsViewport({width:1000,height:420}));
  assert.ok(compactCheatsViewport(viewport,true));
  assert.equal(compactCheatsViewport(viewport),false);
  assert.deepEqual(fitCheatsGeometry(null,{width:1,height:1}),{x:0,y:0,width:1,height:1});
});
test("user geometry survives recreation, malformed storage falls back and reset removes only its own key",()=>{
  const data=new Map([["other","keep"]]),storage={getItem:k=>data.get(k),setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k)};
  const preferred={x:34,y:56,width:840,height:500};
  saveCheatsGeometry(storage,preferred);
  assert.deepEqual(readCheatsGeometry(storage),preferred);
  data.set(CHEATS_WINDOW_KEY,'{broken');
  assert.equal(readCheatsGeometry(storage),null);
  saveCheatsGeometry(storage,preferred);
  saveCheatsGeometry(storage,null);
  assert.equal(readCheatsGeometry(storage),null);assert.equal(data.get("other"),"keep");
});
test("Force Manager is a single embedded panel; saves do not dismiss it and map-picking hides, rather than unmounts, the workspace",()=>{
  const read=f=>readFileSync(new URL(f,import.meta.url),"utf8");
  const forces=read("./forces.jsx"),cheats=read("./cheats.jsx"),main=read("./main.jsx"),shell=read("./CheatsWorkspace.jsx");
  assert.match(forces,/open && embeddedHost && createPortal/);
  assert.doesNotMatch(forces,/setOpen\(false\)|if \(saved\) onClose\(\)/);
  assert.match(forces,/setSavedNotice\(true\)/);
  assert.match(cheats,/hidden=\{Boolean\(clickMode\) \|\| forcePicking\}/);
  assert.match(cheats,/tool === "forces" && \["deploy", "admin-place", "admin-create"\]\.includes\(forceMode\)/);
  assert.match(shell,/hidden=\{hidden\}/);
  assert.match(main,/embeddedHost=\{forceHost\}/);
  assert.match(cheats,/visitedCountry && <div className="oh-cheats-tool" hidden=\{tool!=="edit-country"\}/);
  assert.match(cheats,/pageScroll\.current\[page\]/);
});

test("private Worldwright keeps the existing tool admission and native deployment semantics",()=>{
  const read=f=>readFileSync(new URL(f,import.meta.url),"utf8");
  const shell=read("./CheatsWorkspace.jsx"), cheats=read("./cheats.jsx"), forces=read("./forces.jsx"), css=read("./cheatsWorkspace.css");
  assert.match(shell,/data-ef-worldwright=\{PRIVATE_BUILD \? "" : undefined\}/);
  assert.match(shell,/PRIVATE_BUILD \? "World Tools" : "Cheats"/);
  const home=read("./WorldToolsHome.jsx");
  assert.match(cheats,/PRIVATE_BUILD\?<WorldNavigation/);
  assert.match(cheats,/e\.id!=="groups"\|\|groupsOn/);
  assert.match(cheats,/e\.id!=="forces"\|\|typeof onForceHost==="function"/);
  assert.match(home,/tool&&category===g.id&&g.entries\?\.map/);
  assert.match(home,/disabled=\{busy\|\|tool===e.id\} aria-current=\{tool===e.id\} onClick=\{\(\)=>choose\(e.id\)\}/);
  assert.match(shell,/onDoubleClick=\{toggleSize\}/);
  assert.match(css,/container:worldwright-content/);
  assert.match(forces,/PRIVATE_BUILD \? "Request a deployment" : "Deploy a unit"/);
  assert.match(forces,/Creates a pending player formation and order/);
  assert.match(forces,/onClick=\{startDeploy\}\s+disabled=\{turnRunning\|\|readOnly\|\|!availableTypes\.length\|\|saving\}/);
  assert.match(forces,/kind: "deploy"/);
});
