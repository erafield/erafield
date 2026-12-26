import test from "node:test";
import assert from "node:assert/strict";
import {
  getGameplayTool, withInstitutionAgenda, foldJumpTool,
  JUMP_FORWARD_SCHEMA, validateGameplayPayload,
} from "./gameplaySchemas.js";

test("default cached jump tool has no institutional agenda field", () => {
  for (const task of ["jumpForward", "autoJumpForward"]) {
    const normal = getGameplayTool(task);
    assert.ok(normal?.schema?.properties?.events);
    assert.equal("institutionAgenda" in normal.schema.properties, false);
    const offered = withInstitutionAgenda(normal);
    assert.notEqual(offered, normal);
    assert.deepEqual(offered.schema.properties.institutionAgenda, {
      ...JUMP_FORWARD_SCHEMA.properties.institutionAgenda,
      description: "One source-bound NPC Council consideration; explicitly decline if no initiative is justified.",
    });
    assert.equal(withInstitutionAgenda(offered), offered);
    assert.equal("institutionAgenda" in normal.schema.properties, false, "source tool must not be mutated");
  }
});

test("conditionally offered institution field survives folded skip tool variants", () => {
  const normal = getGameplayTool("jumpForward");
  for (const riders of [
    { board: false, agentReports: false, history: false },
    { board: true, agentReports: true, history: true },
  ]) {
    const before = foldJumpTool(normal, riders);
    assert.equal("institutionAgenda" in before.schema.properties, false);
    const offered = withInstitutionAgenda(before);
    assert.equal("institutionAgenda" in offered.schema.properties, true);
    assert.equal(offered.schema.properties.institutionAgenda.additionalProperties, false);
    assert.deepEqual(offered.schema.required, [...before.schema.required, "institutionAgenda"]);
  }
});

test("optional Council decision is checked in jump responses, but not required when no candidate exists", () => {
  const base = { events: [], stopDate: "2026-11-30", summary: "Quiet period, without new events." };
  for (const task of ["jumpForward", "autoJumpForward"]) {
    assert.equal(validateGameplayPayload(task, base).valid, true);
    assert.equal(validateGameplayPayload(task, {
      ...base, institutionAgenda: {
        institutionId: "security-council",
        sourceEventId: "incident-1",
        decision: "discuss",
        actorName: "Lithuania",
        message: "We should consult.",
      },
    }).valid, true);
    assert.equal(validateGameplayPayload(task, {
      ...base, institutionAgenda: {
        institutionId: "security-council",
        sourceEventId: "incident-1",
        decision: "self-ratify",
      },
    }).valid, false);
  }
});

test("non-jump tool cannot receive a Council initiative field", () => {
  const other = getGameplayTool("idleDiplomacy");
  assert.equal(withInstitutionAgenda(other), other);
});


test("when a Council slot is offered the sent schema asks for an explicit decision, including decline; checked omissions remain non-decisions", () => {
  const normal=getGameplayTool("jumpForward");
  const offered=withInstitutionAgenda(normal);
  assert.equal(offered.schema.required.filter(k=>k==="institutionAgenda").length,1);
  assert.equal(normal.schema.required.includes("institutionAgenda"),false);
  assert.equal(foldJumpTool(offered,{board:true,agentReports:true,history:true}).schema.required.includes("institutionAgenda"),true);
  assert.equal(validateGameplayPayload("jumpForward",{events:[],stopDate:"2026-01-15",summary:"Quiet."}).valid,true);
});


test("a declaration-only slot advertises no operational mandate, without altering the general cached tool", () => {
  const normal=getGameplayTool("jumpForward");
  const offered=withInstitutionAgenda(normal,{declaratoryOnly:true});
  assert.deepEqual(offered.schema.properties.institutionAgenda.properties.proposalType.enum,["declaration"]);
  assert.deepEqual(JUMP_FORWARD_SCHEMA.properties.institutionAgenda.properties.proposalType.enum,["declaration","operational-mandate"]);
  assert.equal("institutionAgenda" in normal.schema.properties,false);
});

test("erafield's turn decoder retains an offered discussion without inventing a missing answer", async () => {
  const { prepareJumpAnswer } = await import("./jumpAnswerPipeline.js");
  const { captureInstitutionAgendaAnswer } = await import("./institutionAgendaJump.js");
  const base = { stopDate: "2026-01-08", events: [], summary: "The Council convened." };
  const game = { round: 3, gameDate: "2026-01-01" };
  const candidate = { institutionId: "union", sourceEventId: "incident", eligibleActors: ["Westland"] };
  const institutionAgenda = { institutionId: "union", sourceEventId: "incident",
    decision: "discuss", actorName: "Westland", message: "We request an independent inquiry." };
  for (const task of ["jumpForward", "autoJumpForward"]) {
    const capture = (body) => captureInstitutionAgendaAnswer({
      candidate, game, generation: { source: "ai" }, payload: prepareJumpAnswer(task, body).payload,
    });
    assert.deepEqual(capture({ ...base, institutionAgenda }).draft?.decision, institutionAgenda);
    assert.equal(capture(base).draft, null);
  }
});
