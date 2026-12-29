/*! erafield | Player-approved military reforms. AGPL-3.0-or-later (see LICENSE). */
import { activeMilitaryModifiers, normalizeMilitaryModifierChanges, normalizeMilitaryModifiers, withMilitaryModifier } from "./militaryModifiers.js";
import { compareGameDates, isCanonicalGameDate } from "./gameDates.js";
import { CAPACITY_MOST, expectedFinish, isBelief, OPEN_ENGINE_STATUSES, PROJECT_BENEFIT_VERSION, tickProjects } from "./projectEngine.js";
import { buildOwnerAliasMap, createOwnerResolver } from "./ownerNames.js";

const rows = value => Array.isArray(value) ? value : [];
const dateOf = value => typeof value === "string" && isCanonicalGameDate(value) ? value : "";

// Bind the exact activation, including its authored terms. A second occurrence
// of the same condition is a new problem requiring its own authorisation.
function binding(condition, startDate) {
    const { id, owner, name, remedy, icon, effects, durationDays, activation, instance } = condition;
    return { id, owner, name, remedy, icon, effects, durationDays, activation, instance, startDate,
        ...(condition.until ? { until: condition.until } : {}) };
}

export function savedMilitaryReform(value) {
    if (!value || !dateOf(value.startDate) || typeof value.instance !== "string"
        || !value.instance.startsWith(value.id + "@") || value.instance.length > 300) return null;
    const [condition] = normalizeMilitaryModifiers([value]);
    if (!condition?.remedy) return null;
    const result = binding({ ...condition, instance: value.instance, until: dateOf(value.until) }, value.startDate);
    if (value.result === "removed" || value.result === "lapsed") result.result = value.result;
    return result;
}

const matches = (a, b) => JSON.stringify(a) === JSON.stringify(b);

export function openMilitaryReforms(world, country) {
    return new Map(rows(world?.projects).filter(project => project?.militaryReform?.owner === country
        && project.ownerCode === country && OPEN_ENGINE_STATUSES.includes(project.status) && !isBelief(project))
        .map(project => [project.militaryReform.instance, project]));
}

export function availableMilitaryReforms(world, owner, date, startDate) {
    if (!world?.warSettings?.militaryModifiers?.length || !owner) return [];
    const start = dateOf(world.militaryModifierStartDate) || dateOf(startDate);
    if (!start) return [];
    const country = createOwnerResolver(buildOwnerAliasMap(world.polityOverrides))(owner) || owner;
    const undertaking = openMilitaryReforms(world, country);
    return activeMilitaryModifiers(world, country, date, start)
        .filter(item => item.remedy && !undertaking.has(item.instance))
        .map(item => binding(item, start));
}

export function reviewedMilitaryReform(world, owner, date, startDate, request) {
    const saved = savedMilitaryReform(request);
    const active = saved && availableMilitaryReforms(world, owner, date, startDate).find(item => matches(saved, item));
    if (!active) throw new Error("This military reform has changed, expired or already started. Review a new plan.");
    return active;
}

// Expiry is exclusive. Use the best ordinary funding, productive capacity
// and full budget share. A future event breakthrough is never guaranteed.
export function reformExpiresTooSoon(reform, plan) {
    if (!dateOf(reform?.until) || !dateOf(plan?.plannedAt)) return false;
    const earliest = expectedFinish({ plan, funding: "high" }, { from: plan.plannedAt, capacity: CAPACITY_MOST });
    return Boolean(earliest && compareGameDates(earliest, reform.until) >= 0);
}

// A reform is a dedicated fixed-term project. The planner supplies a price,
// duration and milestones. It cannot grant other benefits in the same plan.
export function checkMilitaryReformPlan(plan) {
    if (!plan || plan.ongoing || rows(plan.effects).length || rows(plan.yields).length || plan.legacy) {
        throw new Error("A military reform must be a one-time project with no other benefits.");
    }
}

// Read the saved approval from the funded board, never an effect in the
// outcome payload. Require the exact completion produced by the native tick.
export function isReformCompletion(project, outcome, owner) {
    return Boolean(project?.militaryReform && !project.militaryReform.result && !isBelief(project)
        && project.plan?.benefitVersion === PROJECT_BENEFIT_VERSION && !project.plan.ongoing
        && project.status === "complete" && project.progress === 100 && !project.effectsAppliedAt
        && project.ownerCode === owner && owner === project.militaryReform.owner
        && outcome?.type === "complete" && dateOf(outcome.date) && outcome.date === project.completedAt
        && dateOf(project.plan.plannedAt) && compareGameDates(outcome.date, project.plan.plannedAt) > 0
        && outcome.owner === owner && project.id && project.id === outcome.projectId);
}

export function completeMilitaryReform(world, project, outcome, owner) {
    if (!isReformCompletion(project, outcome, owner)) return world;
    const approval = savedMilitaryReform(project.militaryReform);
    if (!approval) return world;
    const { id, instance, startDate } = approval;
    const current = activeMilitaryModifiers(world, owner, outcome.date, startDate).find(item => item.id === id);
    if (!current || !matches(approval, binding(current, startDate))) return world;
    // Scripted receipts for the whole skip have already been bound. A later
    // removal or recurrence must neither delay this completion nor let its
    // original approval remove the next instance. Validate at the completion
    // date, then retain every later receipt in the same relative order.
    const history = normalizeMilitaryModifierChanges(world.militaryModifierChanges);
    const through = history.filter(entry => !(entry.owner === owner && entry.id === id
        && entry.ref.startsWith("scripted:") && compareGameDates(entry.date, outcome.date) > 0));
    const basis = through.length === history.length ? world : { ...world, militaryModifierChanges: through };
    const removal = {
        owner, id, op: "remove", date: outcome.date, startDate, instance, ref: "reform:" + project.id + ":" + project.plan.plannedAt,
    };
    const changed = withMilitaryModifier(basis, removal);
    if (changed === basis) throw new Error("The completed military reform could not be recorded.");
    if (basis === world) return changed;
    const merged = normalizeMilitaryModifierChanges([...history, removal]);
    if (merged.length !== history.length + 1) throw new Error("The military reform history is full.");
    return { ...changed, militaryModifierChanges: merged };
}

// The battle simulation reads this shadow history before the turn settles
// the same board. No spending, projects or permanent records change here.
export function militaryProjectForecast(world, { fromDate, toDate, host = "", round = 0 } = {}) {
    const projects = rows(world?.projects);
    if (!projects.some(row => row?.militaryReform && OPEN_ENGINE_STATUSES.includes(row.status))) return world;
    const tick = tickProjects({ projects, world, fromDate, toDate, host, round });
    const byId = new Map(tick.projects.filter(row => row?.militaryReform).map(row => [row.id, row]));
    let projected = world;
    for (const outcome of tick.outcomes) {
        const project = byId.get(outcome.projectId);
        if (project) projected = completeMilitaryReform(projected, project, outcome, outcome.owner);
    }
    return projected;
}
