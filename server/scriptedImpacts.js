/*! Open Historia — the impacts a scenario author attaches to a scripted event © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Shared by the stores (normalizeScriptedEvents), the editor and the time skip,
// so it lives under server/ and imports nothing (server/serverImports.test.js).
//
// An event keeps the rows its author edits (`impactRows`) and the impacts they
// compile to (`impacts`), in the shape a time skip's own events carry them
// (gameplaySchemas.js impactsSchema). Native authored rows are instead bound
// through the native outcome receipt pipeline when their event fires.

const text = (value, max = 200) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const array = (value) => (Array.isArray(value) ? value : []);
const record = (value) => (value && typeof value === "object" && !Array.isArray(value) ? value : {});

export const SCRIPTED_IMPACT_LIMIT = 40;
export const SCRIPTED_IMPACT_REGION_LIMIT = 600;

// Each kind of row: the fields it shows and which of them must be filled.
export const SCRIPTED_IMPACT_TYPES = [
  { type: "transfer", label: "Regions change hands", fields: ["regions", "to", "from"], required: ["regions", "to"] },
  { type: "independence", label: "A new country gains regions", fields: ["name", "regions", "from", "color"], required: ["name", "regions"] },
  { type: "control", label: "Regions are occupied", fields: ["regions", "to", "from"], required: ["regions", "to"] },
  { type: "contest", label: "Regions become contested", fields: ["regions", "actor", "from"], required: ["regions", "actor"] },
  { type: "clear_contest", label: "Fighting over regions ends", fields: ["regions", "claimant"], required: ["regions"] },
  { type: "claim", label: "A country claims regions", fields: ["regions", "claimant"], required: ["regions", "claimant"] },
  { type: "drop_claim", label: "A country drops its claim", fields: ["regions", "claimant"], required: ["regions", "claimant"] },
  { type: "clear_country_claims", label: "Remove all claims on a country's territory", fields: ["polity", "claimant"], required: ["polity"] },
  { type: "annex", label: "A country is annexed", fields: ["polity", "to"], required: ["polity", "to"] },
  { type: "dissolve", label: "A country is dissolved", fields: ["polity", "to"], required: ["polity"] },
  { type: "create", label: "A new country is founded", fields: ["name", "color"], required: ["name"] },
  { type: "rename", label: "A country is renamed", fields: ["polity", "name"], required: ["polity", "name"] },
  { type: "leader", label: "New leader or government", fields: ["polity", "leader", "government"], required: ["polity"] },
  { type: "appoint_officeholder", label: "Appoint officeholder", fields: ["polity", "office", "leader"], required: ["polity", "office", "leader"] },
  { type: "vacate_office", label: "Vacate office", fields: ["polity", "office"], required: ["polity", "office"] },
  { type: "set_party_seats", label: "Set party seats", fields: ["polity", "partyId", "seats"], required: ["polity", "partyId", "seats"] },
  { type: "set_party_support", label: "Set party support", fields: ["polity", "partyId", "percent"], required: ["polity", "partyId", "percent"] },
  { type: "dissolve_party", label: "Dissolve party", fields: ["polity", "partyId"], required: ["polity", "partyId"] },
  { type: "relocate_capital", label: "Change a polity capital", fields: ["polity", "cityId"], required: ["polity", "cityId"] },
  { type: "military_modifier", label: "Change a military modifier", fields: ["polity", "modifierId", "operation"], required: ["polity", "modifierId", "operation"] },
  { type: "start_war", label: "Start a war", fields: ["actor", "opponent", "warTitle"], required: ["actor", "opponent"] },
  { type: "join_war", label: "Join an existing war", fields: ["actor", "ally", "opponent"], required: ["actor", "ally", "opponent"] },
  { type: "ceasefire_war", label: "Agree a ceasefire", fields: ["actor", "opponent", "days"], required: ["actor", "opponent"] },
  { type: "resume_war", label: "Resume fighting", fields: ["actor", "opponent"], required: ["actor", "opponent"] },
  { type: "end_war", label: "Make peace", fields: ["actor", "opponent"], required: ["actor", "opponent"] },
  { type: "install_puppet", label: "Make a polity subordinate", fields: ["polity", "overlord", "kind", "loyalty", "secrecy"], required: ["polity", "overlord", "kind", "loyalty", "secrecy"] },
];

const TYPE_BY_KEY = Object.fromEntries(SCRIPTED_IMPACT_TYPES.map((entry) => [entry.type, entry]));
export const scriptedImpactType = (type) => TYPE_BY_KEY[text(type)] || null;
// Structural outcomes use native ledger records, not ordinary event.impacts.
export const isScriptedOfficeImpact = (type) => ["appoint_officeholder", "vacate_office"].includes(type);
export const isScriptedPartyImpact = (type) => ["set_party_seats", "set_party_support", "dissolve_party"].includes(type);
export const isScriptedPoliticalImpact = (type) => isScriptedOfficeImpact(type) || isScriptedPartyImpact(type);

// Dissolution owns existence; seats and support may coexist independently.
export const scriptedPoliticalRowsConflict = (left, right) => {
  if (isScriptedOfficeImpact(left.type) && isScriptedOfficeImpact(right.type)) return left.office === right.office;
  return isScriptedPartyImpact(left.type) && isScriptedPartyImpact(right.type)
    && left.partyId === right.partyId
    && (left.type === right.type || left.type === "dissolve_party" || right.type === "dissolve_party");
};
export const scriptedWarTransition = type => type === "ceasefire_war" ? "ceasefire"
  : type === "resume_war" ? "resume" : type === "end_war" ? "end" : "";
export const isScriptedWarImpact = type => type === "start_war" || type === "join_war" || !!scriptedWarTransition(type);

// Only a blank duration means indefinite. Preserve bad input as invalid on reload.
const ceasefireDays = value => {
  if (value === undefined || value === "") return undefined;
  const n = typeof value === "number" ? value : typeof value === "string" && /^[1-9]\d{0,4}$/.test(value) ? Number(value) : 0;
  return Number.isInteger(n) && n >= 1 && n <= 36500 ? n : 0;
};
export const isNativeScriptedImpact = (type) => isScriptedPoliticalImpact(type) || isScriptedWarImpact(type) || ["install_puppet", "relocate_capital", "military_modifier"].includes(type);
export const nativeScriptedImpactRows = (beat) => [
  ...normalizeImpactRows(beat?.impactRows).map((row, index) => ({row, key: "event-" + index})),
  ...normalizeImpactRows(array(beat?.outcomes).find(entry => entry?.id === beat?.selectedOutcomeId)?.impactRows)
    .map((row, index) => ({row, key: "outcome-" + index})),
].filter(({row}) => isNativeScriptedImpact(row.type));

const regionList = (value) => {
  const seen = new Set();
  const out = [];
  for (const entry of array(value)) {
    const id = text(typeof entry === "string" ? entry : entry?.id, 160);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push({ id, name: text(typeof entry === "string" ? "" : entry?.name, 160) || id });
    if (out.length >= SCRIPTED_IMPACT_REGION_LIMIT) break;
  }
  return out;
};

// A legacy pair stays a pair. New rows group countries by side, with a list
// of explicit pairs of side indexes. An omitted or malformed edge must never
// turn into a declaration. Limits mirror the event and war-update ledgers.
export const SCRIPTED_WAR_LIMIT = 64;
const warMember = value => typeof value === "string" && value.trim().length <= 160 ? value.trim() : "";
const structuredWar = row => Object.hasOwn(row,"sides") || Object.hasOwn(row,"rivalries");
export const scriptedWarSides = row => structuredWar(row) ? array(row.sides).map(array) : [[row.actor], [row.opponent]];
export const scriptedWarRivalries = row => structuredWar(row) ? array(row.rivalries) : [[0, 1]];

function normalizeWar(source) {
  const warTitle = text(source.warTitle, 160);
  if (!structuredWar(source)) return {type:"start_war", actor:warMember(source.actor), opponent:warMember(source.opponent), warTitle};
  // Keep bad rows visibly incomplete. Do not truncate a side into a valid
  // subset or promote a member when an invalid ID is encountered.
  const sides = array(source.sides);
  const rivalries = array(source.rivalries);
  return {
    type:"start_war", warTitle,
    sides: sides.length <= SCRIPTED_WAR_LIMIT ? Array.from(sides, side =>
      Array.isArray(side) && side.length <= SCRIPTED_WAR_LIMIT ? Array.from(side,warMember) : []) : [],
    rivalries: rivalries.length <= SCRIPTED_WAR_LIMIT ? Array.from(rivalries, pair =>
      Array.isArray(pair) && pair.length === 2 && pair.every(Number.isInteger) ? [...pair] : []) : [],
  };
}

export function warLayoutProblems(row) {
  const sides = scriptedWarSides(row);
  const members = sides.flat().map(warMember);
  const faults = [];
  if (sides.length < 2 || sides.some(side=>!side.length) || members.some(value=>!value)) faults.push("countries");
  if (members.length > SCRIPTED_WAR_LIMIT) faults.push("limit");
  if (members.length !== new Set(members).size) faults.push("duplicate");
  const edges = new Set(), involved = new Set();
  for (const pair of scriptedWarRivalries(row)) {
    if (!Array.isArray(pair) || pair.length !== 2 || !pair.every(n=>Number.isInteger(n) && n>=0 && n<sides.length)
      || pair[0] === pair[1]) return [...faults, "rivalries"];
    const key = [...pair].sort((a,b)=>a-b).join("-");
    if (edges.has(key)) return [...faults, "rivalries"];
    edges.add(key);
    pair.forEach(n=>involved.add(n));
  }
  if (!edges.size || edges.size > SCRIPTED_WAR_LIMIT || involved.size !== sides.length) faults.push("rivalries");
  return faults;
}

const hexColor = (value) => (/^#[0-9a-f]{6}$/i.test(text(value)) ? text(value).toLowerCase() : "");

export const normalizeImpactRow = (input) => {
  const source = record(input);
  const definition = scriptedImpactType(source.type);
  if (!definition) return null;
  if (definition.type === "start_war") return normalizeWar(source);
  const row = { type: definition.type };
  for (const field of definition.fields) {
    if (field === "days") {
      const days = ceasefireDays(source.days);
      if (days !== undefined) row.days = days;
    } else if (isScriptedWarImpact(row.type)) row[field] = warMember(source[field]);
    else if (field === "regions") row.regions = regionList(source.regions);
    else if (field === "color") { const color = hexColor(source.color); if (color) row.color = color; }
    else if (row.type === "military_modifier" || (isScriptedPartyImpact(row.type) && ["partyId", "seats", "percent"].includes(field))) {
      // Never truncate an identity or a number into another valid value.
      row[field] = typeof source[field] === "string" && source[field].length <= 160 ? source[field].trim() : "";
    } else row[field] = isScriptedPoliticalImpact(row.type) && typeof source[field] !== "string" ? "" : text(source[field], 160);
  }
  if (row.type === "vacate_office" && typeof source.expectedIncumbent === "string"
    && source.expectedIncumbent.length <= 160 && source.expectedIncumbent.trim()) {
    row.expectedIncumbent = source.expectedIncumbent.trim();
  }
  if(row.type==="relocate_capital") row.cityName=text(source.cityName,160);
  return row;
};

export const normalizeImpactRows = (value) => array(value)
  .map(normalizeImpactRow)
  .filter(Boolean)
  .slice(0, SCRIPTED_IMPACT_LIMIT);

// "Remove all claims on a country's territory" as one regionClaims entry, in
// the engine's own shape: one claimant's claims and disputes on that country's
// land, or with allClaimants every claimant's (claimantCode then names the
// country itself, so the field still holds a real name).
export const clearCountryClaimsEntry = ({ country, claimant = "" } = {}) => {
  const name = text(country, 160);
  if (!name) return null;
  const who = text(claimant, 160);
  return who
    ? { regionId: `country: ${name}`, claimantCode: who, drop: true }
    : { regionId: `country: ${name}`, claimantCode: name, drop: true, allClaimants: true };
};

const regionRefs = (row) => array(row.regions).map((region) => ({ regionId: region.id, regionName: region.name }));
const wholeCountry = (polity) => ({ regionId: `country: ${polity}`, regionName: polity, fromCode: polity, wholeCountry: true });

const EMPTY_IMPACTS = () => ({ regionTransfers: [], regionControlOps: [], regionClaims: [], polityChanges: [] });

// A row that is missing what it needs compiles to nothing.
export const compileImpactRows = (rowsInput) => {
  const out = EMPTY_IMPACTS();
  for (const row of normalizeImpactRows(rowsInput)) {
    if (impactRowProblems(row).length) continue;
    const from = row.from ? { fromCode: row.from } : {};
    switch (row.type) {
    case "transfer":
      for (const ref of regionRefs(row)) out.regionTransfers.push({ ...ref, ...from, toCode: row.to });
      break;
    case "independence":
      out.polityChanges.push({ operation: "create", code: row.name, ...(row.color ? { color: row.color } : {}) });
      for (const ref of regionRefs(row)) out.regionTransfers.push({ ...ref, ...from, toCode: row.name });
      break;
    case "control":
      for (const ref of regionRefs(row)) out.regionControlOps.push({ op: "control", ...ref, ...from, toCode: row.to });
      break;
    case "contest":
      for (const ref of regionRefs(row)) out.regionControlOps.push({ op: "contest", ...ref, ...from, actorCode: row.actor });
      break;
    case "clear_contest":
      for (const ref of regionRefs(row)) out.regionControlOps.push({ op: "clear_contest", ...ref, ...(row.claimant ? { claimantCode: row.claimant } : { clearAll: true }) });
      break;
    case "claim":
      for (const ref of regionRefs(row)) out.regionClaims.push({ ...ref, claimantCode: row.claimant });
      break;
    case "drop_claim":
      for (const ref of regionRefs(row)) out.regionClaims.push({ ...ref, claimantCode: row.claimant, drop: true });
      break;
    case "clear_country_claims": {
      const entry = clearCountryClaimsEntry({ country: row.polity, claimant: row.claimant });
      if (entry) out.regionClaims.push(entry);
      break;
    }
    case "annex":
      out.regionTransfers.push({ ...wholeCountry(row.polity), toCode: row.to });
      out.polityChanges.push({ operation: "dissolve", code: row.polity });
      break;
    case "dissolve":
      if (row.to) out.regionTransfers.push({ ...wholeCountry(row.polity), toCode: row.to });
      out.polityChanges.push({ operation: "dissolve", code: row.polity });
      break;
    case "create":
      out.polityChanges.push({ operation: "create", code: row.name, ...(row.color ? { color: row.color } : {}) });
      break;
    case "rename":
      out.polityChanges.push({ operation: "rename", code: row.polity, name: row.name });
      break;
    case "leader": {
      const stats = {};
      if (row.leader) stats.leader = row.leader;
      if (row.government) stats.government = row.government;
      out.polityChanges.push({ operation: "update", code: row.polity, stats });
      break;
    }
    // These rows remain in impactRows and are bound to native ledgers by the
    // time skip, not copied into a second writable set of impacts.
    case "military_modifier":
    case "relocate_capital":
    case "start_war":
    case "join_war":
    case "ceasefire_war":
    case "resume_war":
    case "end_war":
    case "install_puppet":
    default:
      break;
    }
  }
  return out;
};

// What a row still needs, as field names; [] when it is complete.
export const impactRowProblems = (rowInput) => {
  const row = record(rowInput);
  const definition = scriptedImpactType(row.type);
  if (!definition) return ["type"];
  if (row.type === "start_war" && structuredWar(row)) return warLayoutProblems(row);
  const missing = definition.required.filter((field) => (field === "regions" ? !array(row.regions).length : !text(row[field])));
  if (row.type === "leader" && !text(row.leader) && !text(row.government)) missing.push("leader");
  if (isScriptedPoliticalImpact(row.type)) {
    if (isScriptedOfficeImpact(row.type) && !["headOfState", "headOfGovernment"].includes(row.office)) missing.push("office");
    for (const field of definition.required) {
      if (typeof row[field] !== "string") missing.push(field);
    }
  }
  if (isScriptedPartyImpact(row.type) && (typeof row.partyId !== "string" || row.partyId.length > 160 || row.partyId !== row.partyId.trim())) missing.push("partyId");
  if (row.type === "set_party_seats" && (!/^(0|[1-9][0-9]*)$/.test(row.seats) || !Number.isSafeInteger(Number(row.seats)))) missing.push("seats");
  if (row.type === "set_party_support" && (!/^(0|[1-9][0-9]{0,2})(\.[0-9])?$/.test(row.percent) || Number(row.percent) > 100)) missing.push("percent");
  if (row.type === "annex" && text(row.polity) && text(row.polity) === text(row.to)) missing.push("to");
  if (row.type === "military_modifier") {
    if (!warMember(row.polity) || row.polity !== row.polity.trim()) missing.push("polity");
    if (typeof row.modifierId !== "string" || !/^[a-z0-9][a-z0-9_-]{0,63}$/.test(row.modifierId)) missing.push("modifierId");
    if (!["activate", "remove"].includes(row.operation)) missing.push("operation");
  }
  if (row.type === "relocate_capital" && !text(row.cityId).startsWith("city:")) missing.push("cityId");
  if (row.type === "join_war") {
    const seen = new Set();
    for (const field of definition.required) {
      const member = warMember(row[field]);
      if (!member || seen.has(member)) missing.push(field);
      seen.add(member);
    }
  }
  if (row.type === "ceasefire_war" && ceasefireDays(row.days) === 0) missing.push("days");
  if (row.type === "start_war" || scriptedWarTransition(row.type)) {
    if (!warMember(row.actor)) missing.push("actor");
    if (!warMember(row.opponent) || warMember(row.actor) === warMember(row.opponent)) missing.push("opponent");
  }
  if (row.type === "install_puppet") {
    if (text(row.polity) && text(row.polity) === text(row.overlord)) missing.push("overlord");
    if (!["protectorate", "satellite", "client"].includes(row.kind)) missing.push("kind");
    if (!["open", "covert"].includes(row.secrecy)) missing.push("secrecy");
    if (!/^(0|[1-9][0-9]{0,2})$/.test(text(row.loyalty)) || Number(row.loyalty) > 100) missing.push("loyalty");
  }
  return [...new Set(missing)];
};

// The kinds of row that would fight over one region if both named it.
const REGION_FAMILY = {
  transfer: "sovereignty",
  independence: "sovereignty",
  control: "control",
  contest: "control",
  clear_contest: "control",
  claim: "claims",
  drop_claim: "claims",
};

// Every row's problems: what it is missing, and each region another row of the
// same kind already names.
export const scriptedImpactProblems = (rowsInput) => {
  const rows = array(rowsInput);
  const firstSeen = new Map();
  return rows.map((row, index) => {
    const missing = impactRowProblems(row);
    const family = REGION_FAMILY[text(row?.type)];
    const repeated = [];
    if (row?.type === "military_modifier" && !missing.length
        && rows.slice(0, index).some(other => other?.type === row.type && other.modifierId === row.modifierId)) {
      repeated.push(row.polity);
    }
    if (isScriptedPoliticalImpact(row?.type) && !missing.length) {
      if (rows.slice(0, index).some(other => text(other?.polity) === text(row.polity) && scriptedPoliticalRowsConflict(other || {}, row))) {
        repeated.push(text(row.polity) + " / " + (row.office || row.partyId));
      }
    }
    if (family) {
      for (const region of array(row?.regions)) {
        const key = `${family}|${text(region?.id)}`;
        if (firstSeen.has(key) && firstSeen.get(key) !== index) repeated.push(text(region?.name) || text(region?.id));
        else firstSeen.set(key, index);
      }
    }
    return { missing, repeated };
  });
};

const pickFields = (entry, fields) => {
  const out = {};
  for (const field of fields) {
    const value = entry[field];
    if (typeof value === "boolean") { if (value) out[field] = true; }
    else if (Array.isArray(value)) { const list = value.map((item) => text(item, 160)).filter(Boolean); if (list.length) out[field] = list; }
    else if (value && typeof value === "object") out[field] = value;
    else if (text(value, 400)) out[field] = text(value, 400);
  }
  return out;
};

const FAMILY_FIELDS = {
  regionTransfers: { fields: ["regionId", "regionName", "fromCode", "toCode", "note", "basis", "wholeCountry"], needs: ["regionId", "toCode"] },
  regionControlOps: { fields: ["op", "regionId", "regionName", "fromCode", "toCode", "actorCode", "claimantCode", "clearAll", "note", "basis", "wholeCountry"], needs: ["op", "regionId"] },
  regionClaims: { fields: ["regionId", "regionName", "claimantCode", "drop", "allClaimants", "note"], needs: ["regionId"] },
  polityChanges: { fields: ["operation", "code", "name", "color", "aliases", "note", "stats"], needs: ["operation", "code"] },
};

// An event's attached impacts, in the time skip's own shape: the four families
// an author can write, each entry with only its own fields.
export const normalizeScriptedImpacts = (value) => {
  const source = record(value);
  const out = {};
  for (const [family, { fields, needs }] of Object.entries(FAMILY_FIELDS)) {
    const entries = array(source[family])
      .map((entry) => pickFields(record(entry), fields))
      .filter((entry) => needs.every((field) => entry[field] !== undefined))
      .slice(0, SCRIPTED_IMPACT_REGION_LIMIT);
    if (entries.length) out[family] = entries;
  }
  return out;
};

export const hasScriptedImpacts = (value) => Object.keys(normalizeScriptedImpacts(value)).length > 0;

// What the stores keep on an event or an outcome: the rows when there are
// any, and the impacts they compile to (or impacts written by hand).
export const scriptedImpactFields = (entry) => {
  const source = record(entry);
  const rows = normalizeImpactRows(source.impactRows);
  const impacts = normalizeScriptedImpacts(rows.length ? compileImpactRows(rows) : source.impacts);
  return {
    ...(rows.length ? { impactRows: rows } : {}),
    ...(Object.keys(impacts).length ? { impacts } : {}),
  };
};
