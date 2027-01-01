/*! erafield - dated political evidence from public campaign records. AGPL-3.0-or-later. */
import { compareGameDates, diffGameDays, isCanonicalGameDate } from "./gameDates.js";
import { isPublicProject } from "./projectDisclosure.js";
import { NATIONAL_NATIVE_METRICS, validNativeReading } from "./statIndexDefinitions.js";
import { resolvePolityIdentity } from "./polityIdentity.js";

const list = value => Array.isArray(value) ? value : [];
const text = value => typeof value === "string" ? value.replace(/\s+/gu," ").trim().slice(0,130) : "";
import { isPublicPoliticalEvidence } from "./politicalVisibility.js";
export { isPublicPoliticalEvidence };
const visible = isPublicPoliticalEvidence;
const byDate = (a,b) => compareGameDates(b.date,a.date) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

function summaryOf(record) {
  const result = record.result;
  if (!result || !visible(result)) return "";
  switch (record.kind) {
    case "decision": {
      const action = {enacted:"Enacted",drafted:"Drafted",submitted:"Submitted"}[result.disposition];
      return typeof action === "string" && text(result.name) ? action+" "+text(result.name) : "";
    }
    case "confidence": {
      const motion = {"no-confidence":"No-confidence motion",confidence:"Confidence motion",investiture:"Investiture vote"}[result.act];
      if (!motion || !Number.isSafeInteger(result.yes) || !Number.isSafeInteger(result.no)) return "";
      const verdict = result.passed === true ? "passed" : result.passed === false ? "failed" : "lacked a quorum";
      return motion + " " + verdict + " (" + result.yes + " for, " + result.no + " against)";
    }
    case "formation": return ({talks:"Coalition talks opened",failed:"Negotiations ended without agreement",
      agreement:"Coalition partners reached an agreement"})[result.act] || "";
    case "campaign": return text(result.summary);
    case "government": return result.act === "caretaker" ? "A caretaker administration took office" :
      text(result.headOfGovernment?.name) ? text(result.headOfGovernment.name) + " formed a government" : "A new government took office";
    case "leadership":
    case "succession": return result.act === "resignation" ? "An officeholder resigned" : "A change of leadership took effect";
    case "coalition": return "Governing membership changed";
    case "constitution": return text(result.form) ? "New constitutional order - " + text(result.form) : "";
    case "election": return result.outcome === "held" && result.scope === "national" ?
      (result.kind === "legislative" ? "Legislative results confirmed" : "Executive election confirmed") : "";
    default: return "";
  }
}

