import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {unreadNotificationItems,markNotificationItemsRead,isChatUnread,notificationPreview} from "./notificationInbox.js";
import {withoutUnseenChats} from "../../runtime/unseenEvents.js";
import {dockGeometry,dockLaunchers,DOCK_MOBILE_GAP_REM} from "./hudDock.js";
const message=(id,text,extra={})=>({id,role:"leader",speaker:"Republic of Finland",text,time:"2026-01-01",...extra});
const thread=(id,messages,extra={})=>({id,status:"open",countries:[{name:"Republic of Finland"}],messages,...extra});
test("notification center reconstructs unread threads from the existing seen baseline, not a transient toast list",()=>{
 const chats=[thread("a",[message("m1","old"),message("m2","new")]),thread("b",[message("m3","another")])];
 const seen={a:1,b:0},before=structuredClone(chats);
 const first=unreadNotificationItems(chats,seen,"save-a"),again=unreadNotificationItems(chats,seen,"save-a");
 assert.deepEqual(first,again);assert.deepEqual(first.map(x=>x.chatId),["a","b"]);
 assert.equal(first[0].preview,"new");assert.equal(first[0].readCount,2);
 assert.deepEqual(unreadNotificationItems(chats,null,"save-a"),[]);
 assert.deepEqual(unreadNotificationItems(chats,{a:2,b:0},"save-a").map(x=>x.chatId),["b"]);
 assert.deepEqual(chats,before);
});
test("mark all read advances only the displayed counts in this campaign, not later arrivals",()=>{
 const old=[thread("a",[message("1","first")]),thread("b",[message("2","second")])];
 const displayed=unreadNotificationItems(old,{},"save-a");
 const seen=markNotificationItemsRead({},[...displayed,{...displayed[0],chatId:"wrong",gameKey:"save-b"}],"save-a");
 assert.deepEqual(seen,{a:1,b:1});
 assert.equal(isChatUnread(thread("a",[...old[0].messages,message("3","later")]),seen),true);
 assert.equal(isChatUnread(old[1],seen),false);
 assert.deepEqual(markNotificationItemsRead({a:3},[displayed[0]],"save-a"),{a:3});
});
test("unrevealed event correspondence never reaches the notification projection",()=>{
 const saved=[thread("visible",[message("1","Visible"),message("2","Secret",{eventId:"hidden"})]),thread("hidden",[message("3","secret")],{linkedEventId:"hidden"})];
 const shown=withoutUnseenChats(saved,new Set(["hidden"]));
 const rows=unreadNotificationItems(shown,{},"save-a");
 assert.equal(rows.length,1);assert.equal(rows[0].preview,"Visible");
 assert.equal(rows[0].readCount,1);
 assert.equal(notificationPreview(message("4","**Bold**   "+"long ".repeat(90))).length,180);
});
test("Institutions launcher participates in shared dock width; phone dock and search fit at 320px",()=>{
 const launchers=dockLaunchers({social:true});assert.deepEqual(launchers,["chat","institutions","actions","social"]);
 for(const social of [true,false]){
  const buttons=dockLaunchers({social}).length;
  const dock=dockGeometry(buttons,DOCK_MOBILE_GAP_REM);
  const searchRight=(parseFloat(dock.besideDockLeft)+3.2+.5)*16;
  assert.ok(searchRight<=320,JSON.stringify(dock));
  assert.ok(parseFloat(dock.besideWarRoomLeft)>parseFloat(dock.besideDockLeft));
 }
});
test("actual dock, panel routing and read-state subscription use the projection",()=>{
 const src=readFileSync(new URL("./chat.jsx",import.meta.url),"utf8");
 const main=readFileSync(new URL("./main.jsx",import.meta.url),"utf8");
 const toolbar=src.slice(src.indexOf("const Toolbar ="));

 assert.doesNotMatch(src,/notificationDockTarget/);
 assert.match(src,/aria-label="Institutions" aria-pressed=\{institutionsIsOpen\}/);
 assert.match(src,/notificationContent=\{notificationContent\}/);
 assert.match(src,/oh-notification-center oh-notification-embedded/);
 assert.ok(toolbar.indexOf("<Chat ")<toolbar.indexOf("<Actions "));
 assert.ok(toolbar.indexOf("<Actions ")<toolbar.indexOf("<Social "));
 assert.match(src,/notificationCenterOpen=\{activePanel === "notifications"\}/);
 assert.match(src,/onOpenNotifications=\{\(\)=>onSetPanel\("notifications"\)\}/);
 assert.match(src,/unreadNotificationItems\(sortChatsByRecency\(open\), seen, gameKey\)/);
 assert.match(src,/withoutUnseenChats\(filterChatsVisibleToPolity\(playerChatsFor\(stored,game,world\),world,game\?\.country\), unseenEventIdsFor/);
 // A shared sibling key leaves the old Diplomacy and Institutions buttons behind on switch.
 assert.match(toolbar,/<Chat key=\{actorEpoch\}/);
 assert.ok(toolbar.includes('<Social key={PRIVATE_BUILD ? `social:${actorEpoch}` : undefined}'));
 assert.match(src,/window\.addEventListener\("oh:diplomacy-read-state", onExternalChatUpdate\)/);
 assert.match(main,/onSetPanel=\{setActiveBottomPanel\}/);
 assert.doesNotMatch(src,/setNotificationCenterOpen/);
});

test("Council unread rows route to Institutions; lifecycle rows remain Diplomacy",()=>{
 const chats=[thread("c",[message("1","Council")],{institutionId:"un"}),thread("l",[message("2","Application")],{institutionId:"un",lifecycleInstitutionId:"un",lifecycleCaseIds:["case"]}),thread("d",[message("3","Letter")])];
 assert.deepEqual(unreadNotificationItems(chats,{},"save-a").map(x=>x.workspace),["institutions","chat","chat"]);
});
