import test from "node:test";
import assert from "node:assert/strict";
import { sampleBallot } from "./institutionSampleBallot.js";
import { institutionAuthoringDraft, upsertScenarioInstitution } from "../../runtime/institutionAuthoring.js";
import { normalizeInstitutions, normalizeInstitutionVotingRule } from "../../runtime/institutions.js";
import { applyInstitutionLifecycleCommandCore } from "../../runtime/institutionLifecycleCore.js";
import { institutionLogoUrl } from "../../runtime/institutionLogos.js";

function fixture() {
  const draft = institutionAuthoringDraft();
  draft.name = "Baltic Maritime Council";
  draft.membersText = "Latvia\nEstonia\nLithuania\nFinland";
  draft.memberEdits = [{polity:"Finland",status:"suspended"}];
  draft.charter.votingRule = normalizeInstitutionVotingRule({
    type:"weighted",quorum:1,threshold:.6,eligibleStatuses:["member"],
    weightsByPolity:{Latvia:4,Estonia:3,Lithuania:3},vetoPolities:["Latvia"],
  });
  const result = upsertScenarioInstitution({},draft);
  assert.equal(result.error,"");
  return result.institution;
}
test("a sample ballot applies the charter's strict weighted threshold and excludes suspended members",()=>{
  const institution = fixture(), prior = structuredClone(institution);
  const six = sampleBallot(institution,new Map([["Latvia","no"]]));
  assert.equal(six.tally.yesWeight,6);
  assert.equal(six.total,10);
  assert.equal(six.rows.length,3);
  assert.equal(six.tally.status,"failed");
  assert.equal(sampleBallot(institution,new Map([["Estonia","no"]])).tally.status,"passed");
  assert.deepEqual(institution,prior);
});
test("sample votes enforce veto rights, quorum and missing-rule handling",()=>{
  const institution = fixture();
  assert.equal(sampleBallot(institution,new Map([["Latvia","veto"]])).tally.status,"vetoed");
  assert.equal(sampleBallot(institution,new Map([["Estonia","veto"]])).tally.veto,0);
  assert.equal(sampleBallot(institution,new Map([["Estonia","absent"]])).tally.quorumMet,false);
  assert.equal(sampleBallot({}),null);
  assert.equal(sampleBallot({...institution,members:[]}),null);
});
test("a founding logo survives canonical reload without a registry entry or automatic membership",()=>{
  const logoUrl="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=";
  const result=applyInstitutionLifecycleCommandCore({
    playerCountry:"Latvia",date:"2026-01-01",command:{type:"found",name:"Maritime Council",logoUrl,invitees:["Estonia"]},
  });
  const world = JSON.parse(JSON.stringify(result.world));
  const saved = normalizeInstitutions(world.institutions,world).byId[result.institution.id];
  assert.equal(institutionLogoUrl(saved),logoUrl);
  assert.deepEqual(saved.members.map(m=>m.polity),["Latvia"]);
  assert.equal(saved.status,"provisional");
});
