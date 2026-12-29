import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { normalizeGameplayPayload, validateGameplayPayload } from "./gameplaySchemas.js";

const read = (rel) => fs.readFileSync(new URL(rel, import.meta.url), "utf8");

test("idle diplomacy schema carries an optional shared-institution route", () => {
  const normalized = normalizeGameplayPayload("idleDiplomacy", {
    chat: {
      countries: ["Republic of Lithuania"],
      title: "Baltic cyber coordination",
      openingMessage: "Vilnius proposes we review our joint cyber posture.",
      speaker: "Republic of Lithuania",
    },
    chatInstitutionId: "baltic-union",
    unitOps: [],
    sighting: null,
  });
  assert.equal(validateGameplayPayload("idleDiplomacy", normalized).valid, true);
  assert.equal(normalized.chatInstitutionId, "baltic-union");
});

test("private idle notes cannot be republished to Council or silently rerouted into Contacts", () => {
  const gameplay = read("./gameplay.js");
  const start = gameplay.indexOf("export const maybeSendIdleDiplomacy =");
  assert.ok(start > 0);
  const pulse = gameplay.slice(start, gameplay.indexOf("\n};", start));
  assert.doesNotMatch(pulse, /buildIdleInstitutionRoutingContext|commitInstitutionalDiplomaticReply/);
  const guard = pulse.indexOf("if (normalizeString(payload.chatInstitutionId))");
  assert.ok(guard > 0 && guard < pulse.indexOf("await buildGeneratedChat("));
  assert.match(pulse.slice(guard, pulse.indexOf("await buildGeneratedChat(")), /return null;/);
  // Collective speech still has its own native scheduler and commit path.
  assert.match(gameplay, /selectInstitutionCouncilWork\(/);
  assert.match(gameplay, /await commitInstitutionalChatGovernanceBatch\(/);
  const routing = read("./institutionIdleRouting.js");
  assert.match(routing, /This only routes conversation; it creates NO proposal, ballot, membership change, or legal outcome/i);
});
