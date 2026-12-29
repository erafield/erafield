import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const read = (rel) => fs.readFileSync(new URL(rel, import.meta.url), "utf8");

test("Institutions uses a first-class independent workspace in the game dock", () => {
  const chat = read("./chat.jsx");
  assert.match(chat, /import InstitutionsWorkspace, \{ SmallPill as InstitutionPill \} from "\.\/InstitutionsWorkspace\.jsx"/);
  assert.match(chat, /institutionsIsOpen=\{activePanel==="institutions"\}/);
  assert.match(chat, /institutionsMode=\{institutionsIsOpen\}/);
  assert.match(chat, /currentView === "institutions"/);
  assert.match(chat, /<InstitutionsWorkspace/);
  assert.match(chat, /const openChats = allOpenChats\.filter\(chat=>!isPrivateCouncilChat\(chat\)\)/);
});

test("institution workspace restores browser, logos, governance and documents", () => {
  const source = read("./InstitutionsWorkspace.jsx");
  assert.match(source, /listInstitutionDiplomacyViews/);
  assert.match(source, /listAllInstitutionDiplomacyViews/);
  assert.match(source, /institutionLogoUrl/);
  assert.match(source, /ensureInstitutionalChannel/);
  assert.match(source, /commitInstitutionalPlayerProposal/);
  assert.match(source, /commitInstitutionalPlayerVoteRequest/);
  assert.match(source, /commitInstitutionGovernanceCommand/);
  assert.match(source, /documentsReadableBy/);
  const home = read("./InstitutionCommandCenter.jsx");
  assert.match(source, /<InstitutionCommandCenter/);
  assert.match(home, /My delegations/);
  assert.match(home, /World directory/);
  assert.match(home, /onOpenInstitution\(row\)/);
  assert.match(source, /Agenda/);
  assert.match(source, /Members/);
  assert.match(source, /Charter/);
  assert.match(source, /Decisions/);
  assert.match(source, /Documents/);
  assert.match(source, /Council/);
});

test("institution council remains on Beta one-request diplomacy with native formal authority", () => {
  const gameplay = read("../AI/gameplay.js");
  assert.match(gameplay, /const formalInstitutionPrompt = stored\.institutionId/);
  assert.match(gameplay, /partitionInstitutionChatActions/);
  assert.match(gameplay, /commitInstitutionalChatGovernanceBatch/);
  // A combined request receives only reports that every participant may see.
  assert.match(gameplay, /const readers = table\.map\(\(name\) => viewerAudience\(\[name\]\)\)/);
  assert.match(gameplay, /readers\.every\(\(reader\) => audienceSeesReport\(reader, report\) && !audienceStoleReport\(reader, report\)\)/);
  assert.match(gameplay, /\[SHARED GOVERNMENT DOCUMENTS\]/);
  assert.doesNotMatch(gameplay, /PRIVATE GOVERNMENT DOCUMENTS - COMPARTMENTALIZED/);
  assert.match(gameplay, /Do not use add_member\/remove_member in this channel/);
});

test("formal institution council channels cannot be deleted like disposable diplomacy", () => {
  const chat = read("./chat.jsx");
  assert.match(chat, /const isInstitutional = Boolean\(chat\?\.institutionId\)/);
  assert.match(chat, /isInstitutionCouncil \? null : \(\s*<div data-diplomacy-header="modern"/);
  assert.match(chat, /Institution record/);
  assert.match(chat, /Council message/);
  assert.match(chat, /Council business →/);
});


test("Diplomacy uses the restored workspace-sized shell", () => {
  const chat = read("./chat.jsx");
  assert.match(chat, /width: "min\(68rem, calc\(100vw - 1rem - var\(--oh-right-drawer-safe-offset, 0px\)\)\)"/);
  assert.match(chat, /height: "min\(50rem, calc\(100vh - 8rem\)\)"/);
  assert.doesNotMatch(chat, /width: "26\.25rem"/);
});

test("Council is a member tab and opens the persistent Council chat directly", () => {
  const source = read("./InstitutionsWorkspace.jsx");
  assert.ok(source.includes('...(selectedRow.member ? [["council", "Council"]] : [])'));
  assert.match(source, /flexWrap: "wrap"/);
  assert.match(source, /key === "council" && selectedRow\.member \? openCouncil\(\) : setSection\(key\)/);
  assert.match(source, /channelByInstitution\.get\(clean\(selectedView\.institution\.id\)\)/);
});


test("institution council has a single workspace header and an embedded conversation", () => {
  const chat = read("./chat.jsx");
  const source=read("./InstitutionsWorkspace.jsx");
  assert.doesNotMatch(chat,/InstitutionFacts|InstitutionEmblem|Review agenda →/);
  assert.match(source, /buildInstitutionDiplomacyView/);
  assert.match(source, /<Emblem institution=\{institution\}/);
  assert.match(source, /<Facts view=\{selectedView\}/);
  assert.match(source, /Action required/);
  assert.match(source, /onClick=\{showAgenda\}>‹ All Council business/);
  assert.match(chat, /Institution record/);
  assert.match(chat, /Council message/);
  assert.doesNotMatch(chat, /Speak instead/);
  assert.match(chat, /runChatActionBatch/);
  assert.match(chat, /Council business →/);
  assert.match(chat, /onInstitutionNavigate/);
});
