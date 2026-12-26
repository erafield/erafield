/*! erafield — private correspondence with an institution's public office.
 * AGPL-3.0-or-later. No Council conversation, ballot or legal authority.
 */
import { membershipGuidance } from "./institutionMembershipContext.js";
import { diffGameDays } from "./gameDates.js";
import { institutionalAgendaEventScope } from "./institutionalAgendaOpportunities.js";

const clean = value => typeof value === "string" ? value.trim() : "";
const kinds = new Set(["political_union", "security_alliance", "regional_bloc",
  "international_organization", "economic_union"]);
export const hasInstitutionOffice = institution => Boolean(clean(institution?.id)
  && clean(institution.name) && institution.status === "active" && kinds.has(institution.kind));
export const MAX_LETTER = 4000;

const validText = (text, max) => clean(text) && text.length <= max;
export const validExchange = row => validText(row?.question, MAX_LETTER)
  && validText(row?.reply, 6000) && clean(row.date) && diffGameDays(row.date, row.date) === 0;
const same = (a, b) => clean(a).toLowerCase() === clean(b).toLowerCase();

export function correspondenceFor(world, institutionId, player) {
  if (!player || !institutionId) return [];
  const all = world?.institutionCorrespondence;
  if (all === undefined) return [];
  if (!Array.isArray(all)) return null;
  const matching = all.filter(t => t?.institutionId === institutionId && same(t.owner, player));
  if (!matching.length) return [];
  const rows = matching[0].exchanges;
  if (matching.length !== 1 || !Array.isArray(rows) || !rows.every(validExchange)) return null;
  return rows;
}

// Allowlist every field. The model sees only this mailbox and visible public
// evidence, even when the sender is also a member with access to Council.
export function officeRecord({world, game, events, unseen, institutionId, player}) {
  const office = world.institutions?.byId?.[institutionId];
  if (!hasInstitutionOffice(office) || office.id !== institutionId || !clean(player)
      || !same(game.country, player)) throw new Error("This diplomatic office is unavailable.");
  const history = correspondenceFor(world, institutionId, player);
  if (!history) throw new Error("Could not read this correspondence.");
  const current = (office.members || []).find(m => same(m.polity, player));
  const identity = office.charter?.lifecycle?.identity;
  const entries = values => Array.isArray(values) ? values.slice(0, 5).map(v => clean(v).slice(0, 160)).filter(Boolean) : [];
  const terms = membershipGuidance(office, { office: true, actors: [player] });
  const recent = [];
  for (let i = events.length - 1; i >= 0 && recent.length < 6; --i) {
    const e = events[i];
    const age = diffGameDays(e?.date, game.gameDate);
    if (age === null || age < 0 || age > 60 || unseen.has(e.id)
        || !institutionalAgendaEventScope(e, office, world)) continue;
    recent.push({date:e.date, title:clean(e.title).slice(0,240), summary:clean(e.description).slice(0,500)});
  }
  return {
    date: game.gameDate, sender: game.country, senderStatus: current?.status || "non-member",
    office: {id: office.id, name: office.name, kind: office.kind,
      politicalCharacter: clean(identity?.politicalCharacter).slice(0, 500),
      geographicScope: entries(identity?.geographicScope),
      primaryThreats: entries(identity?.primaryThreatModel),
      ...(terms ? { publicMembershipTerms: terms } : {}),
      purpose: (office.charter?.lifecycle?.purpose || []).slice(0,6).map(s => clean(s).slice(0,200))},
    recent, count:history.length,
    previous:history.slice(-6).map(({date, question, reply}) => ({date, question, reply})),
  };
}

export function recordExchange(world, record, question, reply) {
  const exchange = {date: record.date, question, reply};
  if (!validExchange(exchange)) throw new Error("The diplomatic exchange is incomplete.");
  const institutionId = record.office.id, owner = record.sender;
  const previous = correspondenceFor(world, institutionId, owner);
  if (!previous || previous.length !== record.count) throw new Error("Correspondence changed. Reopen the conversation.");
  const thread = {owner, institutionId, exchanges:[...previous, exchange]};
  const all = world.institutionCorrespondence || [];
  const rest = all.filter(t => !(t?.institutionId === institutionId && same(t.owner, owner)));
  return {...world, institutionCorrespondence:[...rest, thread]};
}
