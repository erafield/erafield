import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {defaultUiThemeSelection,uiThemeChoices,normalizeUiTheme,uiThemeTokens} from "./uiTheme.js";
import {isBackdropPoint,createBackdropDismissHandlers} from "./useBackdropDismiss.js";
import {fitInspectorPosition} from "./floatingInspectorPosition.js";
const read=p=>readFileSync(new URL(p,import.meta.url),"utf8");

test("private theme default and shared chooser order preserve persisted original and other choices",()=>{
 assert.equal(defaultUiThemeSelection(true),"atlas");
 assert.equal(defaultUiThemeSelection(false),"default");
 assert.deepEqual(uiThemeChoices({},true).map(x=>x.id),["atlas","midnight","graphite","forest","oxblood","sepia","default"]);
 assert.equal(uiThemeChoices({},true).at(-1).name,"Charcoal");
 assert.equal(uiThemeChoices({},false)[0].name,"Default (Original)");
 assert.equal(normalizeUiTheme(null,true).preset,"atlas");
 assert.equal(normalizeUiTheme({preset:"default"},true).preset,"default");
 assert.equal(normalizeUiTheme({preset:"forest"},true).preset,"forest");
 assert.deepEqual(uiThemeTokens(normalizeUiTheme({preset:"default"},true)),{});
 assert.equal(uiThemeTokens(normalizeUiTheme(null,true))["--oh-ui-bg"],"#101D20");
 assert.ok(read("../Game/GameUI/FirstSetup.jsx").includes("uiThemeChoices(ORIGINAL_COLORS)"));
 assert.ok(read("../Game/GameUI/UiThemeSettings.jsx").includes("uiThemeChoices(ORIGINAL_PREVIEW)"));
});
const surface={getBoundingClientRect:()=>({left:20,top:20,right:200,bottom:200})},child={};
const e=(patch={})=>({target:surface,currentTarget:surface,button:0,isPrimary:true,pointerId:1,clientX:5,clientY:5,preventDefault(){},stopPropagation(){},...patch});
test("native backdrop geometry does not confuse dialog padding or child controls with the backdrop",()=>{
 assert.ok(isBackdropPoint(e(),true));
 assert.ok(!isBackdropPoint(e({clientX:20,clientY:20}),true));
 assert.ok(!isBackdropPoint(e({clientX:50,clientY:50}),true));
 assert.ok(!isBackdropPoint(e({target:child}),true));
 assert.ok(isBackdropPoint(e({clientX:50,clientY:50}),false));
});
test("only deliberate completed backdrop gestures request canonical dismissal",()=>{
 for(const nativeDialog of [false,true]){
  let closed=0,consumed=0;
  const h=createBackdropDismissHandlers({current:null},()=>closed++,{nativeDialog});
  const click=patch=>e({preventDefault:()=>consumed++,stopPropagation:()=>consumed++,...patch});
  h.onClick(click());assert.equal(closed,0);
  h.onPointerDown(e({target:child}));h.onPointerUp(e());h.onClick(click());assert.equal(closed,0);
  h.onPointerDown(e());h.onPointerMove(e({clientX:100}));h.onPointerUp(e());h.onClick(click());assert.equal(closed,0);
  h.onPointerDown(e());h.onPointerCancel();h.onPointerUp(e());h.onClick(click());assert.equal(closed,0);
  h.onPointerDown(e());h.onPointerUp(e({pointerId:2}));h.onClick(click());assert.equal(closed,0);
  h.onPointerDown(e());h.onPointerUp(e({target:child}));h.onClick(click());assert.equal(closed,0);
  h.onPointerDown(e());h.onPointerUp(e());h.onClick(click());assert.equal(closed,1);assert.equal(consumed,2);
  h.onClick(click());assert.equal(closed,1);
 }
});
test("disabled backdrop never dismisses; native flag busy guard and settings draft guard remain",()=>{
 let closed=0;const h=createBackdropDismissHandlers({current:null},()=>closed++,{enabled:false});
 h.onPointerDown(e());h.onPointerUp(e());h.onClick(e());assert.equal(closed,0);
 const settings=read("../Game/GameUI/settings.jsx"),flags=read("../Game/GameUI/PrivateFlagRegistry.jsx"),stats=read("../Game/GameUI/stats.jsx");
 assert.ok(!settings.includes("ef-quick-menu-dismiss"));
 assert.ok(settings.includes("useBackdropDismiss(onClose"));
 assert.ok(settings.includes("onClose={closeSettings}"));
 assert.ok(settings.includes("if(!discardConnectionDraft())return false"));
 assert.ok(flags.includes("const requestClose=()=>{if(!work.current)onClose();}"));
 assert.ok(flags.includes("useBackdropDismiss(requestClose,{nativeDialog:true})"));
 assert.ok(stats.includes("useBackdropDismiss(onClose,{enabled:PRIVATE_BUILD&&open})"));
});
test("floating inspector remains in viewport after moves and resizes",()=>{
 assert.deepEqual(fitInspectorPosition({x:-500,y:2000},{width:448,height:500},{width:1200,height:800}),{x:8,y:292});
 assert.deepEqual(fitInspectorPosition({x:900,y:20},{width:448,height:500},{width:1024,height:700}),{x:568,y:20});
 assert.deepEqual(fitInspectorPosition({x:20,y:20},{width:1000,height:900},{width:500,height:400}),{x:8,y:8});
 const country=read("../Game/Selection/CountryPanel.jsx");
 assert.ok(country.includes("useFloatingInspectorPosition(PRIVATE_BUILD&&!isMobile,Boolean(country))"));
 assert.ok(country.includes("...floating.handle"));
});
test("time HUD uses drawer compositor transform, grouped separators use one rule, World Tools featured",()=>{
 const time=read("../Game/GameUI/time.jsx"),css=read("../erafieldFoundations.css"),settings=read("../Game/GameUI/settings.jsx"),library=read("../Game/GameUI/libraryBar.jsx");
 assert.ok(time.includes("const privateTimelineDock = dockStyle;"));
 assert.ok(time.includes("horizonDockStyle={PRIVATE_BUILD ? privateTimelineDock : dockStyle}"));
 for(const part of [".ef-engraved-dock>span>.oh-notification-dock::before",".ef-engraved-modes>button:not(:first-of-type)::before",".ef-timeline-strip>.ef-button::before",".ef-engraved-exit::before","top:var(--ef-divider-inset)","height:var(--ef-divider-length)"]) assert.ok(css.includes(part),part);
 assert.ok(settings.includes('height: isMobile ? "3.2rem" : PRIVATE_BUILD ? "var(--ef-top-hud-height)"'));
 assert.ok(library.includes('width:"var(--ef-top-hud-height)", height:"var(--ef-top-hud-height)"'));
 assert.ok(settings.includes('onClick={()=>runAndClose(onOpenCheats)} primary'));
});
