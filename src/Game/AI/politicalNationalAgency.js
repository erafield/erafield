/*! erafield - independent foreign initiative after a political transfer. AGPL-3.0-or-later. */
import { compareGameDates, diffGameDays, isCanonicalGameDate } from "../../runtime/gameDates.js";
import { activeOn, canExercisePoliticalPower, datedPoliticalActor, list } from "../../runtime/politicalAuthority.js";
import { politicalDiplomaticAuthority } from "../../runtime/politicalDiplomaticAuthority.js";
import { visiblePoliticalObservation } from "../../runtime/politicalVisibility.js";
import { isDissolvedPolity } from "../../runtime/ownerNames.js";

const visible = (row, date) => visiblePoliticalObservation(row,date) &&
  (row.visibleTo == null || Array.isArray(row.visibleTo) && row.visibleTo.length === 0);
const text = value => typeof value === "string" ? value.trim() : "";
const name = row => text(row?.name ?? row);
const id = row => text(row?.personId || row?.id);
const samePerson = (a,b) => id(a) && id(b) ? id(a) === id(b) : !!name(a) && name(a) === name(b);
const offices = ["headOfState", "headOfGovernment"];
const compact = value => text(value).replace(/\s+/gu, " ").slice(0, 100);

// Only a party's explicit public foreign programme is safe to carry into
// shared planning. Private goals remain in that actor's own decision context.
function programmes(actor, mandate, date) {
  const gov = actor.government;
  const ids = [...new Set([...list(gov.rulingPartyIds), ...list(gov.coalitionPartyIds)])];
  const parties = list(actor.parties).filter(p => visible(p,date));
  const owners = ids.map(key => parties.filter(p => p.id === key))
    .filter(matches => matches.length === 1).map(([party]) => party)
    .filter(party => !party.residual && party.role !== "banned");
  const principals = mandate ? mandate.offices.flatMap(o => o.holders)
    .filter(h => !h.suspended && !h.territory && h.powers.includes("diplomacy"))
    : offices.map(slot => gov[slot]);
  // Blocs share an executive's programme only by a stable identity link.
  owners.push(...list(actor.powerBlocs).filter(bloc => visible(bloc,date) && visible(bloc.leader,date) &&
    id(bloc.leader) && principals.some(h => id(h) === id(bloc.leader))));
  return owners.flatMap(owner => {
    const position = list(owner.publicForeignPolicy).map(compact).find(Boolean);
    return position && name(owner) ? [compact(name(owner)) + " - " + position] : [];
  }).slice(0, 2);
}

function matchesGovernment(actor, row, mandate, date) {
  const outcome = row.result;
  if (!visible(outcome, date) || ["caretaker","resignation"].includes(outcome.act)) return false;
  const gov = actor.government;
  const membership = ["rulingPartyIds", "coalitionPartyIds"].filter(k => Array.isArray(outcome[k]));
  if (membership.some(k => outcome[k].length !== list(gov[k]).length ||
      !outcome[k].every(member => list(gov[k]).includes(member)))) return false;
  const changed = offices.filter(slot => outcome[slot]);
  if (changed.some(slot => !visible(outcome[slot], date) || !samePerson(outcome[slot], gov[slot]))) return false;
  if (membership.some(k => outcome[k].length)) return true;
  return changed.some(slot => !mandate || mandate.offices.some(o => o.slot === slot &&
    o.holders.some(h => samePerson(h, gov[slot]) && !h.territory && h.powers.includes("diplomacy"))));
}

// A legal succession can exist only in the office book. A political record
// may instead cover a coalition taking office with the same premier. Rejoin
// both to the current incumbents. Votes, claims and event prose cannot do it.
export function foreignInitiatives(world, date) {
  const out = new Map(), candidates = new Map();
  if (!isCanonicalGameDate(date)) return out;
  const note = (row, tenure = null) => {
    const key = row?.polityKey;
    if (row?.status !== "confirmed" || !visible(row,date) || !isCanonicalGameDate(row.date) ||
        !text(key) || !world?.politicalActors?.byPolity?.[key]) return;
    const age = diffGameDays(row.date, date);
    if (age == null || age < 0 || age > 90) return;
    if (!candidates.has(key)) candidates.set(key,[]);
    candidates.get(key).push({row,age,tenure});
  };
  for (const row of list(world?.politicalRecords)) {
    if (["government","leadership","succession","coalition"].includes(row?.kind) && text(row.eventId)) note(row);
  }
  const book = world?.politicalAuthority;
  if (book) {
    const current = new Map();
    for (const t of list(book.tenures)) {
      if (!activeOn(t,date) || !visible(t,date) || !visible(book.people?.[t.personId],date) ||
          t.territory || !["holder","acting","regent"].includes(t.capacity) ||
          !list(t.powers).includes("diplomacy") || /^(?:party|bloc):/.test(t.slot)) continue;
      const link = t.sourceId || (t.basis === "confirmed appointment" && t.id);
      if (link) current.set(JSON.stringify([t.polityKey,t.slot,t.from,link]),t);
    }
    for (const row of list(book.history)) {
      const link = row.sourceId || (row.kind === "appointment" && text(row.id).startsWith("authority:") && row.id.slice(10));
      const tenure = link && current.get(JSON.stringify([row.polityKey,row.slot,row.date,link]));
      if (tenure && row.status === "confirmed" && !["recognition","claim","control"].includes(row.kind)) note(row,tenure);
    }
  }
  for (const [key, rows] of candidates) {
    const actor = datedPoliticalActor(world,key,date,world.politicalActors.byPolity[key]);
    if (!visible(actor,date) || !visible(world.politicalActors.byPolity[key].government,date) ||
        isDissolvedPolity(world,key) || actor.government.status === "caretaker") continue;
    const mandate = politicalDiplomaticAuthority(world,key,date);
    if (mandate && !mandate.canNegotiate) continue;
    const current = rows.sort((a,b) => a.age - b.age).find(({row,tenure}) =>
      tenure ? canExercisePoliticalPower(world,{polityKey:key,slot:tenure.slot,personId:tenure.personId,power:"diplomacy",date})
      : matchesGovernment(actor,row,mandate,date));
    if (!current) continue;
    const {row,age} = current;
    const stated = programmes(actor,mandate,date);
    const reason = "Government change on " + row.date + ". " +
      (stated.length ? "Governing positions (public) - " + stated.join(" / ") + ". " : "") +
      "Reassess inherited terms, partners and risks. Existing commitments stand until changed.";
    // The initial opportunity fades. A fresh public agreement is evidence
    // of follow-through and ends the extra priority early.
    const action = list(world.agreements).some(a => visible(a,date) && a.status === "active" &&
      list(a.parties).includes(key) && isCanonicalGameDate(a.startedDate) &&
      compareGameDates(row.date,a.startedDate)<0 && compareGameDates(a.startedDate,date)<=0);
    if (!action) out.set(key,{date:row.date, age, reason, foreign:true, priority:age <= 14 ? 10 : age <= 30 ? 8 : 6});
  }
  return out;
}
