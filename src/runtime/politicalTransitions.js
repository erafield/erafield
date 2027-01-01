/*! erafield - compile political decisions against the campaign's canonical offices. */
import {
  isParliamentarySystem, politicalSystemTypeOf, representationForSystem, sameOfficeholder,
} from "./politicalActors.js";
import {
  classifyPartyCreation, politicalIdentityConflict, politicalMember, politicalOfficeholder, resolvePoliticalIdentity,
} from "./politicalIdentity.js";
import { applyPoliticalActorOperation, validatePoliticalActorOperationShape } from "./politicalActorOps.js";
import { compareGameDates, isCanonicalGameDate } from "./gameDates.js";
import { electionAuthorityError, politicalConstitution, successionError } from "./politicalConstitution.js";
import { supplementalElectionWindows } from "./politicalElectionCalendar.js";
import { electionObligationOf } from "./electionSchedule.js";

const offices = ["headOfState", "headOfGovernment"];
const text = value => typeof value === "string" ? value.trim() : "";
const list = value => Array.isArray(value) ? value : [];
const has = (value, key) => Object.hasOwn(value ?? {}, key);
const pending = reason => ({ status: "pending", reason, operations: [], result: null });

function closeOffices(actor, patch, date, { inauguration = false, changeSystem = false } = {}) {
  const prior = actor.government;
  const type = politicalSystemTypeOf(actor.politicalSystem);
  const a = prior.headOfState, b = prior.headOfGovernment;
  const linked = sameOfficeholder(a, b);
  const unified = linked && type === "presidential_republic"
    && !(a.title && b.title && a.title !== b.title);
  if (inauguration && unified && has(patch, "headOfState") && !has(patch, "headOfGovernment")) {
    patch.headOfGovernment = patch.headOfState;
  }
  for (const office of offices) {
    if (!has(patch, office)) continue;
    const tenure = actor.officeTenure?.[office];
    if (isCanonicalGameDate(tenure?.since) && compareGameDates(date, tenure.since) < 0) {
      return "An office change predates the incumbent's recorded term.";
    }
    const other = offices.find(candidate => candidate !== office);
    if (linked && !sameOfficeholder(patch[office], prior[office]) && !has(patch, other)) {
      return "A change to linked offices needs both dispositions.";
    }
  }
  const after = { ...prior, ...patch };
  if (unified && !changeSystem && (after.headOfState || after.headOfGovernment)
    && !sameOfficeholder(after.headOfState, after.headOfGovernment)) {
    return "An ordinary appointment cannot split the unified presidency.";
  }
  const premier = patch.headOfGovernment;
  if (!changeSystem && isParliamentarySystem(actor.politicalSystem) && premier && !sameOfficeholder(prior.headOfGovernment, premier)) {
    const members = [...(patch.rulingPartyIds ?? prior.rulingPartyIds ?? []),
      ...(patch.coalitionPartyIds ?? prior.coalitionPartyIds ?? [])];
    const parties = list(actor.parties).filter(row => sameOfficeholder(row.leader, premier));
    if (parties.length && !parties.some(row => members.includes(row.id))) {
      return "The incoming premier's party requires explicit governing membership.";
    }
  }
  return "";
}

function cabinet(actor, proposal, patch) {
  const seen = new Set();
  for (const field of ["rulingPartyIds", "coalitionPartyIds"]) {
    if (!Array.isArray(proposal[field]) || proposal[field].length > 32) return "Name both governing lists explicitly.";
    patch[field] = [];
    for (const token of proposal[field]) {
      const row = politicalMember(actor, token);
      if (!row || row.residual || seen.has(row.id)) return "Unknown, ambiguous or duplicate governing party.";
      if (["banned", "underground", "exile"].includes(row.role)) return "The party's legal status must change before it can govern.";
      patch[field].push(row.id);
      seen.add(row.id);
    }
  }
  if (proposal.act === "caretaker" && seen.size) return "A non-party caretaker requires two empty governing lists.";
  if (!patch.rulingPartyIds.length && (patch.coalitionPartyIds.length || !["coup", "revolution", "caretaker"].includes(proposal.act))) return "The leading governing party is unresolved.";
  patch.coalitionName = text(proposal.coalitionName) || null;
  return "";
}

