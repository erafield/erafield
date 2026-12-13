/*! Open Historia — older Modern Day copies take the common country names © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// "right now in modern day countries go by the kingdom of spain or the french
// republic, rename all these countries by their more common names in the
// scenario template and for modern day so they are spain and france. leave the
// us's name as it is tho" (the owner, 2026-11-09).
//
// The built-in Modern Day has called its countries by their common names since
// content revision 2 (2026-09-18: "Spain", formerly "Kingdom of Spain"). The
// revision reached the built-in itself, but not the worlds that already held the
// old names: the campaigns started on it (each keeps its own world), and the
// copy kept when the player had edited the built-in (modern-day-edited). Those
// still say "Kingdom of Spain", while the colours a game reads from its scenario
// may be keyed "Spain" — and a country whose key the colours do not hold is
// drawn in no colour of its own.
//
// This brings such a world across, once: every polity keyed by a name the
// built-in seed lists as a common-named country's former name is re-keyed to the
// common name through the ordinary rename (polityRename.js), so its regions,
// claims, relations, units, the player's own country, chats, actions, colours
// and flags follow it, and the old name stays a former name the AI and old text
// still resolve. The table is the seed's own (commonNameRenames below), never a
// word list kept here.
//
// Only a world that took the old names from the built-in is touched: one on the
// hand-drawn map ("fault-lines-2014-v1") before revision 2, or one without a map
// stamp that belongs to a kept copy of Modern Day. A world made at revision 2 or
// later, or on the current map (which never had the formal names), already
// started on the common names, so a formal name in it is one the story gave a
// country, and it stays. Every other scenario keeps its names: a community
// scenario may call a country by its formal name on purpose.
//
// Shared by both stores (server/libraryStore.js, src/runtime/web/libraryStore.js),
// so no node or src/ imports, like ownerMigration.js and polityRename.js.
import {
  findPolityKey,
  renamePolityInActions,
  renamePolityInChats,
  renamePolityInColors,
  renamePolityInFlags,
  renamePolityInGame,
  renamePolityInWorld,
  samePolityName,
} from "./polityRename.js";

// The world's marker: set once the world has been brought across, so a formal
// name the story gives a country later is never undone.
export const COMMON_NAMES_SCHEMA = 1;

// Historical compatibility only. Extracted using commonNameRenames
// from Open-Historia/open-historia 71eed099c56226bf5d9a2a74b552773723cb922d
// server/seed/default/world.json (blob 42f3150fcbf85ea0e4c0e0f78852e211961d5eeb).
// Never derive this one-time migration from a later authored map.
export const LEGACY_COMMON_NAME_RENAMES = Object.freeze([
  Object.freeze(["Russian Federation","Russia"]),
  Object.freeze(["People's Republic of China","China"]),
  Object.freeze(["Republic of Korea","South Korea"]),
  Object.freeze(["Republic of Nauru","Nauru"]),
  Object.freeze(["Republic of the Marshall Islands","Marshall Islands"]),
  Object.freeze(["Republic of Indonesia","Indonesia"]),
  Object.freeze(["Federated States of Micronesia","Micronesia"]),
  Object.freeze(["Republic of Palau","Palau"]),
  Object.freeze(["Republic of Fiji","Fiji"]),
  Object.freeze(["French Republic","France"]),
  Object.freeze(["Republic of Vanuatu","Vanuatu"]),
  Object.freeze(["Democratic People's Republic of Korea","North Korea"]),
  Object.freeze(["Republic of the Philippines","Philippines"]),
  Object.freeze(["Timor-Leste","East Timor"]),
  Object.freeze(["Republic of China","Taiwan"]),
  Object.freeze(["Socialist Republic of Viet Nam","Vietnam"]),
  Object.freeze(["Brunei Darussalam","Brunei"]),
  Object.freeze(["Republic of Kazakhstan","Kazakhstan"]),
  Object.freeze(["Republic of Belarus","Belarus"]),
  Object.freeze(["Republic of Finland","Finland"]),
  Object.freeze(["Republic of Estonia","Estonia"]),
  Object.freeze(["Republic of Latvia","Latvia"]),
  Object.freeze(["Pridnestrovian Moldavian Republic","Transnistria"]),
  Object.freeze(["Republic of Moldova","Moldova"]),
  Object.freeze(["Kingdom of Norway","Norway"]),
  Object.freeze(["Republic of Lithuania","Lithuania"]),
  Object.freeze(["Kingdom of Sweden","Sweden"]),
  Object.freeze(["Republic of Poland","Poland"]),
  Object.freeze(["Slovak Republic","Slovakia"]),
  Object.freeze(["Republic of Serbia","Serbia"]),
  Object.freeze(["Kyrgyz Republic","Kyrgyzstan"]),
  Object.freeze(["Republic of Uzbekistan","Uzbekistan"]),
  Object.freeze(["Republic of Azerbaijan","Azerbaijan"]),
  Object.freeze(["Republic of South Ossetia","South Ossetia"]),
  Object.freeze(["Republic of Armenia","Armenia"]),
  Object.freeze(["Republic of Turkey","Turkey"]),
  Object.freeze(["Republic of Tajikistan","Tajikistan"]),
  Object.freeze(["Nagorno-Karabakh Republic","Nagorno-Karabakh"]),
  Object.freeze(["Islamic Republic of Iran","Iran"]),
  Object.freeze(["Republic of Iraq","Iraq"]),
  Object.freeze(["Islamic Republic of Afghanistan","Afghanistan"]),
  Object.freeze(["Islamic Republic of Pakistan","Pakistan"]),
  Object.freeze(["Republic of India","India"]),
  Object.freeze(["Republic of Abkhazia","Abkhazia"]),
  Object.freeze(["Republic of Bulgaria","Bulgaria"]),
  Object.freeze(["Syrian Arab Republic","Syria"]),
  Object.freeze(["Republic of Cyprus","Cyprus"]),
  Object.freeze(["Turkish Republic of Northern Cyprus","Northern Cyprus"]),
  Object.freeze(["Hellenic Republic","Greece"]),
  Object.freeze(["Lebanese Republic","Lebanon"]),
  Object.freeze(["State of Israel","Israel"]),
  Object.freeze(["Hashemite Kingdom of Jordan","Jordan"]),
  Object.freeze(["State of Palestine","Palestine"]),
  Object.freeze(["Republic of Croatia","Croatia"]),
  Object.freeze(["Republic of Macedonia","Macedonia"]),
  Object.freeze(["Republic of Kosovo","Kosovo"]),
  Object.freeze(["Republic of Albania","Albania"]),
  Object.freeze(["Italian Republic","Italy"]),
  Object.freeze(["Kingdom of Thailand","Thailand"]),
  Object.freeze(["Lao People's Democratic Republic","Laos"]),
  Object.freeze(["Republic of the Union of Myanmar","Myanmar"]),
  Object.freeze(["Kingdom of Cambodia","Cambodia"]),
  Object.freeze(["Republic of Singapore","Singapore"]),
  Object.freeze(["Kingdom of Bhutan","Bhutan"]),
  Object.freeze(["People's Republic of Bangladesh","Bangladesh"]),
  Object.freeze(["Sultanate of Oman","Oman"]),
  Object.freeze(["State of Kuwait","Kuwait"]),
  Object.freeze(["State of Qatar","Qatar"]),
  Object.freeze(["Kingdom of Bahrain","Bahrain"]),
  Object.freeze(["Kingdom of Saudi Arabia","Saudi Arabia"]),
  Object.freeze(["Republic of Yemen","Yemen"]),
  Object.freeze(["Federal Republic of Somalia","Somalia"]),
  Object.freeze(["Republic of Somaliland","Somaliland"]),
  Object.freeze(["Republic of Madagascar","Madagascar"]),
  Object.freeze(["Republic of Seychelles","Seychelles"]),
  Object.freeze(["Republic of Maldives","Maldives"]),
  Object.freeze(["Republic of Mauritius","Mauritius"]),
  Object.freeze(["Republic of Djibouti","Djibouti"]),
  Object.freeze(["State of Eritrea","Eritrea"]),
  Object.freeze(["Union of the Comoros","Comoros"]),
  Object.freeze(["Republic of Kenya","Kenya"]),
  Object.freeze(["Arab Republic of Egypt","Egypt"]),
  Object.freeze(["Republic of the Sudan","Sudan"]),
  Object.freeze(["Republic of Chad","Chad"]),
  Object.freeze(["United Republic of Tanzania","Tanzania"]),
  Object.freeze(["Republic of South Sudan","South Sudan"]),
  Object.freeze(["Democratic Republic of the Congo","DR Congo"]),
  Object.freeze(["Republic of Uganda","Uganda"]),
  Object.freeze(["Republic of Rwanda","Rwanda"]),
  Object.freeze(["Republic of Burundi","Burundi"]),
  Object.freeze(["Republic of Malawi","Malawi"]),
  Object.freeze(["Republic of Mozambique","Mozambique"]),
  Object.freeze(["Republic of Zambia","Zambia"]),
  Object.freeze(["Republic of Zimbabwe","Zimbabwe"]),
  Object.freeze(["Republic of South Africa","South Africa"]),
  Object.freeze(["Kingdom of Lesotho","Lesotho"]),
  Object.freeze(["Republic of Botswana","Botswana"]),
  Object.freeze(["Kingdom of Swaziland","Swaziland"]),
  Object.freeze(["Republic of Angola","Angola"]),
  Object.freeze(["Republic of Namibia","Namibia"]),
  Object.freeze(["Federal Republic of Germany","Germany"]),
  Object.freeze(["Kingdom of Denmark","Denmark"]),
  Object.freeze(["Republic of Austria","Austria"]),
  Object.freeze(["Kingdom of the Netherlands","Netherlands"]),
  Object.freeze(["Kingdom of Belgium","Belgium"]),
  Object.freeze(["Grand Duchy of Luxembourg","Luxembourg"]),
  Object.freeze(["Republic of Iceland","Iceland"]),
  Object.freeze(["Republic of Slovenia","Slovenia"]),
  Object.freeze(["Principality of Liechtenstein","Liechtenstein"]),
  Object.freeze(["Swiss Confederation","Switzerland"]),
  Object.freeze(["Republic of San Marino","San Marino"]),
  Object.freeze(["Republic of Malta","Malta"]),
  Object.freeze(["Republic of Tunisia","Tunisia"]),
  Object.freeze(["Principality of Andorra","Andorra"]),
  Object.freeze(["Kingdom of Spain","Spain"]),
  Object.freeze(["Portuguese Republic","Portugal"]),
  Object.freeze(["Kingdom of Morocco","Morocco"]),
  Object.freeze(["Republic of Niger","Niger"]),
  Object.freeze(["Islamic Republic of Mauritania","Mauritania"]),
  Object.freeze(["Republic of Mali","Mali"]),
  Object.freeze(["Republic of Senegal","Senegal"]),
  Object.freeze(["Republic of Guinea-Bissau","Guinea-Bissau"]),
  Object.freeze(["Republic of The Gambia","Gambia"]),
  Object.freeze(["Federal Republic of Nigeria","Nigeria"]),
  Object.freeze(["Republic of Cameroon","Cameroon"]),
  Object.freeze(["Togolese Republic","Togo"]),
  Object.freeze(["Republic of Ghana","Ghana"]),
  Object.freeze(["Republic of Benin","Benin"]),
  Object.freeze(["Republic of Côte d'Ivoire","Ivory Coast"]),
  Object.freeze(["Republic of Guinea","Guinea"]),
  Object.freeze(["Republic of Sierra Leone","Sierra Leone"]),
  Object.freeze(["Republic of Liberia","Liberia"]),
  Object.freeze(["Gabonese Republic","Gabon"]),
  Object.freeze(["Republic of Equatorial Guinea","Equatorial Guinea"]),
  Object.freeze(["Sahrawi Arab Democratic Republic","Western Sahara"]),
  Object.freeze(["Co-operative Republic of Guyana","Guyana"]),
  Object.freeze(["Bolivarian Republic of Venezuela","Venezuela"]),
  Object.freeze(["Republic of Cabo Verde","Cape Verde"]),
  Object.freeze(["Republic of Suriname","Suriname"]),
  Object.freeze(["Commonwealth of Dominica","Dominica"]),
  Object.freeze(["Republic of Trinidad and Tobago","Trinidad and Tobago"]),
  Object.freeze(["Commonwealth of the Bahamas","Bahamas"]),
  Object.freeze(["Republic of Colombia","Colombia"]),
  Object.freeze(["Republic of Haiti","Haiti"]),
  Object.freeze(["Federative Republic of Brazil","Brazil"]),
  Object.freeze(["Republic of Paraguay","Paraguay"]),
  Object.freeze(["Argentine Republic","Argentina"]),
  Object.freeze(["Plurinational State of Bolivia","Bolivia"]),
  Object.freeze(["Republic of Peru","Peru"]),
  Object.freeze(["Republic of Chile","Chile"]),
  Object.freeze(["Oriental Republic of Uruguay","Uruguay"]),
  Object.freeze(["Republic of Cuba","Cuba"]),
  Object.freeze(["Republic of Costa Rica","Costa Rica"]),
  Object.freeze(["Republic of Nicaragua","Nicaragua"]),
  Object.freeze(["Republic of Honduras","Honduras"]),
  Object.freeze(["Republic of Panama","Panama"]),
  Object.freeze(["Republic of Guatemala","Guatemala"]),
  Object.freeze(["Republic of El Salvador","El Salvador"]),
  Object.freeze(["Republic of Ecuador","Ecuador"]),
  Object.freeze(["Republic of Kiribati","Kiribati"]),
  Object.freeze(["Independent State of Samoa","Samoa"]),
  Object.freeze(["Kingdom of Tonga","Tonga"])
]);

// Kept as they are. The owner, 2026-11-09: "leave the us's name as it is tho" —
// a world that calls it "United States of America" goes on doing so.
export const KEPT_FORMAL_NAMES = Object.freeze(["United States of America"]);

// The built-in's hand-drawn map, whose first content revision named every
// country formally; revision 2 renamed them.
const FORMAL_NAMES_MAP = "fault-lines-2014-v1";
const COMMON_NAMES_REVISION = 2;
// The copies the stores keep of Modern Day (refreshBuiltInContent,
// syncBuiltInScenarioFromSeed): ensureUniqueId may have numbered them.
const MODERN_DAY_COPY_ID = /^modern-day-(edited|classic)(-\d+)?$/;

const str = (value) => String(value ?? "").trim();
const isRecord = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const isKept = (name) => KEPT_FORMAL_NAMES.some((kept) => samePolityName(kept, name));

// [formal name, common name] for every former name the seed's countries list,
// less the kept ones and any that is itself a country of the seed.
export const commonNameRenames = (seedWorld) => {
  const registry = isRecord(seedWorld?.polityOverrides) ? seedWorld.polityOverrides : {};
  const keys = Object.keys(registry);
  const out = [];
  for (const key of keys) {
    for (const former of Array.isArray(registry[key]?.formerNames) ? registry[key].formerNames : []) {
      const formal = str(former);
      if (!formal || samePolityName(formal, key) || isKept(formal)) continue;
      if (keys.some((other) => samePolityName(other, formal))) continue;
      if (out.some(([from]) => samePolityName(from, formal))) continue;
      out.push([formal, key]);
    }
  }
  return out;
};

const revisionOf = (world) => {
  const value = Number(world?.builtInRevision);
  return Number.isInteger(value) && value > 0 ? value : 1;
};

// A world that took the formal names from the built-in.
export const worldPredatesCommonNames = (world) =>
  str(world?.builtInMap) === FORMAL_NAMES_MAP && revisionOf(world) < COMMON_NAMES_REVISION;

export const isModernDayCopyId = (scenarioId) => MODERN_DAY_COPY_ID.test(str(scenarioId));

// Whether a scenario's world is one of those, by itself or by being a kept copy.
export const scenarioPredatesCommonNames = (scenarioId, world) =>
  worldPredatesCommonNames(world) || (!str(world?.builtInMap) && isModernDayCopyId(scenarioId));

// Whether this record's world is still to be brought across. A game is judged
// by its own world's map stamp, else by its scenario (`parentPredates`): a
// game's world is its scenario's world as it was when the game began.
export const needsCommonNames = (world, { scenarioId = "", parentPredates = false } = {}) => {
  if (!isRecord(world)) return false;
  if (Number(world.commonNames ?? 0) >= COMMON_NAMES_SCHEMA) return false;
  if (worldPredatesCommonNames(world)) return true;
  if (str(world.builtInMap)) return false;
  return isModernDayCopyId(scenarioId) || Boolean(parentPredates);
};

// A store keyed by polity names that holds this polity under its old name has
// that entry moved; one that does not is left exactly as it was. Unlike an
// in-play rename, an entry already under the common name is not a leftover
// here: the colours a kept copy was given are the seed's, keyed "Spain".
const ownsKey = (record, name) => isRecord(record) && Object.keys(record).some((key) => samePolityName(key, name));

// The record's parts in, the parts that changed out (undefined when unchanged),
// with the world always marked. `renames` is commonNameRenames' list.
export const migrateToCommonNames = ({ world, game, colors, flags, tags, chat, actions } = {}, renames = []) => {
  if (!isRecord(world)) return null;
  let nextWorld = world;
  let nextGame = game;
  let nextColors = colors;
  let nextFlags = flags;
  let nextTags = tags;
  let nextChat = chat;
  let nextActions = actions;
  const renamed = [];
  for (const [formal, common] of Array.isArray(renames) ? renames : []) {
    if (isKept(formal) || isKept(common)) continue;
    const from = findPolityKey(nextWorld.polityOverrides, formal);
    if (!from) continue;
    // Never two countries into one (the owner: names are exact, and a different
    // name is a different country): a world that already has the common name as
    // a polity of its own keeps both as they are.
    if (findPolityKey(nextWorld.polityOverrides, common)) continue;
    let result;
    try {
      result = renamePolityInWorld(nextWorld, from, common);
    } catch {
      continue; // a clash the rename refuses (a group or a political ledger under the name)
    }
    nextWorld = result.world;
    if (ownsKey(nextColors, result.from)) nextColors = renamePolityInColors(nextColors, result.from, result.to);
    if (ownsKey(nextTags, result.from)) nextTags = renamePolityInColors(nextTags, result.from, result.to);
    nextFlags = renamePolityInFlags(nextFlags, result.from, result.to);
    nextGame = renamePolityInGame(nextGame, result.from, result.to);
    nextChat = renamePolityInChats(nextChat, result.from, result.to);
    nextActions = renamePolityInActions(nextActions, result.from, result.to);
    renamed.push({ from: result.from, to: result.to });
  }
  const changed = (before, after) => (renamed.length && after !== before ? after : undefined);
  return {
    world: { ...nextWorld, commonNames: COMMON_NAMES_SCHEMA },
    game: changed(game, nextGame),
    colors: changed(colors, nextColors),
    flags: changed(flags, nextFlags),
    tags: changed(tags, nextTags),
    chat: changed(chat, nextChat),
    actions: changed(actions, nextActions),
    renamed,
  };
};
