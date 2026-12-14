import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const read=p=>readFileSync(new URL(p,import.meta.url),"utf8");
test("modeless body-level account dialog sits above full-screen library and below its editor",()=>{
 const menu=read("../src/Game/GameUI/libraryBar.jsx"),css=read("../src/Game/GameUI/erafieldCommunity.css"),component=read("../src/Game/GameUI/ErafieldCommunityPanel.jsx");
 const menuLayer=Number(menu.match(/className="oh-main-menu"[\s\S]{0,600}?zIndex:\s*(\d+)/)?.[1]);
 const accountLayer=Number(css.match(/\.ef-atlas-account-dialog\.ef-account-modeless\{[^}]*z-index:(\d+)/)?.[1]);
 assert.match(menu,/zIndex:\s*10048/);assert.ok(menuLayer<accountLayer&&accountLayer<10048);
 assert.match(component,/account\?createPortal\(content,document\.body\):content/);
 assert.match(component,/if\(account\)dialog\.show\(\);else dialog\.showModal\(\)/);
});
