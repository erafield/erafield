/*! erafield - political identity at the boundary between proposed and canonical changes. */
import { nameKey } from "../../server/nameKey.js";
import {
  getPoliticalProfileKey, normalizeOfficeholder, politicalPartyMatches, politicalPowerBlocMatches,
} from "./politicalActors.js";

const text = value => typeof value === "string" ? value.trim() : "";
const list = value => Array.isArray(value) ? value : [];
const labels = row => [row?.name, row?.nameNative, row?.shortName, row?.shortNameNative, ...list(row?.aliases)];
const matches = (row, key) => Boolean(key && labels(row).some(label => nameKey(label) === key));

// The display lookup can fall back to a stock country. A mutation requires
// an exact actor key or a unique name in this campaign, including renames.
function identityCandidate(world, token) {
  const roster = world?.politicalActors?.byPolity ?? {};
  const reference = text(token);
  if (!reference) return null;
  if (Object.hasOwn(roster, reference)) return { polityKey: reference, actor: roster[reference] };
  const key = nameKey(reference);
  const hits = Object.entries(roster).filter(([id, actor]) =>
    (key && (nameKey(id) === key || nameKey(actor.polityKey) === key))
    || matches(actor, key) || matches(world.polityOverrides?.[id], key));
  if (hits.length !== 1) return hits.length ? { ambiguous: true } : null;
  const [polityKey, actor] = hits[0];
  const resolved = getPoliticalProfileKey(world, reference);
  return resolved && resolved !== polityKey ? { ambiguous: true } : { polityKey, actor };
}

export function resolvePoliticalIdentity(world, token) {
  const match = identityCandidate(world, token);
  return match?.ambiguous ? null : match;
}

export function politicalIdentityConflict(world, token) {
  return identityCandidate(world, token)?.ambiguous === true;
}

export function politicalMember(actor, reference, kind = "party") {
  const lookup = kind === "bloc" ? politicalPowerBlocMatches : politicalPartyMatches;
  const hits = lookup(actor, text(reference));
  return hits.length === 1 ? hits[0] : null;
}

// A duplicate create can be a harmless reference. Every identifier must
// already resolve to the same party, and a create with facts is never a
// substitute for an update. A new, genuinely distinct party stays a create.
export function classifyPartyCreation(actor, party) {
  const fields = ["id", "name", "nameNative", "shortName", "shortNameNative", "abbreviation", "abbrNative"];
  const identifiers = fields.filter(field => Object.hasOwn(party ?? {}, field)).map(field => party[field]);
  const refs = [...identifiers, ...list(party?.aliases)];
  const hits = refs.map(ref => politicalPartyMatches(actor, text(ref)));
  if (!hits.some(rows => rows.length)) return { status: "new" };
  const id = hits[0][0]?.id;
  if (!id || hits.some(rows => rows.length !== 1 || rows[0].id !== id)
    || (party.id !== undefined && party.id !== id)
    || (party.aliases !== undefined && !Array.isArray(party.aliases))
    || Object.keys(party).some(field => field !== "aliases" && !fields.includes(field))) {
    return { status: "conflict", reason: "Party creation conflicts with the existing roster. Use a unique id and a separate update for new facts." };
  }
  return { status: "reuse", partyId: id };
}

const person = value => typeof value === "string" ? { name: value } : value;

// Match within a polity, across offices and faction leaderships. Do not
// transfer a title or a tenure date between two roles of the same person.
export function politicalOfficeholder(actor, input) {
  const proposed = person(input);
  const key = nameKey(text(proposed?.name));
  const suppliedId = text(proposed?.id);
  if (!key || (proposed.id !== undefined && !suppliedId) || proposed.scope && proposed.scope !== "national") return null;
  const people = [actor.leader, actor.government?.headOfState, actor.government?.headOfGovernment,
    ...list(actor.parties).map(row => row.leader), ...list(actor.powerBlocs).map(row => row.leader)]
    .filter(Boolean).map(person);
  const named = people.filter(row => matches(row, key));
  const knownIds = new Set(named.map(row => row.id).filter(Boolean));
  const identified = suppliedId && people.find(row => row.id === suppliedId);
  if (identified && !named.some(row => row.id === suppliedId)) return null;
  if (!identified && (knownIds.size > 1 || (suppliedId && knownIds.size))) return null;
  const id = suppliedId || [...knownIds][0] || "person-" + key;
  if (people.some(row => row.id === id) && !knownIds.has(id)) return null;
  const existing = identified || named.find(row => row.id === id) || named[0];
  return normalizeOfficeholder({
    id, name: existing?.name || proposed.name, title: text(proposed.title),
    nameNative: existing?.nameNative, aliases: existing?.aliases,
  });
}