function officeAuthority(actor, proposal, electionConfirmed) {
  const { kind, act, office } = proposal;
  const type = politicalSystemTypeOf(actor.politicalSystem);
  const law = politicalConstitution(actor);
  if (act === "inauguration") {
    const contest = office === "headOfState" ? "head-of-state" : "head-of-government";
    if (!electionConfirmed || kind !== "leadership" || electionAuthorityError(actor, contest)) return false;
    if (office === law.office && law.succession === "election") return true;
    return office === "headOfState" && ["presidential_republic", "semi_presidential_republic", "parliamentary_republic"].includes(type)
      || office === "headOfGovernment" && isParliamentarySystem(actor.politicalSystem);
  }
  if (kind === "succession") return !successionError(actor, proposal);
  if (act === "resignation") return kind === "leadership";
  if (office === law.office && law.succession !== "unknown") return false;
  if (kind !== "leadership" || !type || type === "other") return false;
  if (act === "appointment" || act === "investiture") {
    return office === "headOfGovernment" && (act === "appointment" || isParliamentarySystem(actor.politicalSystem))
      && type !== "presidential_republic";
  }
  return false;
}

// A head leaving office may still chair a party or command a bloc. Only
// dispositions for those outgoing holders belong in this transaction.
function linkedLeadership(actor, proposal, patch, emit, result) {
  const outgoing = offices.filter(office => has(patch, office) && actor.government[office]
    && !sameOfficeholder(actor.government[office], patch[office])).map(office => actor.government[office]);
  for (const [field, roster, idKey, kind, op] of [
    ["partyLeaders", actor.parties, "partyId", "party", "update-party"],
    ["blocLeaders", actor.powerBlocs, "blocId", "bloc", "update-power-bloc"],
  ]) {
    const required = new Map(list(roster).filter(row => outgoing.some(holder => sameOfficeholder(holder, row.leader)))
      .map(row => [row.id, row]));
    const changes = proposal[field] === undefined ? [] : proposal[field];
    if (!Array.isArray(changes) || changes.length !== required.size) return "Resolve every linked " + kind + " leadership explicitly.";
    for (const entry of changes) {
      const row = politicalMember(actor, entry?.[idKey], kind);
      if (!row || !required.delete(row.id)) return "Unknown, duplicate or unrelated " + kind + " leadership.";
      const holder = entry.leader === null ? null : politicalOfficeholder(actor, entry.leader);
      if (!holder && entry.leader !== null) return "Missing or ambiguous " + kind + " leader.";
      const leader = sameOfficeholder(row.leader, holder) ? row.leader : holder;
      emit(op, { [idKey]: row.id, patch: { leader } });
      (result[field] ??= []).push({ [idKey]: row.id, leader });
    }
  }
  return "";
}

