import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {staticCandidatePath} from "../../../scripts/erafield-runtime-inputs.mjs";

const source=relative=>fs.readFileSync(new URL(relative,import.meta.url),"utf8");
const read=relative=>JSON.parse(source(relative));
const menu=source("./libraryBar.jsx"),designer=source("./AdvancedScenarioDesigner.jsx"),atlas=source("./AtlasLibrary.jsx"),community=source("./ErafieldCommunityPanel.jsx"),connected=source("./ErafieldConnectedContent.jsx");
test("private menu renames only presentation labels, not the existing navigation IDs",()=>{
 const expression=menu.match(/const MENU_TABS = (Object\.freeze\(\[[\s\S]*?\]\));/)[1];
 const tabs=privateBuild=>Function("PRIVATE_BUILD","return "+expression)(privateBuild).map(({id,label})=>[id,label]);
 assert.deepEqual(tabs(true),[["games","Games"],["scenarios","Worlds"],["community","Community"]]);
 assert.deepEqual(tabs(false),[["games","Games"],["scenarios","Scenarios"],["community","Community"],["lobbies","Lobbies"]]);
 assert.match(menu,/onOpenScenarios=\{\(\)=>selectLibraryTab\("scenarios"\)\}/);
 assert.match(menu,/onOpenGames=\{\(\)=>selectLibraryTab\("games"\)\}/);
 assert.match(menu,/label: "New game", run: \(\)=>selectLibraryTab\("scenarios"\)/);
 assert.match(community,/onClick=\{onOpenScenarios\}>Open Worlds<\/button>/);
 assert.match(community,/onClick=\{onOpenGames\}>Open Games<\/button>/);
 assert.match(connected,/onClick=\{onOpenScenarios\}>Open Worlds<\/button>/);
 assert.match(atlas,/\{game\?"Back to Games":"Back to Worlds"\}/);
 assert.equal((designer.match(/uiString\(PRIVATE_BUILD \? "World Designer" : "Scenario Designer"\)/g)||[]).length,2,"both accessible name and visible title");
});
test("Crimson Text is local and licensed, with every regular, semibold and bold normal/italic subset",()=>{
 const foundation=source("../../erafieldFoundations.css"),css=source("../../assets/fonts/crimson-text.css");
 assert.match(foundation,/@import "\.\/assets\/fonts\/crimson-text\.css";/);
 assert.match(foundation,/--ef-font-editorial: "Crimson Text", serif;/);
 assert.doesNotMatch(css,/url\(\s*["']?(?:https?:)?\/\//i);
 const faces=[...css.matchAll(/src: url\(\.\/(crimson-text-(latin|latin-ext|vietnamese)-(400|600|700)-(normal|italic)\.woff2)\)/g)];
 assert.equal(faces.length,18);
 assert.equal(new Set(faces.map(m=>m[1])).size,18);
 for(const [,file] of faces)assert.equal(fs.readFileSync(new URL("../../assets/fonts/"+file,import.meta.url)).subarray(0,4).toString(),"wOF2");
 const license=source("../../../public/fonts/OFL-Crimson-Text.txt");
 assert.match(license,/Copyright 2010 The Crimson Text Project Authors/);
 assert.match(license,/SIL Open Font License, Version 1\.1/);
 assert.equal(staticCandidatePath("public/fonts/OFL-Crimson-Text.txt"),"dist/fonts/OFL-Crimson-Text.txt");
});
test("all shipped language packs contain the new world-navigation and designer copy",()=>{
 const dir=new URL("../../../public/lang/",import.meta.url),catalog=read("../../../public/lang/catalog-en.json");
 const keys=["Worlds","World Designer","World library","Import World","Create World","Open Worlds","Open Games","Back to Worlds","Back to Games","New game","Search worlds","Search worlds…","Sort worlds","+ Create a world","Game details","World details","Group by world","Set as starting world","About this world","Unassigned world","Country / game","No worlds match your search.","No worlds in this view.","Undated worlds","Your authored and imported worlds.","The worlds behind your latest games and edits.","The reviewed world could not be reloaded. Reopen the World Designer before editing it again.","Assess military capabilities in the World Designer. Review generated figures before applying them to the world.","Scenario installed. Open Worlds to play it.","Ask whoever sent you the game for the scenario file, then import it from the Worlds tab."];
 const files=fs.readdirSync(dir).filter(x=>/^[a-z]{2,3}\.json$/.test(x));assert.equal(files.length,22);
 for(const key of keys)assert(catalog.includes(key),key);
 for(const file of files){const pack=JSON.parse(fs.readFileSync(new URL(file,dir),"utf8"));for(const key of keys){assert.equal(typeof pack[key],"string",file+" "+key);assert(pack[key].trim()&&pack[key]!==key,file+" "+key);}assert.notEqual(pack.Worlds,pack.Games,file);}
});
