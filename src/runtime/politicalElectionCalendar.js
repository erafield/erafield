/*! erafield (campaign election calendar) - AGPL-3.0-or-later (see LICENSE). */
import { compareGameDates as compare, isCanonicalGameDate as date } from "./gameDates.js";
import {
  electionObligationOf, normalizeElectionSchedule, validateElectionChangeShape, validateElectionScheduleChange,
} from "./electionSchedule.js";
import { resolveScriptedPolityIdentity } from "./polityIdentity.js";
import { isPublicPoliticalEvidence as visible } from "./politicalVisibility.js";
import { readingWorld, lookedUp } from "./worldLookups.js";

const list = value => Array.isArray(value) ? value : [];
const text = value => typeof value === "string" ? value.trim() : "";
const key = row => JSON.stringify([row.polityKey, row.id]);
const ordered = (a, b) => compare(a.latestDate, b.latestDate) || compare(a.earliestDate, b.earliestDate)
  || (key(a) < key(b) ? -1 : key(a) === key(b) ? 0 : 1);
const validRange = (start, end) => date(start) && date(end) && compare(start, end) <= 0;
const typed = ({kind, earliestDate, latestDate}) => ({status:"scheduled", kind, earliestDate, latestDate});

// The old government field keeps its exact native id. Two simultaneous votes
// of one kind can additionally be distinguished by an authored contest id.
// A new window gets a new identity even after a postponement or snap call.
const contest = (row, polityKey = text(row?.polityKey)) => {
  if (!polityKey || !row || !validRange(row.earliestDate, row.latestDate)) return null;
  if (row.status !== undefined && !["scheduled","partial","open-window","deadline","overdue"].includes(row.status)) return null;
  const window = electionObligationOf({nextElection:typed(row)});
  if (!window) return null;
  const scope = row.scope ?? "national";
  if (!["national","regional","local"].includes(scope)) return null;
  const contestId = text(row.contestId);
  if (row.contestId !== undefined && (!contestId || contestId.length > 120)) return null;
  const id = scope === "national" && !contestId ? window.id : window.id + ":" + JSON.stringify([scope,contestId]);
  if (row.id !== undefined && row.id !== id) return null;
  return {
    ...window, id, polityKey, scope, ...(contestId ? {contestId} : {}),
    ...(row.primary === true ? {primary:true} : {}),
    ...(row.precision === "month" || row.precision === "year" ? {precision:row.precision} : {}),
    status: ["partial","open-window","deadline","overdue"].includes(row.status) ? row.status : "scheduled",
    ...(row.rules && typeof row.rules === "object" && !Array.isArray(row.rules) ? {rules:structuredClone(row.rules)} : {}),
  };
};

// Resolve authored supplemental contests with the same scoped identity as
// the planner, including on the first turn before a calendar is persisted.
export const supplementalElectionWindows = (government, polityKey) =>
  list(government?.electionCalendar).map(row => contest({...row,primary:false},polityKey)).filter(Boolean);

export const normalizeElectionCalendar = value => {
  const pending = new Map(), records = new Map();
  for (const entry of list(value?.records)) {
    if (!visible(entry) || !text(entry?.id) || !text(entry.polityKey) || !date(entry.date)
      || !["confirmed","partial"].includes(entry.status)) continue;
    if (entry.status === "confirmed" && (!["held","deferred","suspended","superseded"].includes(entry.outcome)
      || !text(entry.reason) || !normalizeElectionSchedule(entry.nextElection))) continue;
    // A replay of a partial count must never reopen a closed contest.
    const previous = records.get(key(entry));
    if (previous?.status === "confirmed" || (previous?.winnerId && entry.status !== "confirmed")) continue;
    records.set(key(entry), structuredClone(entry));
  }
  for (const item of list(value?.pending)) {
    const row = contest(item);
    if (!row || records.get(key(row))?.status === "confirmed") continue;
    pending.set(key(row), row);
  }
  return {pending:[...pending.values()].sort(ordered), records:[...records.values()]};
};

// Calendar planning is independent of the model's attention budget. Include
// future windows in storage so a short Intervene prefix can be replayed.
const collect = (world, calendar) => readingWorld(world, () => {
  const windows = new Map();
  const closed = new Set(calendar.records.filter(row => row.status === "confirmed").map(key));
  const add = row => {
    if (row && !closed.has(key(row))) windows.set(key(row), row);
  };
  for (const item of calendar.pending) {
    if (!item.primary) add(contest(item, resolveScriptedPolityIdentity(world, item.polityKey)));
  }
  for (const [name,actor] of Object.entries(world?.politicalActors?.byPolity ?? {})) {
    const polityKey = resolveScriptedPolityIdentity(world, name);
    if (!polityKey) continue;
    const government = actor?.government;
    for (const extra of supplementalElectionWindows(government,polityKey)) add(extra);
    const current = electionObligationOf(government);
    if (current) add(contest({...current,primary:true,rules:government.electionRules}, polityKey));
  }
  return windows;
});

const timing = (row, start, end) => compare(row.earliestDate,end) > 0 ? "scheduled"
  : compare(row.latestDate,start) <= 0 ? "overdue" : compare(row.latestDate,end) <= 0 ? "deadline" : "open-window";

// A simulation and its independent legal check read the same opening
// world synchronously. Never carry the index across a write, yield or turn.
const calendarIndex = world => lookedUp(world,calendarIndex,()=>{
  const calendar = normalizeElectionCalendar(world?.politicalElectionCalendar);
  const partial = new Map(calendar.records.filter(row => row.status === "partial").map(row => [key(row),row]));
  const windows = [...collect(world,calendar).values()];
  return {partial,windows};
});

