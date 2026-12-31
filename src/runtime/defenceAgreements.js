/*! erafield | Bilateral military commitments, consent and dated authorization. AGPL-3.0-or-later. */
import { diffGameDays, isCanonicalGameDate } from "./gameDates.js";
import { MAX_VOLUNTEER_LIMIT, volunteerLimitOf } from "./warfareLimits.js";
import { MAX_WAR_SIDE_MEMBERS, warPolityKey } from "./warRecord.js";

const rows = v => Array.isArray(v) ? v : [];
const key = value => typeof value === "string" ? warPolityKey(value) : "";
const contains = (list, country) => rows(list).some(member => key(member) === key(country));
const flags = ["guarantee", "transit", "air", "naval", "strikes", "passage", "liftBlockade"];
const fields = new Set([...flags, "posting", "volunteers", "warId"]);
export const MAX_POSTING = 64;
export const DEFENCE_TYPES = ["military_cooperation", "military_access", "guarantee"];
const count = (n, max) => Number.isSafeInteger(n) && n >= 0 && n <= max;

// A missing permission is never inferred from the title, a narrative line, an
// alliance or a unit's current position. Reject the entire grant on bad data.
export function normalizeDefence(raw, world) {
  const grant = readDefenceTerms(raw);
  return grant?.volunteers > volunteerLimitOf(world) ? null : grant;
}

// A saved treaty or a proposed draft may be read before the scenario is
// available. Preserve its exact terms here and check them against the
// world's limit before signing and each time any right is exercised.
export function readDefenceTerms(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)
    || Object.keys(raw).some(k => !fields.has(k))) return null;
  const terms = {};
  for (const k of flags) {
    if (!Object.hasOwn(raw, k)) continue;
    if (typeof raw[k] !== "boolean") return null;
    if (raw[k]) terms[k] = true;
  }
  for (const [k, max] of [["posting", MAX_POSTING], ["volunteers", MAX_VOLUNTEER_LIMIT]]) {
    if (!Object.hasOwn(raw, k)) continue;
    if (!count(raw[k], max)) return null;
    if (raw[k]) terms[k] = raw[k];
  }
  if (Object.hasOwn(raw, "warId") && typeof raw.warId !== "string") return null;
  const warId = raw.warId?.trim() || "";
  if (warId.length > 200 || /[\p{Cc}|~]/u.test(warId) || Boolean(warId) !== Boolean(terms.volunteers)) return null;
  if (warId) terms.warId = warId;
  if (terms.strikes && !terms.air) return null;
  return Object.keys(terms).length ? terms : null;
}

export const atOdds = (world, a, b) => rows(world?.wars).some(w => w?.status !== "ended" &&
  ((contains(w?.sideA, a) && contains(w?.sideB, b)) || (contains(w?.sideA, b) && contains(w?.sideB, a))));

function volunteerWar(world, sender, host, warId) {
  const wars = rows(world?.wars);
  const target = wars.find(w => w?.id === warId && w.status === "active"
    && (contains(w.sideA, host) || contains(w.sideB, host)));
  if (!target) return null;
  // All fronts of one conflict share a neutrality requirement. Someone
  // fighting on A-C cannot become a volunteer on A-B or B-C.
  const involved = wars.some(w => w?.status !== "ended" &&
    (w?.id === warId || (target.conflict?.id && w?.conflict?.id === target.conflict.id)) &&
    (contains(w.sideA, sender) || contains(w.sideB, sender)));
  return involved ? null : target;
}

const position = (war, host) => contains(war.sideA, host) ? 0 : contains(war.sideB, host) ? 1 : -1;
export function compatibleVolunteerHosts(world, war, host, otherId, otherHost) {
  const side = position(war,host);
  if (side < 0) return false;
  if (otherId === war.id) return position(war,otherHost) === side;
  if (!war.conflict?.id) return true;
  const other = rows(world.wars).find(w=>w?.id===otherId);
  if (other?.conflict?.id !== war.conflict.id) return true;
  const faction = war.conflict.pair?.[side];
  return Number.isInteger(faction) && faction === other.conflict.pair?.[position(other,otherHost)];
}

export function defenceError(world, { type, parties, effects } = {}) {
  const grant = readDefenceTerms(effects?.defence);
  if (!grant || !DEFENCE_TYPES.includes(type) || rows(parties).length !== 2 ||
      !key(parties[0]) || !key(parties[1]) || key(parties[0]) === key(parties[1])) return "defence-invalid";
  const [sender, host] = parties;
  if (type === "guarantee" && !grant.guarantee) return "defence-invalid";
  if (atOdds(world, sender, host) && Object.keys(grant).some(k => k !== "passage" && k !== "liftBlockade")) return "at-war";
  if (grant.volunteers) {
    if (grant.volunteers > volunteerLimitOf(world)) return "volunteer-limit";
    const war = volunteerWar(world, sender, host, grant.warId);
    if (!war) return "defence-war";
    if (war.conflict?.id && rows(world.agreements).some(a => {
      if (!inForce(a) || key(a.parties[0]) !== key(sender)) return false;
      const other = normalizeDefence(a.effects?.defence, world);
      return other?.volunteers && volunteerWar(world,sender,a.parties[1],other.warId)
        && !compatibleVolunteerHosts(world,war,host,other.warId,a.parties[1]);
    })) return "volunteer-side";
    const current = defenceRights(world, sender, host);
    if (current.volunteers && current.warId !== grant.warId) return "defence-war";
  }
  return "";
}

