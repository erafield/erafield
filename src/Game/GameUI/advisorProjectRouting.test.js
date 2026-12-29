import test from "node:test";
import assert from "node:assert/strict";
import { canAdvisorApplyProjectOps, applyAdvisorProjectProposal } from "./advisorProjectRouting.js";
import { ADVISOR_RECIPIENT_TYPES, CHIEF_ADVISOR_THREAD } from "../../runtime/advisorThreads.js";

import { advanceProjectsInWorld, applyProjectOpsToWorld, normalizeWorldState } from "../../runtime/gameState.js";
import {
  militaryProjectTargets, describeProjectStatTargets, projectStatSheetOf,
} from "../../runtime/projectEngine.js";
import { projectEffectsRule } from "../AI/projectsDirective.js";
import { reviewProjectPlanCandidate } from "../AI/projectPlanReview.js";

const minister = { id: "advisor-contact-1", role: "advisor-contact", name: "Marina", title: "Prime Minister", recipientType: ADVISOR_RECIPIENT_TYPES.MINISTER, archived: false };
const project = (id, name, updatedAt = "old", status = "active") => ({ id, name, updatedAt, status });

test("only Chief and active matching minister thread may apply Projects", () => {
  assert.equal(canAdvisorApplyProjectOps(CHIEF_ADVISOR_THREAD, null), true);
  assert.equal(canAdvisorApplyProjectOps(minister.id, minister), true);
  assert.equal(canAdvisorApplyProjectOps("someone-else", minister), false);
  assert.equal(canAdvisorApplyProjectOps(minister.id, { ...minister, archived: true }), false);
  for (const recipientType of [
    ADVISOR_RECIPIENT_TYPES.CIVILIAN,
    ADVISOR_RECIPIENT_TYPES.FOREIGN_OFFICIAL,
    ADVISOR_RECIPIENT_TYPES.OTHER_CHARACTER,
  ]) {
    assert.equal(canAdvisorApplyProjectOps(minister.id, { ...minister, recipientType }), false);
  }
  assert.equal(canAdvisorApplyProjectOps("unrecognized", null), false);
});

const makeHarness = (initial = { projects: [], flags: { version: "current" } }) => {
  let world = initial;
  let writes = 0;
  let queued = Promise.resolve();
  return {
    get world() { return world; },
    get writes() { return writes; },
    mutateWorldState: (mutate) => {
      const call = queued.then(async () => {
        const next = await mutate(world);
        if (next) { world = next; writes++; }
      });
      queued = call.catch(() => {});
      return call;
    },
    applyProjectOpsToWorld: ({ ops, world: current }) => ({
      deferredProjectIds: [],
      world: {
        ...current,
        projects: [...current.projects, ...ops.map((o) => project(o.id, o.name))],
      },
    }),
  };
};

test("a new minister Project writes once inside the canonical world queue", async () => {
  const h = makeHarness();
  const result = await applyAdvisorProjectProposal({
    proposal: [{ id: "p1", name: "Fiscal stabilization" }],
    gameDate: "2028-04-01",
    round: 5,
    ...h,
    mutateWorldState: h.mutateWorldState,
  });
  assert.deepEqual(result, [{ change: "opened", title: "Fiscal stabilization" }]);
  assert.equal(h.writes, 1);
  assert.equal(h.world.projects[0].id, "p1");
  assert.deepEqual(h.world.flags, { version: "current" });
});

test("two replies cannot overwrite each other's Projects or concurrent world changes", async () => {
  const h = makeHarness();
  await Promise.all([
    applyAdvisorProjectProposal({ proposal: [{ id: "one", name: "One" }], ...h, mutateWorldState: h.mutateWorldState }),
    applyAdvisorProjectProposal({ proposal: [{ id: "two", name: "Two" }], ...h, mutateWorldState: h.mutateWorldState }),
  ]);
  assert.equal(h.writes, 2);
  assert.deepEqual(h.world.projects.map((p) => p.id), ["one", "two"]);
});