export const planPoliticalElections = (world, {originDate, targetDate, polityKey} = {}) => {
  if (!validRange(originDate,targetDate)) return [];
  const {partial,windows} = calendarIndex(world);
  return windows.filter(row => (polityKey == null || row.polityKey === polityKey) && compare(row.earliestDate,targetDate) <= 0)
    .map(row => ({...row,status:timing(row,originDate,targetDate),...(partial.has(key(row)) ? {partial:partial.get(key(row))} : {})}))
    .sort(ordered);
};

// The runtime owns one national chamber per polity. A separate executive
// ballot on the same day is independent. Two competing chamber assignments
// need an explicit resolution rather than whichever event was applied last.
export function competingChamberBallot(world,windows,row,heldDate) {
  const other = item => item.polityKey === row.polityKey && item.id !== row.id
    && item.scope === "national" && item.kind === "legislative";
  if (windows.some(item => other(item) && item.latestDate === heldDate)) return true;
  return list(world.politicalElectionCalendar?.records).some(item => item && other(item)
    && item.status === "confirmed" && item.outcome === "held" && (item.heldDate ?? item.date) === heldDate);
}

// Validate primary and additional windows with the same transition rules.
// Map a secondary id to the native window only after the scoped lookup.
export const electionChangeError = (row, resolution, nextElection, eventDate) => {
  if (row.id !== resolution?.id) return "Election id mismatch.";
  const government = {nextElection:typed(row)};
  const operation = {patch:{nextElection}, electionResolution:{...resolution,id:electionObligationOf(government).id}};
  return validateElectionChangeShape(operation) || validateElectionScheduleChange(government, operation, {strictLegacy:true,eventDate});
};

const committedChanges = event => {
  const changes = [];
  for (const operation of list(event?.impacts?.politicalActorOps)) {
    if (operation?.op !== "set-government") continue;
    let args;
    try { args = JSON.parse(operation.argsJson); } catch { continue; }
    if (args?.electionResolution) changes.push({...args.electionResolution,polityKey:operation.polityKey,nextElection:args.patch?.nextElection});
  }
  return changes;
};

// Call after native application with only accepted events and the world at
// the start of this segment. An interrupted advance rebuilds this projection
// from that origin and the committed prefix, never from the longer preview.
export const advanceElectionCalendar = (world, events, {originDate,targetDate,originWorld = world} = {}) => {
  if (!validRange(originDate,targetDate)) return world;
  const calendar = normalizeElectionCalendar(originWorld?.politicalElectionCalendar);
  const windows = collect(originWorld,calendar);
  const primaryAfter = new Set([...collect(world,{pending:[],records:[]}).values()]
    .filter(row => row.primary).map(key));
  const records = new Map(calendar.records.map(row => [key(row),row]));
  for (const event of list(events)) {
    if (!visible(event) || ["draft","proposed","rejected"].includes(event.status) ||
        !validRange(originDate,event?.date) || compare(event.date,targetDate) > 0) continue;
    const changes = committedChanges(event);
    const outcomes = list(event.politicalOutcomes).filter(item => item?.kind === "election" && visible(item) && visible(item.result)
      && ["confirmed","partial"].includes(item.status) && item.result?.status === item.status);
    const process = (result, native) => {
      const polityKey = resolveScriptedPolityIdentity(originWorld,result.polityKey);
      const identity = key({polityKey,id:result.id});
      const row = windows.get(identity);
      if (!row || records.get(identity)?.status === "confirmed") return;
      if (row.kind !== "unspecified" && row.kind !== result.kind) return;
      if (result.scope !== undefined && result.scope !== row.scope) return;
      if (result.status === "partial") {
        const previous = records.get(identity);
        if (previous?.winnerId || previous?.districtVotes || (previous?.finalists && !result.winnerId)) return;
        if (compare(event.date,row.earliestDate) >= 0) {
          records.set(identity,{...structuredClone(result),polityKey,date:event.date});
        }
        return;
      }
      const {id,kind,outcome,reason,nextElection} = result;
      // A refused set-government operation can survive in an old event's
      // payload. An unchanged primary schedule proves it did not commit.
      if (row.primary && (!native || primaryAfter.has(identity))) return;
      if (electionChangeError(row,{id,kind,outcome,reason},nextElection,event.date)) return;
      if (outcome === "held" && compare(event.date,row.earliestDate) < 0) return;
      windows.delete(identity);
      records.set(identity,{...structuredClone(result),polityKey,status:"confirmed",date:event.date});
      const successor = normalizeElectionSchedule(nextElection);
      if (successor.status === "scheduled") {
        const next = contest({...successor,primary:row.primary,scope:row.scope,contestId:row.contestId,rules:row.rules},polityKey);
        if (next && records.get(key(next))?.status !== "confirmed") windows.set(key(next),next);
      }
    };
    for (const {result,polityKey} of outcomes) {
      if (result.date !== event.date || (polityKey !== undefined && polityKey !== result.polityKey)) continue;
      const native = changes.some(change => key(change) === key(result) && change.outcome === result.outcome
        && change.kind === result.kind && change.reason === result.reason
        && JSON.stringify(normalizeElectionSchedule(change.nextElection)) === JSON.stringify(normalizeElectionSchedule(result.nextElection)));
      process(result,native);
    }
    // Existing generated and authored events can carry only a native
    // resolution. A prose claim, a poll or a failed operation has no authority.
    for (const change of changes) process(change,true);
  }
  const normalized = normalizeElectionCalendar({pending:[...windows.values()],records:[...records.values()]});
  const pending = [...collect(world,normalized).values()].sort(ordered).map(row => ({
    ...row,status:records.get(key(row))?.status === "partial" ? "partial" : timing(row,originDate,targetDate),
  }));
  return {...world,politicalElectionCalendar:{pending,records:normalized.records}};
};
