import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { dockLaunchers, dockGeometry } from "./hudDock.js";
const read = (path) => fs.readFileSync(new URL(path,import.meta.url),"utf8");
const shell=read("./chat.jsx");
const workspace=read("./InstitutionsWorkspace.jsx");
const css=read("./institutionDetailRedesign.css")+read("./institutionAtlas.css");
test("Institutions has a separate dock entry between Diplomacy and Actions",()=>{
 assert.deepEqual(dockLaunchers({social:true}),["chat","institutions","actions","social"]);
 assert.deepEqual(dockLaunchers({social:false}),["chat","institutions","actions"]);
 assert.notEqual(dockGeometry(4).besideDockLeft,dockGeometry(3).besideDockLeft);
 assert.ok(shell.includes('className="oh-tap ef-institutions-launcher"'));
 assert.ok(shell.includes('aria-pressed={institutionsIsOpen} onClick={onToggleInstitutions}'));
});
test("unread Council badge and its state stay in Chat, separate from ordinary diplomacy",()=>{
 const chatComponent=shell.slice(shell.indexOf("const Chat ="),shell.indexOf("const Toolbar ="));
 assert.ok(chatComponent.includes("const [notificationItems, setNotificationItems]"));
 assert.ok(chatComponent.includes('notificationItems.some(item=>item.workspace==="institutions")'));
 assert.ok(chatComponent.includes('notificationItems.some(item=>item.workspace!=="institutions")'));
 assert.ok(chatComponent.includes('className="ef-institution-unread"'));
});
test("one ChatPanel handles the independent launchers and embedded fallback",()=>{
 assert.equal(shell.split("<ChatPanel ").length-1,1);
 assert.ok(shell.includes('isOpen={anyOpen} institutionsMode={institutionsIsOpen}'));
 assert.ok(shell.includes('...(!onNavigateInstitutions ? [["institutions"'));
});
test("Council notifications resolve the exact thread before selecting a destination",()=>{
 assert.ok(shell.includes('workspace:isPrivateCouncilChat(chat)?"institutions":"chat"'));
 assert.ok(shell.includes('if(item.workspace==="institutions")onOpenInstitutions();else onOpenChat();'));
 assert.ok(shell.includes('if (!isPrivateCouncilChat(exact)) setChatReadState'));
 assert.ok(shell.includes('currentView==="institutions" ? visibleCouncilChatId'));
});
test("all detail sections use one design vocabulary and retain canonical commands",()=>{
 for(const scope of ["overview","agenda","decisions","charter","members","documents","council"])assert.ok(workspace.includes('section === "'+scope+'"'),scope);
 for(const hook of ["oh-ic-overview","ef-ia-subject","oh-ic-agenda-grid","oh-ic-decisions","oh-ic-charter","oh-ic-members","oh-ic-documents"]){
  assert.ok(workspace.includes(hook),"DOM "+hook);
  assert.ok(css.includes("."+hook),"CSS "+hook);
 }
 for(const mutation of ["commitInstitutionGovernanceCommand","commitInstitutionalPlayerProposal","commitInstitutionalPlayerVoteRequest","commitInstitutionLifecycleCommand","ensureInstitutionalChannel"])assert.ok(workspace.includes(mutation),mutation);
 assert.ok(workspace.includes('section==="agenda"?"council":section==="documents"?"charter":section'));
 assert.match(workspace,/role="tablist" aria-label="Institution sections"/);
 assert.match(workspace,/role="tab" aria-selected=\{sectionKey===key\}/);
});
test("the institution dossier follows game theme tokens and mobile/reduced-motion contracts",()=>{
 for(const token of ["--oh-ui-bg","--oh-ui-surface","--oh-ui-header","--oh-ui-raised","--oh-ui-text","--oh-ui-muted","--oh-ui-accent","--oh-ui-line","--oh-ui-hover"])assert.ok(css.includes(token),token);
 assert.match(css,/@media \(max-width:1050px\)/);
 assert.match(css,/@media \(max-width:650px\)/);
 assert.match(css,/@media \(max-width:420px\)/);
 assert.match(css,/@media \(prefers-reduced-motion: reduce\)/);
});

test("opening the institution homepage leaves Council messages unread",()=>{
 assert.ok(shell.includes('currentView!=="institutions"||!shownCouncil||heldUnreadId===visibleCouncilChatId'));
 assert.ok(shell.includes('shownChats.find(chat=>String(chat.id)===visibleCouncilChatId)'));
});