// A reorganisation is a single change of membership and representation.
// The model identifies the donors and successor. The engine already knows
// every seat that must move in a full merger.
function partyChange(actor, proposal, result, emit) {
  const {act, party, partyId} = proposal;
  const target = partyId && politicalMember(actor,partyId);
  if (party && (!text(party.id) || !text(party.name) ||
      ["seats","ruling","coalition","role","support","influence"].some(field => has(party,field)) ||
      classifyPartyCreation(actor,party).status !== "new")) return "New party conflicts with existing representation.";
  if (act === "foundation") {
    if (!party || partyId || proposal.donors) return "A foundation needs a distinct new party.";
    emit("create-party",{party});
    result.partyId = party.id;
    return "";
  }
  if (act === "dissolution") {
    const government = actor.government;
    if (party || !target || target.residual || target.seats !== 0 ||
        [...list(government.rulingPartyIds),...list(government.coalitionPartyIds)].includes(target.id))
      return "Dissolution requires a known zero-seat non-governing party or an explicit transfer.";
    emit("dissolve-party",{partyId:target.id});
    result.partyId = target.id;
    return "";
  }
  const merge = act === "merger";
  if ((!merge && act !== "split") || !list(proposal.donors).length || Boolean(party) === Boolean(partyId) ||
      partyId && (!target || target.residual)) return "Identify donors and a unique receiving party.";
  const toPartyId = party ? party.id : target.id;
  const transfers = [];
  for (const donor of proposal.donors) {
    const source = politicalMember(actor,donor?.partyId);
    if (!source || source.residual || !Number.isSafeInteger(source.seats) ||
        merge && has(donor,"seats") && donor.seats !== source.seats)
      return "Unknown or contradictory donor allocation.";
    transfers.push({fromPartyId:source.id,toPartyId,seats:merge ? source.seats : donor.seats});
  }
  const allocation = {transfers};
  if (party) allocation.newParties = [party];
  if (merge) allocation.dissolvePartyIds = transfers.map(item => item.fromPartyId);
  if (has(proposal,"governmentMembership")) allocation.governmentMembership = proposal.governmentMembership;
  const operation = {op:"transfer-party-seats",polityKey:result.polityKey,...allocation};
  const error = validatePoliticalActorOperationShape(operation,{allowNativeDerived:false});
  if (error) return error;
  emit(operation.op,allocation);
  Object.assign(result,{partyId:toPartyId,transfers});
  return "";
}

