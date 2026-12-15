// Focused public Workshop and account language coverage. Whole-pack quality is independent.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {SHIPPED_PACK_LANGUAGES} from "./i18n.js";
const read=p=>JSON.parse(fs.readFileSync(new URL("../../public/lang/"+p,import.meta.url),"utf8"));
const keys=[
 "Browse Workshop",
 "My Workshop",
 "Saved scenarios",
 "Search scenarios",
 "Search scenarios...",
 "No matching scenarios",
 "No published scenarios yet",
 "Try another search or category.",
 "Workshop discovery",
 "Creator studio",
 "View scenario",
 "Rate this scenario",
 "Install scenario",
 "Save scenario",
 "Version history",
 "Account",
 "Username",
 "Save changes",
 "Stay signed in",
 "Forget this device",
 "Sign out",
 "Sign in",
 "Profile",
 "Security details",
 "Reconnecting...",
 "Username updated.",
 "Browse scenarios. No account needed.",
 "Online scenarios aren't available.",
 "Publishing isn't available yet",
 "Online downloads aren't available yet.",
 "Signing in...",
 "Signing out...",
 "Refresh details",
 "Please sign in again.",
 "Account details",
 "Check account",
 "Your local scenarios remain available."
];
test("core Workshop and account controls have nonempty entries in all shipped language packs",()=>{
 const catalog=new Set(read("catalog-en.json"));for(const key of keys)assert.ok(catalog.has(key),key);
 for(const lang of SHIPPED_PACK_LANGUAGES){const pack=read(lang+".json");for(const key of keys)assert.ok(typeof pack[key]==="string"&&pack[key].trim(),lang+": "+key);}
});

test("account and Workshop usernames, written reviews and moderation evidence are verbatim presentation",()=>{
 const ui=p=>fs.readFileSync(new URL("../Game/GameUI/"+p,import.meta.url),"utf8");
 const account=ui("ErafieldCommunityPanel.jsx");assert.ok(account.includes("data-no-translate={displayName?true:undefined}")&&account.includes("data-no-translate={signedIn&&displayName?true:undefined}"));
 for(const p of ["ErafieldCommunityDiscovery.jsx","ErafieldWorkshopLifecycle.jsx"]){assert.match(ui(p),/<bdi data-no-translate>\{row.creatorUsername\}<\/bdi>/);}
 for(const p of ["ErafieldWorkshopReviews.jsx","ErafieldWorkshopLifecycle.jsx"]){assert.match(ui(p),/data-no-translate>\{item.authorUsername\}/);assert.match(ui(p),/data-no-translate>\{item.body\}/);}
 assert.match(ui("ErafieldWorkshopLifecycle.jsx"),/data-no-translate>\{item.reviewBody\}/);
});
