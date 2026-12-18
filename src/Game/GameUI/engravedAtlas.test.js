import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const read=p=>readFileSync(new URL(p,import.meta.url),"utf8");
test("private session rail removes duplicate identity without changing exit route",()=>{
 const s=read("./libraryBar.jsx"),menu=read("./settings.jsx");
 assert.ok(s.includes('{!PRIVATE_BUILD && (\n          <div'));
 assert.ok(s.includes('aria-label="Exit Game"'));
 assert.ok(s.includes('PRIVATE_BUILD ? <AtlasIcon name="exit" />'));
 assert.ok(s.includes("onClick={exitToMenu}"));
 assert.ok(menu.includes('className="ef-game-menu-session"'));
 assert.ok(menu.includes('{context.gameName}'));
 assert.ok(menu.includes('PRIVATE_BUILD ? <AtlasIcon name="menu" />'));
});
test("HUD shares engraved tokens without replacing gameplay routes",()=>{
 const css=read("../../erafieldFoundations.css"),time=read("./time.jsx"),dock=read("./chat.jsx");
 assert.ok(css.includes("--ef-engraved-surface:var(--ef-surface-raised)"));
 assert.ok(time.includes('<AtlasIcon name="calendar"/>'));
 assert.ok(time.includes('onClick={() => togglePanel("history")}'));
 assert.ok(dock.includes('onOpenNotifications={()=>onSetPanel("notifications")}'));
  assert.ok(dock.includes('onCloseNotifications={()=>onTogglePanel("notifications")}'));
  assert.ok(dock.includes('onOpenInstitutions={()=>onSetPanel("institutions")}'));
 assert.ok(dock.includes('dock.launchers.includes("social")'));
 assert.ok(dock.includes('"ef-engraved-dock"'));
 assert.ok(read("./MapModeSelector.jsx").includes('aria-pressed={isDiplo}'));
});
test("one country identity and existing details route",()=>{
 const s=read("./stats.jsx");assert.ok(!s.includes('className="ef-register-identity"'));
 assert.ok(s.includes('className="ef-register-details"'));
 assert.ok(s.includes("onClick={()=>openCountryPanel(flagArgs.polity)}"));
 assert.ok(s.indexOf('className="ef-register-details"')<s.indexOf('className={PRIVATE_BUILD ? "ef-register-sticky"'));
});
import {matchesTool,normalizeShortcuts,updateShortcuts} from "./worldToolsDirectory.js";
test("Game Master remains featured with an explicit draft handoff",()=>{
 const s=read("./cheats.jsx"),home=read("./WorldToolsHome.jsx");
 assert.ok(home.includes('category==="overview"||category==="gm-history"'));
 assert.ok(home.includes('startMaster(draft)'));
 assert.ok(home.includes('filter(e=>!featuredMaster||e.id!=="master-ai")'));
 assert.ok(s.includes('chooseTool("master-ai","",value)'));
 assert.ok(s.includes('tool==="master-ai"?initialRequest'));
 assert.ok(s.includes('title: PRIVATE_BUILD ? "Game Master" : "GM Console"'));
 assert.ok(!home.includes("gameplay"));
});
test("World Tools action search, bounded pin list, and deduplicated recent destinations",()=>{
 const group={title:"Section"},ids=["edit-country","forces","roll-back-turn","edit-feature","reminders","history-document","events","difficulty"];
 const find=query=>ids.filter(id=>matchesTool({id,title:"Tool",subtitle:""},group,query));
 for(const [query,id] of [["Change flag",ids[0]],["money",ids[0]],["army",ids[1]],["undo",ids[2]],["clear cities",ids[3]]])
   assert.deepEqual(find(query),[id]);
 assert.deepEqual(find("memory"),ids.slice(4,6));
 let s=normalizeShortcuts({pins:["unknown",ids[0],ids[0]],recent:"oops"},ids);
 assert.deepEqual(s,{pins:ids.slice(0,1),recent:[]});
 for(const id of ids.slice(1))s=updateShortcuts(s,id,ids,true);
 assert.deepEqual(s.pins,ids.slice(0,4));
 for(const id of [...ids,ids[0],ids[5]])s=updateShortcuts(s,id,ids);
 assert.deepEqual(s.recent,[ids[5],ids[7],ids[6]]);
});

test("engraved separators do not depend on adjacency of retained workspace nodes",()=>{
 const css=read("../../erafieldFoundations.css");
 assert.ok(css.includes(".ef-engraved-dock>button:not(:first-of-type)::before"));
 assert.ok(css.includes(".ef-engraved-dock>span>.oh-notification-dock::before"));
 assert.ok(!css.includes(".ef-engraved-dock>button+button::before"));
});
