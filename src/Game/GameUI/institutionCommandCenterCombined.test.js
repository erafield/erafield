import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";

const read = (name) => fs.readFileSync(new URL(name, import.meta.url), "utf8");
const workspace=read("./InstitutionsWorkspace.jsx");
const command=read("./InstitutionCommandCenter.jsx");
const shell=read("./chat.jsx");
const css=read("./institutionCommandCenter.css");
const layoutCss=read("./institutionsWorkspace.css");
const briefing=read("./institutionCommandBriefing.js");

test("Living Institutions command center is truly mounted in current Beta workspace", () => {
  assert.match(workspace,/import InstitutionCommandCenter from "\.\/InstitutionCommandCenter\.jsx"/);
  assert.match(workspace,/view=\{homeView\} onViewChange=\{setHomeView\}/);
  assert.match(workspace,/<InstitutionCommandCenter/);
  assert.match(command,/data-institution-command-center="true"/);
  assert.match(command,/Your briefing/);
  assert.match(command,/On your desk/);
  assert.match(command,/World activity/);
  assert.match(command,/Your delegation network/);
  assert.match(command,/World directory/);
  assert.match(command,/My delegations/);
  assert.match(command, /onOpenIssue\(item\.institutionId, item\.destination \|\| "agenda", item\.issueRef\)/);
  assert.match(workspace, /onOpenIssue=\{\(institutionId, destination, issueRef\) => \{\s*setSelectedIssue\(\{ institutionId, issueRef \}\);\s*setSelectedId\(institutionId\);\s*setSection\(destination==="agenda"&&issueRef\?\.startsWith\("proposal:"\)\?"council":destination\);\s*setError\(""\);/);
  assert.match(workspace, /key==="council"&&agendaCount>0/);
  assert.match(workspace, /issueRef:"proposal:"\+entry.proposalId/);
  assert.match(workspace, /setSection\(entry.destination==="agenda"\?"council":entry.destination\)/);
  assert.match(workspace, /<InstitutionQueue topics=\{topics\}/);
  assert.match(workspace,/onOpenVote=\{openVotingAttention\}/);
});
test("institution navigation separates totals from translated labels and keeps zero visible", () => {
  const atlas = read("./InstitutionAtlas.jsx");
  assert.ok(command.includes('["briefing", "Briefing", null]'));
  assert.ok(command.includes('{label}{count !== null && <span className="oh-ic-nav-count">&nbsp;({count})</span>}'));
  assert.ok(atlas.includes("World directory<small> ({allRows.length})</small>"));
  assert.ok(atlas.includes('"My delegations"}<small> ({world?allRows.length:rows.length})</small>'));
});
test("existing Diplomacy ChatPanel state, live Council, multiplayer turn guards and navigation are preserved", () => {
  assert.match(shell,/currentView === "institutions"/);
  assert.match(shell,/currentView==="chats" && activeChat && !isPrivateCouncilChat/);
  assert.match(shell,/onAdoptResult=\{adoptInstitutionalResult\}/);
  assert.match(shell,/onRequestCouncilTurn=\{runInstitutionCouncilTurn\}/);
  assert.match(workspace,/useSyncExternalStore\(subscribeSharedGameRole, sharedRequestsHeld/);
  assert.match(workspace,/ensureInstitutionalChannel/);
  assert.match(workspace,/commitInstitutionalPlayerProposal/);
  assert.match(workspace,/commitInstitutionalPlayerVoteRequest/);
  assert.match(workspace,/buildPublicInstitutionDiplomacyView/);
  assert.doesNotMatch(command,/ensureInstitutionalChannel|commitInstitutionGovernanceCommand|commitInstitutionalPlayerProposal/);
});
test("the Council workspace gets wide theme-responsive geometry without resizing ordinary diplomacy", () => {
  assert.ok(shell.includes('institutionsMode?"82":"68"'));
  assert.ok(shell.includes('min(58rem, ${ATLAS_WORKSPACE_MAX_HEIGHT}'));
  assert.ok(shell.includes('height: "min(50rem, calc(100vh - 8rem))"'));
  assert.ok(shell.includes('var(--oh-right-drawer-safe-offset, 0px)'));
  assert.ok(shell.includes('workspaceKey=institutionsMode?"institutions":"diplomacy"'));
  assert.match(css,/var\(--oh-ui-bg/);
  assert.match(css,/var\(--oh-ui-accent/);
  assert.match(css,/var\(--oh-ui-header/);
  assert.match(layoutCss,/@media \(max-width: 650px\)/);
  assert.match(css,/@media \(max-width: 420px\)/);
});
test("briefing only draws member sources and public-world pulse, not private Council transcripts", () => {
  assert.match(workspace,/buildInstitutionCommandBriefing\(\{/);
  assert.match(workspace,/allRows, memberRows, votingAttention, pendingLifecycleCases: playerLifecycleCases, playerCountry/);
  assert.match(briefing,/const readable = list\(memberRows\)/);
  assert.match(briefing,/const worldPulse = list\(allRows\)\.map\(\(row\) => publicPulse\(row, gameDate\)\)/);
  assert.match(command,/Non-member Council messages remain private/);
  assert.doesNotMatch(briefing,/channel\.messages|messages:\s*list/);
  assert.doesNotMatch(command,/without Latvia being required to act/);
});