test("existing Project updates and completion receipts reflect actual applied state", async () => {
  const h = makeHarness({ projects: [project("p1", "Old")], flags: {} });
  const summary = await applyAdvisorProjectProposal({
    proposal: [{ id: "p1", name: "New" }],
    mutateWorldState: h.mutateWorldState,
    applyProjectOpsToWorld: ({ world }) => ({
      deferredProjectIds: [],
      world: { ...world, projects: [project("p1", "New", "later")] },
    }),
  });
  assert.deepEqual(summary, [{ change: "updated", title: "New" }]);
  assert.equal(h.writes, 1);
  assert.equal(h.world.projects[0].name, "New");
});

test("a project the advisor calls off reports closed, and the advisor writes through the door as itself", async () => {
  const h = makeHarness({ projects: [project("p1", "Unification")], flags: {} });
  let actor = "";
  const result = await applyAdvisorProjectProposal({
    proposal: [{ op: "cancel", name: "Unification" }],
    mutateWorldState: h.mutateWorldState,
    applyProjectOpsToWorld: ({ world, actor: who }) => {
      actor = who;
      return { world: { ...world, projects: [project("p1", "Unification", "later", "cancelled")] } };
    },
  });
  assert.equal(actor, "ai");
  assert.deepEqual(result, [{ change: "closed", title: "Unification" }]);
  assert.equal(h.writes, 1);
});

test("empty/no-op Projects do not write world; storage failure is not falsely acknowledged", async () => {
  const h = makeHarness();
  assert.equal(await applyAdvisorProjectProposal({ proposal: null, ...h }), null);
  assert.equal(await applyAdvisorProjectProposal({
    proposal: [{ op: "update", id: "missing" }],
    mutateWorldState: h.mutateWorldState,
    applyProjectOpsToWorld: ({ world }) => ({ deferredProjectIds: [], world }),
  }), null);
  assert.equal(h.writes, 0);
  await assert.rejects(applyAdvisorProjectProposal({
    proposal: [{ name: "Will fail" }],
    mutateWorldState: async () => { throw Error("world write rejected"); },
    applyProjectOpsToWorld: () => { throw Error("Unexpected planning"); },
  }), /world write rejected/);
});

test("invalid advisor plan is refused intact while distinct valid named work is submitted natively", async () => {
  const proposal = [
    {op:"create", name:"Industry", plan:{durationDays:180, monthlyCost:10, effects:[{type:"stat",stat:"customStats.invented",change:5}]}},
    {op:"update", name:"Housing", lastUpdate:"Construction continues"},
  ];
  const { projectStatTargetIssue } = await import("../../runtime/projectEngine.js");
  const { normalizeStatSheetDefinition } = await import("../../runtime/statIndexDefinitions.js");
  const definition = normalizeStatSheetDefinition({version:2,sections:[{key:"economy",label:"Economy",stats:[{key:"known",label:"Known",kind:"index",min:0,max:100}]}]});
  assert.match(projectStatTargetIssue(proposal[0].plan, definition), /independently authored/);
  const h = makeHarness({projects:[project("housing", "Housing")]});
  const refused = [];
  let applied;
  const result = await applyAdvisorProjectProposal({
    proposal, ...h, mutateWorldState:h.mutateWorldState, loadStatDefinition:async()=>definition,
    onPlanRefused:issue=>refused.push(issue),
    applyProjectOpsToWorld:({ops,world})=>{
      applied = ops;
      return {world:{...world,projects:[{...world.projects[0],updatedAt:"new",lastUpdate:ops[0].lastUpdate}]}};
    },
  });
  assert.deepEqual(applied,[proposal[1]]);
  assert.deepEqual(result,[{change:"updated",title:"Housing"}]);
  assert.match(refused[0], /Industry: Project statistic invented/);
  assert.equal(h.writes,1);
  assert.equal(proposal[0].plan.effects[0].stat,"customStats.invented");
  await assert.rejects(applyAdvisorProjectProposal({
    proposal:[proposal[0], {op:"update",name:"industry",lastUpdate:"dependent"}],
    ...h,mutateWorldState:h.mutateWorldState,loadStatDefinition:async()=>definition,onPlanRefused:()=>{},
  }), /independently authored/);
  assert.equal(h.writes,1);
});