// This is an as-of view, never another writable event log. Use one index per
// request for all speakers. No secret project, private chat, covert operation,
// strategic objective, ballot draft or narrative can supply an outcome.
export function politicalConsequenceIndex(world,through,{host="",after=""}={}) {
  const recent = when => isCanonicalGameDate(when) && compareGameDates(when,through) <= 0 &&
    (after ? compareGameDates(when,after) > 0 : diffGameDays(when,through) <= 365);
  const index = new Map(), actors = world?.politicalActors?.byPolity || {};
  if (!isCanonicalGameDate(through) || !Object.keys(actors).length) return index;
  const aliases = new Map();
  function keyOf(name) {
    if (typeof name !== "string" || !name) return "";
    if (Object.hasOwn(actors,name)) return name;
    if (!aliases.has(name)) aliases.set(name,resolvePolityIdentity(name,world,{
      allowUnknown:false,requireActive:true,allowStockBase:false,allowMapRefs:false,
    }).resolved || "");
    return aliases.get(name);
  }
  function add(owner,when,kind,id,summary,extra = {}) {
    if (!recent(when) || !id || !text(summary)) return;
    const polityKey = keyOf(owner);
    if (!polityKey || !Object.hasOwn(actors,polityKey) || world?.polityOverrides?.[polityKey]?.status === "dissolved") return;
    if (!index.has(polityKey)) index.set(polityKey,[]);
    const rows = index.get(polityKey);
    rows.push({id:kind+":"+id,polityKey,date:when,kind,summary:text(summary),...extra});
  }

  for (const row of list(world?.politicalRecords)) {
    if (row?.status !== "confirmed" || !visible(row) || !row.eventId || !recent(row.date)) continue;
    add(row.polityKey,row.date,row.kind,row.id,summaryOf(row),{eventId:row.eventId,
      ...(row.kind === "government" ? {caretaker:row.result?.act === "caretaker"} : {}),
      ...(row.kind === "confidence" && typeof row.result?.passed === "boolean" ?
        {defeated:row.result.act === "no-confidence" ? row.result.passed : !row.result.passed} : {})});
  }
  const projects = (board,owner) => {
    for (const project of list(board)) {
      if (!visible(project) || project.belief || project.believedBy || !isPublicProject(project) || project.status !== "complete" || !text(project.name)) continue;
      add(project.ownerCode || owner,project.completedAt,"project",project.id,"Completed " + text(project.name));
    }
  };
  projects(world.projects,host);
  for (const [owner,board] of Object.entries(world.seatBoards || {})) projects(board,owner);

  for (const institution of Object.values(world.institutions?.byId || {})) {
    if (!visible(institution) || !text(institution.name)) continue;
    for (const change of list(institution.membershipHistory)) {
      if (!visible(change)) continue;
      const verb = ({joined:"Joined",left:"Left",withdrawn:"Withdrew from",suspended:"Suspended from",
        expelled:"Expelled from",reinstated:"Reinstated in"})[change.action];
      if (typeof verb === "string") add(change.polity,change.date,"institution",institution.id+"/"+change.id,
        verb + " " + text(institution.name));
    }
  }
  for (const war of list(world.wars)) {
    if (!visible(war) || !text(war.title)) continue;
    const ended = war.status === "ended", pause = war.status === "ceasefire";
    const when = ended ? war.endedDate : pause ? war.lastUpdatedDate : war.startedDate;
    if (!recent(when)) continue;
    const detail = (ended ? "War ended - " : pause ? "Ceasefire - " : "At war - ") + text(war.title);
    for (const name of [...list(war.sideA),...list(war.sideB)]) add(name,when,"war",war.id,detail);
  }
  for (const spy of list(world.spies)) {
    // The existing espionage system makes only an exposed expulsion public.
    // Never pass the agent's id, notes, cover story, assets or interception.
    if (!visible(spy) || spy.identified === false || spy.status !== "exposed" || !text(spy.owner) || !text(spy.target)) continue;
    const pair = JSON.stringify([spy.target,spy.owner,spy.exposedAt]);
    add(spy.target,spy.exposedAt,"exposure",pair,"Public expulsion of an agent from " + text(spy.owner));
    add(spy.owner,spy.exposedAt,"exposure",pair,"Agent publicly expelled by " + text(spy.target));
  }
  // Match structural pressure: exact key wins. Ambiguous legacy sheets
  // cannot supply several, possibly contradictory, economic readings.
  const seriesByPolity = new Map();
  for (const [name,series] of Object.entries(world.countryStatsHistory || {})) {
    const key = keyOf(name);
    if (!key || !Object.hasOwn(actors,key) || (key !== name && Object.hasOwn(world.countryStatsHistory,key))) continue;
    seriesByPolity.set(key,seriesByPolity.has(key) ? null : series);
  }
  for (const [key,series] of seriesByPolity) {
    let latest;
    for (const row of list(series)) {
      if (!visible(row) || !recent(row.date)) continue;
      if (!latest || compareGameDates(row.date,latest.date) > 0) latest = row;
    }
    if (!latest) continue;
    const parts = [];
    for (const [metric,label] of [["gdpGrowth","GDP growth"],["inflation","inflation"],["unemployment","unemployment"]]) {
      const spec = NATIONAL_NATIVE_METRICS[metric], amount = latest[spec.path.at(-1)];
      if (validNativeReading(metric,amount))
        parts.push(label+" "+Math.round(amount*10)/10+"%");
    }
    add(key,latest.date,"economy",latest.date,parts.join(", "));
  }
  for (const [polity,rows] of index) {
    const seen = new Set();
    index.set(polity,rows.sort(byDate).filter(row => {
      if (seen.has(row.id)) return false;
      seen.add(row.id);
      return true;
    }));
  }
  return index;
}

export function politicalConsequences(world,polityKey,date) {
  return (politicalConsequenceIndex(world,date).get(polityKey) || []).slice(0,12);
}

// Structural pressure already prices war losses, intelligence-related
// diplomatic shocks and economic aggregates. Issue salience is independent
// of approval. A project does not guarantee that voters like it.
export function politicalConsequencePulses(world,{fromDate,toDate,host,directPulses={}}={}) {
  const pulses = new Map();
  if (!isCanonicalGameDate(fromDate) || !isCanonicalGameDate(toDate) || compareGameDates(fromDate,toDate) >= 0) return pulses;
  const direct = new Set();
  for (const [key,accepted] of Object.entries(directPulses)) {
    for (const signal of list(accepted)) direct.add(JSON.stringify([key,signal.issue,signal.source.date]));
  }
  for (const [polity,rows] of politicalConsequenceIndex(world,toDate,{host,after:fromDate})) {
    for (const row of rows) {
      const issue = row.kind === "project" ? "economic_intervention" :
        ["confidence","constitution","institution"].includes(row.kind) ? "reform" : "";
      if (!issue || direct.has(JSON.stringify([polity,issue,row.date]))) continue;
      const loss = row.kind === "confidence" && row.defeated === true;
      if (!pulses.has(polity)) pulses.set(polity,[]);
      pulses.get(polity).push({issue,salience:row.kind === "project" ? 3 : 6,
        strain:loss ? 6 : 0,lean:0,persistence:0.78,ageMonths:diffGameDays(row.date,toDate)/(365.2425/12),
        source:{kind:"event",id:row.eventId || row.id,date:row.date,note:row.summary}});
    }
  }
  return pulses;
}