function inForce(agreement, date) {
  if (agreement?.status !== "active" || rows(agreement.parties).length !== 2 || agreement.brokenBy
    || (agreement.type && !DEFENCE_TYPES.includes(agreement.type))) return false;
  const start = agreement.startedDate;
  if (agreement.type === "guarantee" && ((agreement.guarantor && key(agreement.guarantor) !== key(agreement.parties[0]))
    || (agreement.beneficiary && key(agreement.beneficiary) !== key(agreement.parties[1])))) return false;
  if (agreement.type === "military_access" && ((agreement.grantee && key(agreement.grantee) !== key(agreement.parties[0]))
    || (agreement.grantor && key(agreement.grantor) !== key(agreement.parties[1])))) return false;
  if (!date) return true;
  if (!isCanonicalGameDate(date)) return false;
  if (start) {
    const age = diffGameDays(start, date);
    if (age === null || age < 0 || (agreement.effects?.months > 0 && age >= agreement.effects.months * 30)) return false;
  }
  if (agreement.endedDate && !(diffGameDays(date, agreement.endedDate) > 0)) return false;
  return true;
}

const empty = () => ({ posting: false, divisions: 0, volunteers: 0, warId: "",
  guarantee: false, transit: false, air: false, airAgreementId: "", naval: false, strikes: false, passage: false, liftBlockade: false });

// A fresh view at the point of use. Two treaties can grant different rights,
// but re-signing a quantity never adds to it. Opponents may still negotiate
// relief at sea without gaining permission to station forces on each other's soil.
export function defenceRights(world, sender, host, date = "") {
  const result = empty(), from = key(sender), to = key(host);
  if (!from || !to || from === to) return result;
  for (const a of rows(world?.agreements)) {
    if (!a?.effects?.defence || !inForce(a, date) || key(a.parties[0]) !== from || key(a.parties[1]) !== to) continue;
    const grant = normalizeDefence(a.effects.defence, world);
    if (!grant || (a.type === "guarantee" && !grant.guarantee)) continue;
    if (grant.passage) result.passage = true;
    if (grant.liftBlockade) result.liftBlockade = true;
    if (atOdds(world, sender, host)) continue;
    if (grant.air && (!result.air || (grant.strikes && !result.strikes))) result.airAgreementId = String(a.id || "");
    for (const k of flags) if (grant[k]) result[k] = true;
    if (grant.posting) {
      result.posting = true;
      result.divisions = Math.max(result.divisions, grant.posting);
    }
    if (grant.volunteers && (!result.warId || grant.warId === result.warId) && volunteerWar(world, sender, host, grant.warId)) {
      result.volunteers = Math.max(result.volunteers, grant.volunteers);
      result.warId = grant.warId;
    }
  }
  return result;
}

// Evaluate only the original victim (the same convention as callsForTurn).
// No secondary calls, retroactive entry, offensive trigger or double membership.
// Legacy guarantees retain their existing call-to-arms behavior.
export function guaranteedDefenders(world, attackers, defenders, date) {
  if (!rows(attackers).length || !rows(defenders).length || !isCanonicalGameDate(date)) return defenders;
  const host = defenders[0], joined = [];
  for (const a of rows(world?.agreements)) {
    if (!a?.effects?.defence?.guarantee || key(a.parties?.[1]) !== key(host)) continue;
    const sender = a.parties[0];
    if (contains(attackers, sender) || contains(defenders, sender) || contains(joined, sender)) continue;
    if (!defenceRights(world, sender, host, date).guarantee) continue;
    if (attackers.some(other => defenceRights(world, sender, other, date).guarantee)) continue;
    joined.push(sender);
  }
  return joined.length ? [...defenders, ...joined.sort()].slice(0, MAX_WAR_SIDE_MEMBERS) : defenders;
}

// A local comparison token, never supplied by a model. A delayed response may
// not supersede a newer offer, signature, termination or military commitment.
export function treatyReplyState(world, a, b) {
  const pair = list => contains(list, a) && contains(list, b);
  return JSON.stringify([
    rows(world?.treatyOffers).filter(t => pair([t.from, t.to])).map(t => [t.id, t.status, t.answeredRound]),
    rows(world?.agreements).filter(t => pair(t.parties)).map(t => [t.id, t.status, t.updatedRound, t.effects?.defence]),
  ]);
}