// Only the native settlement of a certified mandate can supply electionConfirmed. The model
// cannot award offices to a plurality, a local winner, or a proposed coalition.
export function resolvePoliticalTransition(world, proposal, { date, electionConfirmed = false, confirmedElectionId, investitureConfirmed = false } = {}) {
  const context = resolvePoliticalIdentity(world, proposal?.polityKey);
  if (!context) return pending("Unknown or ambiguous political actor.");
  const { actor, polityKey } = context;
  const { kind, act, scope } = proposal;
  if (["government", "leadership", "coalition"].includes(kind) && act === "investiture"
    && actor.government.confidenceRules && investitureConfirmed !== true) {
    return pending("A recorded investiture vote is required.");
  }
  if (!isCanonicalGameDate(date) || (has(proposal, "date") && proposal.date !== date)) return pending("Invalid transition date.");
  if (has(proposal, "electionId") && (!text(proposal.electionId) || proposal.electionId !== confirmedElectionId)) {
    return pending("The dependent election has not been confirmed.");
  }
  if (["electionRules", "electionCalendar", "confidenceRules", "constitution", "flagRule"].some(key => has(proposal, key))) {
    return pending("The scenario supplies the rules for this decision.");
  }
  if (kind === "party") {
    if (has(proposal,"successful") && proposal.successful !== true) return pending("The proposed act has not taken effect.");
    if (scope !== "party") return pending("Party decisions require party scope.");
    const result = {kind,polityKey,date,act}, operations = [];
    const error = partyChange(actor,proposal,result,(op,args)=>operations.push({op,polityKey,argsJson:JSON.stringify(args)}));
    return error ? pending(error) : {status:"confirmed",reason:"",operations,result};
  }
  const partyAction = kind === "support" || kind === "party-policy";
  if (scope !== "national" && !(partyAction && scope === "party")) return pending("The proposed scope cannot change national politics.");
  if (has(proposal, "successful") && proposal.successful !== true) return pending("The proposed act has not taken effect.");
  const result = { kind, polityKey, date, act };
  const operations = [];
  const emit = (op, args) => operations.push({ op, polityKey, argsJson: JSON.stringify(args) });
  const changingSystem = kind === "constitution";
  const membership = has(proposal, "rulingPartyIds") || has(proposal, "coalitionPartyIds");
  const directOffice = offices.some(office => has(proposal, office));
  if (!changingSystem && ["form", "systemType", "politicalSystem", "constitution", "representation"].some(field => has(proposal, field))) {
    return pending("Changing the political system requires a separate constitutional act.");
  }
  if (partyAction) {
    const party = politicalMember(actor, proposal.partyId);
    if (!party || party.residual) return pending("Unknown or ambiguous party.");
    if (directOffice || membership || has(proposal, "office") || has(proposal, "leader")) return pending("Party decisions cannot appoint a government.");
    result.partyId = party.id;
    if (kind === "support") {
      const { percent } = proposal;
      if (act !== "poll" || !Number.isFinite(percent) || percent < 0 || percent > 100
        || actor.politicalSystem.representation !== "electoral") return pending("Support needs an electoral poll percentage.");
      emit("set-party-support", { partyId: party.id, percent });
      result.percent = Math.round(percent * 10) / 10;
    } else {
      const field = has(proposal, "publicForeignPolicy") ? "publicForeignPolicy" : "publicPriorities";
      const policies = proposal[field] ?? [proposal.policy];
      if (act !== "adoption" || !Array.isArray(policies) || !policies.length || policies.length > 16
        || policies.some(row => !text(row))) return pending("An adopted party policy is required.");
      result[field] = policies.map(text);
      emit("update-party", { partyId: party.id, patch: { [field]: result[field] } });
    }
  } else {
    const patch = {};
    if (changingSystem) {
      const type = politicalSystemTypeOf(proposal.systemType);
      const exceptional = ["coup", "revolution"].includes(act);
      if (!type || type === "other" || !text(proposal.form) || has(proposal, "leader") || has(proposal, "office")
        || !(act === "amendment" || exceptional)) {
        return pending("An explicit constitutional act, political system and form are required.");
      }
      if (exceptional && (proposal.successful !== true || !proposal.headOfState || !proposal.headOfGovernment
        || !membership && (list(actor.government.rulingPartyIds).length || list(actor.government.coalitionPartyIds).length))) {
        return pending("A takeover requires success, both office dispositions and the fate of the prior cabinet.");
      }
      result.previousSystemType = politicalSystemTypeOf(actor.politicalSystem);
      result.systemType = type;
      patch.form = text(proposal.form);
      const representation = representationForSystem({ type, parties: actor.parties, powerBlocs: actor.powerBlocs });
      emit("set-political-system", { patch: { type, representation, label: patch.form, regimeCharacter: null } });
    } else if (kind === "leadership" || kind === "succession") {
      if (kind === "succession") {
        const error = successionError(actor, proposal);
        if (error) return pending(error);
        result.succession = politicalConstitution(actor).succession;
        if (text(proposal.authorityId)) result.authorityId = proposal.authorityId;
      }
      if (directOffice || !offices.includes(proposal.office) || !officeAuthority(actor, proposal, electionConfirmed)
        || membership && (proposal.office !== "headOfGovernment" || act === "resignation" || act === "inauguration")) {
        return pending("The office change has no matching national authority.");
      }
      if (act === "resignation") {
        if (proposal.leader !== null || !actor.government[proposal.office]) return pending("An explicit vacancy and occupied office are required.");
        patch[proposal.office] = null;
      } else {
        const holder = politicalOfficeholder(actor, proposal.leader);
        if (!holder) return pending("Missing or ambiguous officeholder.");
        patch[proposal.office] = holder;
      }
    } else if (kind === "government" || kind === "coalition") {
      if (!membership || has(proposal, "headOfState") || has(proposal, "office") || has(proposal, "leader")
        || kind === "government" && !proposal.headOfGovernment
        || !(kind === "government" && act === "caretaker") && !["investiture", "appointment", "reshuffle"].includes(act) && !(act === "formation" && proposal.successful === true)) {
        return pending("Cabinet membership and a completed formation or appointment are required.");
      }
      const type = politicalSystemTypeOf(actor.politicalSystem);
      const law = politicalConstitution(actor);
      if (directOffice && law.office === "headOfGovernment" && law.succession !== "unknown"
        && !sameOfficeholder(actor.government.headOfGovernment, proposal.headOfGovernment)) {
        return pending("A cabinet change cannot bypass the succession rule.");
      }
      if (act === "investiture" && law.legislature === "none") return pending("Investiture requires a legislature.");
      if (act === "caretaker") patch.status = "caretaker";
      else if (actor.government.status === "caretaker" && kind === "government") patch.status = null;
      if (!type || type === "other" || type === "presidential_republic" && directOffice
        || act === "investiture" && !isParliamentarySystem(actor.politicalSystem)
        || act === "reshuffle" && directOffice || !actor.government.headOfGovernment && !directOffice) {
        return pending("This cabinet decision cannot install the proposed premier.");
      }
    } else return pending("Unknown political decision.");
    for (const office of offices) {
      if (!has(proposal, office)) continue;
      const holder = politicalOfficeholder(actor, proposal[office]);
      if (!holder) return pending("Missing or ambiguous officeholder.");
      patch[office] = holder;
    }
    const error = (membership && cabinet(actor, proposal, patch))
      || closeOffices(actor, patch, date, { inauguration: act === "inauguration", changeSystem: changingSystem });
    if (error) return pending(error);
    const missingRole = linkedLeadership(actor, proposal, patch, emit, result);
    if (missingRole) return pending(missingRole);
    emit("set-government", { patch });
    Object.assign(result, patch);
  }
  return { status: "confirmed", reason: "", operations, result };
}