test("over-capacity advisor replacement fails before distinct-name partition or any board mutation", async () => {
  const h = makeHarness({projects:[project("old","First Programme")],flags:{intact:true}});
  const before = structuredClone(h.world);
  const proposal = [
    {op:"cancel",name:"First Programme"},
    {op:"create",name:"Grand Programme",plan:{durationDays:540,monthlyCost:930000000,effects:Array.from({length:10},(_,i)=>({type:"relation",country:"Partner "+i,change:1}))}},
  ];
  await assert.rejects(applyAdvisorProjectProposal({proposal,...h,mutateWorldState:h.mutateWorldState,onPlanRefused:()=>{}}), /completion effects.*8/i);
  assert.equal(h.writes,0);
  assert.deepEqual(h.world,before);
  const {applyAdvisorGroupProjectBatch}=await import("./advisorProjectRouting.js");
  await assert.rejects(applyAdvisorGroupProjectBatch({entries:[{speakerId:"a",proposal:[proposal[0]]},{speakerId:"b",proposal:[proposal[1]]}],...h,mutateWorldState:h.mutateWorldState}), /completion effects.*8/i);
  assert.equal(h.writes,0);
  assert.deepEqual(h.world,before);
});

const owner = "France", date = "2026-01-01";
const readiness = { type: "stat", stat: "military.readiness", change: 2 };
const quality = { ...readiness, stat: "military.quality" };
const programme = (name, effect = readiness) => ({
  op: "create", name, summary: "Train the reserve", kind: "project", secrecy: "restricted",
  plan: { durationDays: 180, monthlyCost: 1e6, effects: [effect] },
});
const domestic = (military = {}) => normalizeWorldState({
  polityOverrides: { France: { name: owner, status: "active", military } },
  countryStats: { France: { military: { quality: 40 }, population: { total: 1e6 }, economy: { gdp: 1.2e12 } } },
});
const route = (h, proposal, refused = []) => applyAdvisorProjectProposal({
  proposal, playerCountry: owner, gameDate: date, round: 1, mutateWorldState: h.mutateWorldState,
  applyProjectOpsToWorld, onPlanRefused: issue => refused.push(issue),
});

test("an unassessed readiness benefit defers the entire plan, preserving the goal and independent work", async () => {
  const h = makeHarness(domestic());
  const first = programme("Reserve");
  first.plan.effects.push({ type: "relation", country: "Spain", change: 1 });
  const proposal = [first, programme("Academy", quality)];
  const snapshot = structuredClone(proposal), refused = [];
  const result = await route(h, proposal, refused);
  assert.deepEqual(proposal, snapshot);
  assert.deepEqual(result, [
    { change: "opened", title: "Reserve", readinessDeferred: true },
    { change: "opened", title: "Academy" },
  ]);
  assert.deepEqual(refused, []);
  assert.equal(h.writes, 1);
  const loaded = normalizeWorldState(JSON.parse(JSON.stringify(h.world)));
  const [goal, funded] = loaded.projects;
  assert.equal(goal.status, "planning");
  assert.equal(goal.summary, first.summary);
  assert.equal(goal.secrecy, "restricted");
  assert.ok(!goal.plan);
  assert.equal(funded.status, "active");
  const tick = advanceProjectsInWorld({ baseWorld: loaded, world: loaded, fromDate: date, toDate: "2026-02-01", host: owner, round: 2 });
  const waiting = tick.world.projects.find(project => project.id === goal.id);
  assert.equal(waiting.spent, 0);
  assert.equal(waiting.progress, 0);
  assert.ok(tick.world.projects.find(project => project.id === funded.id).spent > 0);
  const context = { world: loaded, owner };
  assert.throws(() => reviewProjectPlanCandidate(first.plan, context), /assessed target baseline/);
  const plan = reviewProjectPlanCandidate(programme("Reserve", quality).plan, context);
  const approved = applyProjectOpsToWorld({
    actor: "player", date, playerCountry: owner, world: loaded, reviewedPlan: true,
    ops: [{ op: "update", projectId: goal.id, patch: { plan: { ...plan, plannedAt: date } } }],
  });
  assert.equal(approved.world.projects.length, 2);
  assert.equal(approved.world.projects[0].id, goal.id);
  assert.equal(approved.world.projects[0].status, "active");
  assert.deepEqual(approved.world.projects[0].plan.effects, [quality]);
  assert.equal(projectStatSheetOf(approved.world, owner).military.readiness, undefined);
});

