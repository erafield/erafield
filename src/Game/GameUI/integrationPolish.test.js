import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const read=p=>readFileSync(new URL(p,import.meta.url),"utf8");
test("workbench describes actual task preference and fallback order, with accessible model selection",()=>{
 const settings=read("./settings.jsx"),css=read("./controlCentre.css"),fallback=read("../AI/fallbackRunner.js");
 assert.match(fallback,/const pick = entries\.find\(\(candidate\) => candidate\.id === preferredEntryId\)/);
 assert.match(settings,/Task routing can prefer a model for a particular request/);
 assert.match(settings,/may still be tried if nothing else answers/);
 assert.doesNotMatch(settings,/Every AI call starts at the top/);
 assert.match(settings,/className="ef-model-title" aria-pressed=\{selectedEntry\?\.id===entry\.id\}/);
 assert.match(settings,/data-model-id=\{entry\.id\} data-selected=\{selectedEntry\?\.id===entry\.id\}/);
 assert.match(css,/\.ef-model-row\[data-selected=true\]/);
});
test("editor-width and card-width queries have different named containers",()=>{
 const css=read("./controlCentre.css"),world=read("./cheatsWorkspace.css"),settings=read("./settings.jsx");
 assert.match(css,/\[data-ef-control\][^{]*\{[^}]*container:control-centre \/ inline-size/);
 assert.match(css,/\.ef-control-main\{min-width:0;container:control-content \/ inline-size\}/);
 assert.match(settings,/className=\{PRIVATE_BUILD\?"ef-control-main":undefined\}/);
 assert.match(css,/@container control-content \(max-width:640px\)\{\.ef-routing-row/);
 assert.match(css,/@container control-centre \(max-width:740px\)\{\.ef-control-body\{grid-template-columns:minmax\(0,1fr\)!important/);
 assert.match(world,/\.oh-cheats-content\{container:worldwright-content \/ inline-size\}/);
 for(const cls of ["ef-feature-registry-grid","ef-force-grid","ef-gm-workspace"])
  assert.ok(world.includes("@container worldwright-content (max-width:650px){."+cls),cls);
 assert.match(world,/@container worldwright-content \(max-width:400px\)\{\.ef-force-filter-grid/);
});
test("compact Control Centre uses the same filtered section registry and guarded selection without duplicating navigation focus",()=>{
 const css=read("./controlCentre.css"),settings=read("./settings.jsx");
 assert.match(settings,/className="ef-control-compact-select" aria-label="Settings section" value=\{matchingSections.some\(s=>s.key===activeSection\)\?activeSection:""\}/);
 assert.match(settings,/disabled=\{!matchingSections.length\} onChange=\{e=>\{const key=e.target.value;if\(matchingSections.some\(s=>s.key===key\)\)\{onSectionChange\(key\);setSettingsQuery\(""\);\}\}\}/);
 assert.match(settings,/<optgroup key=\{title\} label=\{uiString\(title\)\}>\{pages.map\(s=><option key=\{s.key\} value=\{s.key\}>\{uiString\(s.label\)\}<\/option>\)\}/);
 assert.match(css,/\.ef-control-compact-select\{display:none\}/);
 assert.match(css,/\.ef-control-nav-group,\.ef-control-no-matches\{display:none\}/);
 assert.match(css,/\.ef-control-compact-select\{display:block;width:100%/);
});
test("Worldwright disclosures, source inspection and keyboard window controls have bounded and discoverable presentation",()=>{
 const css=read("./cheatsWorkspace.css"),shell=read("./CheatsWorkspace.jsx");
 assert.match(css,/\.oh-cheats-workspace summary:focus-visible \{outline:2px solid/);
 assert.match(css,/\.ef-gm-discussion-source pre\{min-width:0;max-width:100%;max-height:28vh;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere/);
 assert.match(css,/@media\(pointer:coarse\)\{\[data-ef-worldwright\] \.oh-cheats-window-button\{width:44px;height:44px\}/);
 assert.match(shell,/Arrow keys move; Shift plus arrow keys resize/);
 assert.match(shell,/aria-label=\{PRIVATE_BUILD\?"Close Worldwright":"Close cheats"\}/);
 assert.match(shell,/commit\(changeCheatsGeometry\(geometry,event.shiftKey\?"se":"move"/);
});
test("desktop session and time controls share the drawer-aware width budget",()=>{
 const css=read("./horizon.css"),time=read("./time.jsx"),library=read("./libraryBar.jsx");
 assert.match(css,/--ef-hud-available:calc\(100vw - var\(--oh-right-drawer-safe-offset,0px\)/);
 assert.match(css,/--ef-hud-stack:max\(0,sign\(52rem - var\(--ef-hud-available\)\)\)/);
 assert.match(css,/--ef-hud-session-budget:calc\(var\(--ef-hud-available\) - 4.8rem - 29rem \* \(1 - var\(--ef-hud-stack\)\)\)/);
 assert.match(css,/\.ef-session-cluster \{ max-width:var\(--ef-hud-session-budget\)/);
 assert.match(library,/className=\{PRIVATE_BUILD \? "ef-session-cluster" : undefined\}/);
 assert.match(time,/horizonDockStyle=\{PRIVATE_BUILD \? privateTimelineDock : dockStyle\}/);
 assert.match(time,/topOffset=\{PRIVATE_BUILD \? privateTimelineTop : topOffset\}/);
 assert.match(time,/\.\.\.privateTimelineDock, top: privateTimelineTop/);
});