const membershipFields = ["rulingPartyIds", "coalitionPartyIds", "rulingParties", "rulingParty", "coalition", "coalitionParties", "coalitionName"];

function decode(source) {
  try {
    const args = JSON.parse(source.argsJson);
    if (args && typeof args === "object" && !Array.isArray(args)) return { ...args, op: text(source.op), polityKey: text(source.polityKey) };
  } catch { /* Leave a malformed independent operation to the existing validator. */ }
  return { op: source?.op, polityKey: source?.polityKey };
}

function governmentOperation(op) {
  if (["replace-leader", "form-coalition", "leave-coalition"].includes(op.op)) return true;
  if (op.op === "transfer-party-seats") return has(op, "governmentMembership");
  return op.op === "set-government" && (!op.patch || [...offices, ...membershipFields].some(key => has(op.patch, key)));
}

function preview(world, rows, date) {
  const trial = { ...world, politicalActors: { ...world.politicalActors, byPolity: { ...world.politicalActors.byPolity } } };
  for (const { operation } of rows) {
    if (validatePoliticalActorOperationShape(operation, { allowNativeDerived: false })) return null;
    const outcome = applyPoliticalActorOperation(trial, operation, { strictElectionTransitions: true, eventDate: date });
    if (!outcome.applied) return null;
  }
  return trial;
}

// Generated old-format batches still pass through the normal validator
// afterwards. Only inseparable writes are held together here. Authorship is
// supplied by the caller's exact script binding, never by event metadata.
export const MISSING_OFFICE_ACT = "A national office or cabinet change needs its own declared act.";