test("military project targets admit native and inherited zero without inventing an unknown rating", async () => {
  const definition = { version: 2, sections: [{ key: "national", label: "National", stats: [
    { key: "forces", label: "Readiness", kind: "index", nativeMetric: "militaryReadiness" },
  ] }] };
  const missing = projectStatSheetOf(domestic(), owner);
  assert.deepEqual(militaryProjectTargets(missing), ["quality"]);
  assert.match(projectEffectsRule(militaryProjectTargets(missing)), /military\.<quality>/);
  assert.match(projectEffectsRule(militaryProjectTargets(missing)), /Military readiness is unassessed/);
  assert.doesNotMatch(projectEffectsRule(militaryProjectTargets(null)), /military\.</);
  assert.match(describeProjectStatTargets(definition, missing), /unassessed/);
  for (const inherited of [true, false]) {
    const world = domestic({ readiness: inherited ? 0 : 80 });
    if (!inherited) world.countryStats.France.military.readiness = 0;
    const h = makeHarness(world);
    const sheet = projectStatSheetOf(world, owner);
    assert.equal(sheet.military.readiness, 0);
    assert.match(projectEffectsRule(militaryProjectTargets(sheet)), /military\.<quality\|readiness>/);
    assert.match(describeProjectStatTargets(definition, sheet), /Readiness: military\.readiness/);
    assert.deepEqual(await route(h, [programme("Assess")]), [{ change: "opened", title: "Assess" }]);
    assert.deepEqual(h.world.projects[0].plan.effects, [readiness]);
  }
});

test("deferment respects foreign targets, ongoing yields, active work, and dependent batches", async () => {
  const world = domestic({ readiness: 55 });
  const h = makeHarness(world);
  const recurring = programme("Recurring", quality);
  Object.assign(recurring.plan, { ongoing: true, yields: [{ ...readiness, country: "Spain", change: 0.1 }] });
  await route(h, [recurring]);
  assert.equal(h.world.projects[0].status, "planning");
  assert.ok(!h.world.projects[0].plan);
  const pending = makeHarness(domestic());
  await route(pending, [programme("School", quality)]);
  const before = structuredClone(pending.world);
  for (const op of [
    { op: "cancel", name: "School" }, { op: "update", name: "School", funding: "low" },
    { op: "update", name: "reserve", lastUpdate: "Linked" }, { op: "update", id: "p", name: "School" },
  ]) await assert.rejects(route(pending, [op, programme("Reserve")]), /assessed target baseline/);
  const refused = [];
  assert.equal(await route(pending, [programme("School")], refused), null);
  const reviewed = programme("Planned");
  reviewed.plan.plannedAt = date;
  assert.equal(await route(pending, [reviewed], refused), null);
  const spoofed = { ...programme("Spoofed"), ownerCode: "Spain" };
  assert.equal(await route(pending, [spoofed], refused), null);
  assert.equal(refused.length, 3);
  assert.deepEqual(pending.world, before);
  assert.equal(pending.writes, 1);
});
