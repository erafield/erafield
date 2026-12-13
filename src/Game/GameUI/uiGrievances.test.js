import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const read=p=>readFileSync(new URL(p,import.meta.url),"utf8");
test("private Advisor and Country share the desktop dock dimensions without removing the mobile icon",()=>{
 const main=read("./main.jsx"),other=read("./other.jsx");
 assert.ok(main.includes('width: isMobile ? "3.2rem" : PRIVATE_BUILD ? "min(12rem, 26vw)" : "4rem"'));
 assert.ok(other.includes('width: PRIVATE_BUILD ? "min(12rem, 26vw)" : "4rem"'));
 assert.ok(main.includes('PRIVATE_BUILD && !isMobile && <span className="ef-advisor-dock-label">Advisor'));
 assert.ok(main.includes("aria-expanded={isAdvisorOpen}"));
});
test("private quick menu removes redundant shortcuts but keeps native access and permissions",()=>{
 const s=read("./settings.jsx"),menu=s.slice(s.indexOf("    if (PRIVATE_BUILD) {\n        panelContent = <div className="),s.indexOf(' else if (activeQuickTab === "game")'));
 assert.ok(menu.length>0);
 for(const label of ["Game Settings","Model Workbench","Task routing","Campaign Lore","World Tools","AI debug console","Help & about"])assert.ok(menu.includes(label),label);
 for(const label of ["Game Management","Events / Timeline","onOpenEvents","onOpenGameManagement"])assert.ok(!menu.includes(label),label);
 assert.ok(menu.includes('typeof onOpenCheats === "function"'));
 assert.ok(menu.includes('typeof onOpenCampaignLore === "function"'));
 assert.ok(read("./main.jsx").includes("onOpenCheats={sharedRole ? undefined"));
 assert.ok(read("./libraryBar.jsx").includes("onClick={exitToMenu}"));
 assert.ok(read("./time.jsx").includes('onClick={() => togglePanel("history")}>'));
 assert.ok(s.includes('forGame?"Game Settings":"Application Settings"'));
});