export function vetLegacyPoliticalOperations(world, event, { claimRows = [], isAuthored = () => false, nativeScheduledElections = false } = {}) {
  const source = list(event?.impacts?.politicalActorOps);
  const groups = new Map(), withheld = new Map(), reused = [];
  const effectsByPolity = new Map();
  for (const claim of list(claimRows)) {
    const key = resolvePoliticalIdentity(world,claim.polityKey)?.polityKey || text(claim.polityKey);
    if (!key) continue;
    if (!effectsByPolity.has(key)) effectsByPolity.set(key,new Set());
    for (const effect of list(claim.effects)) effectsByPolity.get(key).add(effect);
  }
  const refuse = (row, reason) => {
    if (!withheld.has(row.source)) withheld.set(row.source, { op: row.source.op, polityKey: row.source.polityKey, reason, source: row.source });
  };
  for (const packed of source) {
    if (!packed || isAuthored(packed)) continue;
    const row = { operation: decode(packed), source: packed };
    if (row.operation.op === "set-government" && ["constitution", "confidenceRules", "electionRules", "electionSettings", "electionCalendar", "nextElectionKind", "headOfStateId", "headOfGovernmentId"]
      .some(field => has(row.operation.patch, field))) {
      refuse(row, "Generated cabinet operations cannot replace established election rules or indirect office identifiers.");
    }
    const context = resolvePoliticalIdentity(world, packed.polityKey);
    // A missing declaration cannot turn a raw seat allocation or an office
    // patch into an election result. Typed proposals take the separate native
    // path. Preserve explicit initialisation and ordinary, declared changes.
    if (nativeScheduledElections) {
      const op = row.operation;
      if (!text(packed.op) || !text(packed.polityKey)) {
        refuse(row,"Political operations require an exact operation and polity.");
        continue;
      }
      const effects = effectsByPolity.get(context?.polityKey || text(packed.polityKey)) || new Set();
      if (op.op === "update-party" && has(op.patch,"support") ||
          op.op === "create-party" && has(op.party?.support,"basis")) {
        refuse(row,"A generated party edit cannot certify a poll or native support estimate.");
      }
      const initialization = !context?.actor?.parties?.length && effects.has("parties");
      if (op.op === "update-party" && has(op.patch,"seats") ||
          op.op === "create-party" && has(op.party,"seats") && op.party.seats !== 0 && !initialization ||
          ["transfer-party-seats","dissolve-party"].includes(op.op) && !effects.has("parties") ||
          op.op === "set-government" && !initialization &&
            ["legislatureSeats","legislatureIndependentSeats","legislatureVacancies"].some(key => has(op.patch,key))) {
        refuse(row,"Seat changes need a certified return or an explicit party transition.");
      }
      if (governmentOperation(op)) {
        const officesChanged = offices.filter(office => op.op === "replace-leader"
          ? text(op.office) === office : has(op.patch,office));
        const officeClaim = office => effects.has("leadership") ||
          effects.has(office === "headOfState" ? "head-of-state" : "head-of-government");
        const cabinet = effects.has("government") || effects.has("coalition");
        const membership = op.op === "set-government" && membershipFields.some(key => has(op.patch,key));
        if (!officesChanged.every(officeClaim) || ((!officesChanged.length || membership) && !cabinet))
          refuse(row,MISSING_OFFICE_ACT);
      }
    }
    if (!context) {
      if (politicalIdentityConflict(world, packed.polityKey)) refuse(row, "Ambiguous political actor.");
      continue;
    }
    const { actor, polityKey } = context;
    if (row.operation.op === "create-party") {
      const match = classifyPartyCreation(actor, row.operation.party);
      if (match.status === "reuse") {
        reused.push({ op: packed.op, polityKey, partyId: match.partyId });
        withheld.set(packed, null);
        continue;
      }
      if (match.status === "conflict") refuse(row, match.reason);
    }
    if (!groups.has(polityKey)) groups.set(polityKey, { actor, rows: [] });
    groups.get(polityKey).rows.push(row);
  }

  for (const [polityKey, { actor, rows }] of groups) {
    const effects = effectsByPolity.get(polityKey) || new Set();
    const resolutions = rows.filter(row => row.operation.electionResolution?.outcome === "held");
    const officeRows = rows.filter(row => governmentOperation(row.operation));
    const systems = rows.filter(({ operation }) => operation.op === "set-political-system"
      || operation.op === "set-government" && has(operation.patch, "form") && operation.patch.form !== actor.government.form);
    const obligation = electionObligationOf(actor.government);
    const records = list(world.politicalElectionCalendar?.records).filter(row => row.polityKey === polityKey);
    const closed = new Set(records.filter(row => row.status === "confirmed").map(row => row.id));
    const due = isCanonicalGameDate(event.date) && [obligation, ...supplementalElectionWindows(actor.government,polityKey),
      ...list(world.politicalElectionCalendar?.pending).filter(row => row.polityKey === polityKey)]
      .some(row => !closed.has(row?.id) && isCanonicalGameDate(row?.latestDate) && compareGameDates(event.date, row.latestDate) >= 0);
    const sameDay = records.some(row => row.date === event.date && row.scope !== "local" && row.scope !== "regional");
    const election = due || sameDay || effects.has("election") || effects.has("election-schedule") || resolutions.length;
    // A later legacy office write must not skip the inauguration check just
    // because a certified result has already cleared the calendar deadline.
    const installed = new Set(list(world.politicalRecords).filter(item => item.polityKey === polityKey
      && item.kind === "leadership" && item.status === "confirmed" && item.result?.act === "inauguration")
      .map(item => item.result.electionId));
    for (const kind of ["head-of-state","head-of-government"]) {
      const latest = records.filter(row => row.scope === "national" && row.kind === kind && row.winnerId
        && !row.office && isCanonicalGameDate(row.date) && isCanonicalGameDate(event.date) && compareGameDates(row.date,event.date) <= 0)
        .sort((a,b) => compareGameDates(b.date,a.date))[0];
      if (!latest || installed.has(latest.id)) continue;
      const office = kind === "head-of-state" ? "headOfState" : "headOfGovernment";
      for (const row of officeRows) if (text(row.operation.office) === office || has(row.operation.patch,office))
        refuse(row, "This office requires a separate inauguration for its certified winner.");
    }
    // A bare schedule write cannot certify a count, and a bare office or
    // seat write cannot stand in for one. Independent polling can survive.
    if (election) for (const row of rows) {
      const op = row.operation;
      if (resolutions.includes(row) || officeRows.includes(row) || has(op.patch, "seats") || has(op.party, "seats")
        || op.op === "transfer-party-seats" || op.op === "dissolve-party"
        || ["legislatureSeats", "legislatureIndependentSeats", "legislatureVacancies"].some(key => has(op.patch, key))) {
        refuse(row, "An election requires a certified return and a separate act for any transfer of office.");
      }
    }
    // Initialisation of a new or sparse actor is not regime replacement.
    const established = Boolean(politicalSystemTypeOf(actor.politicalSystem) || actor.government.form);
    if (election || established && !effects.has("system")) {
      for (const row of systems) refuse(row, "An election or an ordinary cabinet decision cannot rewrite the constitution.");
    }
    const law = actor.government.constitution;
    if (!officeRows.length || election) continue;
    const group = rows.filter(row => officeRows.includes(row) || row.operation.op === "create-party" && !withheld.has(row.source));
    const admitted = preview(world, group, event.date);
    const patch = {};
    let reason = "";
    for (const { operation } of officeRows) {
      if (operation.scope && operation.scope !== "national" || event.scope && event.scope !== "national"
        || operation.patch?.scope && operation.patch.scope !== "national") {
        reason = "A local decision cannot change national offices.";
      }
      for (const office of offices) {
        const replacement = operation.op === "replace-leader" && text(operation.office) === office;
        if (!replacement && !has(operation.patch, office)) continue;
        if (has(patch, office)) reason = "Conflicting dispositions for a national office.";
        patch[office] = replacement ? operation.leader : operation.patch[office];
        if (patch[office] && !politicalOfficeholder(actor, patch[office])) reason = "The officeholder is ambiguous or has conflicting identifiers.";
      }
    }
    if (law && law.succession !== "unknown" && has(patch, law.office)
      && !sameOfficeholder(actor.government[law.office], patch[law.office])) {
      reason ||= "This office needs an explicit succession or certified election.";
    }
    if (!admitted || group.some(row => withheld.has(row.source))) reason ||= "A linked office or cabinet decision failed validation.";
    if (admitted) {
      const after = admitted.politicalActors.byPolity[polityKey].government;
      patch.rulingPartyIds = after.rulingPartyIds;
      patch.coalitionPartyIds = after.coalitionPartyIds;
      reason ||= closeOffices(actor, patch, event.date);
    }
    if (reason) for (const row of officeRows) refuse(row, reason);
  }
  return { operations: source.filter(packed => !withheld.has(packed)), refused: [...withheld.values()].filter(Boolean), reused };
}
