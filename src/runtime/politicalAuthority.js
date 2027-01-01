/*! erafield - dated offices and powers. AGPL-3.0-or-later. */
import { compareGameDates as cmp, isCanonicalGameDate as dateOK } from "./gameDates.js";
import { nameKey } from "../../server/nameKey.js";
import { visiblePoliticalObservation as visible } from "./politicalVisibility.js";

export const list = value => Array.isArray(value) ? value : [];
export const validKey = key => typeof key === "string" && key.length > 0 && key.length <= 768 &&
  key.trim() === key && !Array.from(key).some(c=>c.charCodeAt(0)<32) && !Object.hasOwn(Object.prototype,key) && key !== "prototype";
const nameOf = p => typeof p === "string" ? p : p?.name;
const sameIdentity=(a,b)=>{
  const left=a?.personId || a?.id,right=b?.personId || b?.id;
  return left && right ? left===right : !!nameOf(a) && nameOf(a)===nameOf(b);
};
const states = ["headOfState","headOfGovernment"];
export const publicPowers = ["speech","diplomacy","orders","appointment","command","vote","bargain"];
export const officeKey = (polity,slot) => JSON.stringify([polity,slot]);
export const activeOn = (row,date) => dateOK(date) && dateOK(row.from) && cmp(row.from,date)<=0 &&
  (!row.until || cmp(row.until,date)>0) && (!row.end || cmp(row.end,date)>0);
export const politicalOfficePersonId = (polityKey,slot,person) =>
  [person?.personId,person?.id].find(validKey) ||
  (validKey(nameOf(person)) ? "local:"+JSON.stringify([polityKey,slot,nameOf(person)]) : "");

// Only scenario editing and persistence may read a future schedule or an
// unannounced candidate list. Keep the same boundary for owner seat and GM lookups.
export function liveGovernment(government) {
  if (!government || typeof government!=="object") return government;
  const fields=["officePeople","officePersonIds","officeRules","officeDefinitions","officeSchedule","officeOrigins"];
  if (!fields.some(key=>Object.hasOwn(government,key))) return government;
  const copy={...government};
  for (const field of fields) delete copy[field];
  return copy;
}

// Older saves can have a dated term without a nested holder. Two
// independently named, explicitly linked profiles can corroborate that
// sparse row. A conflicting or merely similar name never suffices.
function publishedTerm(actor,slot,term,at) {
  if (!term || !dateOK(term.since) || !visible(term,at) || dateOK(at) && cmp(term.since,at)>0) return false;
  const leader=actor.leader,post=actor.government?.[slot];
  const named=post || (leader?.office===slot && leader);
  if (!named || !visible(named,at)) return false;
  const external=actor.government?.officePersonIds?.[slot];
  const explicit=[external,named?.personId,named?.id,term.holder?.personId,term.holder?.id]
    .filter(validKey);
  if (new Set(explicit).size>1) return false;
  if (term.holder) return !!visible(term.holder,at) && sameIdentity(term.holder,named);
  const id=post?.personId || post?.id;
  return validKey(id) && visible(leader,at) && (leader.personId || leader.id)===id &&
    (!leader.office || leader.office===slot) && nameOf(post)===nameOf(leader);
}

// The latest snapshot can postdate a reveal, intervention or historical
// lookup. Resolve the names from the dated tenures, including party offices.
export function datedPoliticalActor(world,key,date,actor) {
  const book=world?.politicalAuthority;
  if (!actor || !visible(actor,date)) return;
  const local=dateOK(date) ? Object.values(book?.offices || {}).filter(o=>o.polityKey===key) : [];
  const government=actor.government;
  const released=!government || visible(government,date);
  const copy={...actor,government:released?{...government}:{}};
  // A filtered party list cannot protect a party whose id, translated
  // name or abbreviation remains in an unfiltered coalition reference.
  const hidden=new Set();
  for (const field of ["parties","powerBlocs"]) {
    if (!Array.isArray(actor[field])) continue;
    copy[field]=actor[field].filter(item=>{
      if (visible(item,date)) return true;
      for (const name of [item?.id,item?.name,item?.shortName,item?.nameNative,item?.shortNameNative,...list(item?.aliases)])
        if (typeof name==="string" && nameKey(name)) hidden.add(nameKey(name));
      return false;
    }).map(item=>{
      if (!item.leader || visible(item.leader,date)) return item;
      const clean={...item};
      delete clean.leader;
      return clean;
    });
  }
  if (hidden.size) {
    for (const field of ["rulingPartyIds","coalitionPartyIds","rulingParties","coalition"]) {
      const entries=copy.government[field];
      if (!Array.isArray(entries)) continue;
      const shown=entries.filter(item=>typeof item==="string" && !hidden.has(nameKey(item)));
      if (shown.length!==entries.length) delete copy.government.coalitionName;
      copy.government[field]=shown;
    }
  }
  if (!visible(copy.politicalSystem,date)) delete copy.politicalSystem;
  for (const field of ["constitution","nextElection","electionRules","confidenceRules","autonomyRules"])
    if (!visible(copy.government[field],date)) delete copy.government[field];
  // Legacy saves may duplicate a title in the generic leader field without
  // duplicating its visibility restrictions. Apply the stricter boundary first.
  if (!visible(copy.leader,date)) delete copy.leader;
  const withheld=new Set();
  if (actor.officeTenure) {
    const tenure={};
    for (const slot of states) {
      const row=actor.officeTenure[slot];
      if (!row) continue;
      if (!released || !publishedTerm(actor,slot,row,date)) {
        withheld.add(slot);
        continue;
      }
      tenure[slot]=row;
    }
    if (Object.keys(tenure).length) copy.officeTenure=tenure;
    else delete copy.officeTenure;
  }
  for (const slot of states) {
    const holder=government?.[slot];
    if (released && !withheld.has(slot) && (!holder || visible(holder,date))) continue;
    if (copy.leader?.office===slot || sameIdentity(copy.leader,holder)) delete copy.leader;
    delete copy.government[slot];
    delete copy.government[slot+"Id"];
  }
  for (const o of local) {
    if (!publicPoliticalPost(actor,o.slot,date) || !released && states.includes(o.slot)) continue;
    const seats=book.tenures.filter(t=>visible(o,date) && t.officeId===o.id && t.capacity==="holder" && activeOn(t,date) &&
      visible(t,date) && visible(book.people[t.personId],date));
    const p=seats.length===1 && book.people[seats[0].personId];
    const linked=target=>{
      if (p) target.leader={name:p.name,id:p.id,office:o.slot};
      else delete target.leader;
    };
    if (states.includes(o.slot)) {
      if (p) copy.government[o.slot]={name:p.name,id:p.id,...(o.title && {title:o.title})};
      else delete copy.government[o.slot];
      if (Object.hasOwn(copy.government,o.slot+"Id")) {
        if (p) copy.government[o.slot+"Id"]=p.id;
        else delete copy.government[o.slot+"Id"];
      }
      if (copy.officeTenure?.[o.slot] && (!p || !sameIdentity(copy.officeTenure[o.slot].holder,p)))
        delete copy.officeTenure[o.slot];
    }
    if (o.leaderLink || o.slot==="leader") linked(copy);
    if (o.slot.startsWith("party:") || o.slot.startsWith("bloc:")) {
      const field=o.slot.startsWith("party:")?"parties":"powerBlocs";
      copy[field]=list(copy[field]).map(item=>{
        if (item.id!==o.slot.slice(o.slot.indexOf(":")+1)) return item;
        const row={...item};
        linked(row);
        return row;
      });
    }
  }
  return copy;
}

export function livePoliticalActor(actor) {
  const government=liveGovernment(actor?.government);
  return government===actor?.government ? actor : {...actor,government};
}

// Re-key only after a native rename. Do not equate a split or a merger with
// a spelling change. Source, person and tenure ids remain stable across names.
export function renamePoliticalRecords(world,from,to) {
  if (!world || !validKey(from) || !validKey(to) || from===to) return world;
  // A rename changes current routing, not event ids, decision ids, ballot
  // identities or the words in historical reports. No substring replacement.
  const migrate=rows=>rows.map(row=>{
    if (row?.polityKey!==from) return row;
    const updated={...row,polityKey:to};
    if (row.kind==="decision") updated.recordedPolityKey=row.recordedPolityKey || from;
    if (row.result?.polityKey===from) updated.result={...row.result,polityKey:to};
    return updated;
  });
  const calendar=world.politicalElectionCalendar;
  const affected=rows=>list(rows).some(row=>row?.polityKey===from);
  let next=world;
  if (affected(world.politicalRecords)) next={...world,politicalRecords:migrate(world.politicalRecords)};
  if (affected(calendar?.records) || affected(calendar?.pending))
    next={...next,politicalElectionCalendar:{...calendar,records:migrate(list(calendar.records)),pending:migrate(list(calendar.pending))}};
  return next;
}

export function renameAuthority(world,from,to) {
  if (!world || !validKey(from) || !validKey(to) || from===to) return world;
  world=renamePoliticalRecords(world,from,to);
  // A rename can precede the very first ledger entry. Calendar receipts
  // have already been bound to the opening key at article preparation.
  const actors=world.politicalActors?.byPolity;
  const g=(actors?.[from] || actors?.[to])?.government;
  if (!world.politicalAuthority && !list(g?.officeSchedule).length && !list(g?.officeRules).length &&
      !g?.officeDefinitions && !g?.officePersonIds && !g?.autonomyRules) return world;
  const prior=world.politicalAuthority || emptyAuthority();
  if (Object.values(prior.offices).some(o=>o.polityKey===to) || prior.memory[to])
    throw new Error("Political authority cannot be merged by renaming a polity.");
  const book=structuredClone(prior);
  for (const row of [...Object.values(book.offices),...book.tenures,...book.obligations,...book.history]) {
    if (row.polityKey===from) row.polityKey=to;
    if (row.observer===from) row.observer=to;
  }
  if (book.memory[from]) {
    book.memory[to]=book.memory[from];
    delete book.memory[from];
  }
  book.originalKeys ||= {};
  book.originalKeys[to]=politicalOriginKey(book,from);
  delete book.originalKeys[from];
  return {...world,politicalAuthority:book};
}

// The name left behind by a renamed country can be used again by a
// separate government. Never inherit that country's calendar or local IDs.
export function politicalOriginKey(book,key) {
  const aliases=book?.originalKeys;
  if (!aliases || aliases[key]) return aliases?.[key] || key;
  const reserved=new Set(Object.values(aliases));
  if (!reserved.has(key)) return key;
  let index=1,candidate;
  const occupied=new Set(Object.values(book.offices || {}).map(o=>o.polityKey));
  do candidate="new:"+(index++)+":"+key; while (reserved.has(candidate) || occupied.has(candidate) || aliases[candidate]);
  return candidate;
}
export const scopedOfficeKey=(book,key,slot)=>officeKey(politicalOriginKey(book,key),slot);

export function emptyAuthority() {
  return {version:1,people:{},offices:{},tenures:[],obligations:[],history:[],memory:{},decisions:{}};
}

// This data is stored separately from provider-facing operation patches.
// Legacy campaigns should still serialize without any authority field.
export function readAuthority(value) {
  if (value?.version !== 1 || !["people","offices","decisions","memory"].every(key =>
    value[key] && typeof value[key] === "object" && !Array.isArray(value[key]) &&
    Object.keys(value[key]).every(k=>key==="decisions" ? !Object.hasOwn(Object.prototype,k) : validKey(k))) || !["tenures","history","obligations"].every(k=>Array.isArray(value[k]))) return;
  const {people,offices,tenures,history,obligations} = value;
  if (value.originalKeys && !Object.entries(value.originalKeys).every(([k,v])=>validKey(k) && validKey(v))) return;
  if (!Object.entries(people).every(([id,p])=>p?.id===id && validKey(p.name) &&
    (!p.deathDate || dateOK(p.deathDate))) ||
    !Object.entries(offices).every(([id,o])=>o?.id===id && validKey(o.slot) && validKey(o.polityKey) &&
      Array.isArray(o.powers) && o.powers.every(p=>publicPowers.includes(p))) ||
    new Set(tenures.map(t=>t?.id)).size!==tenures.length ||
    !tenures.every(t=>t && typeof t.id==="string" && t.id.length>0 &&
      ["holder","acting","regent","control","claimant","recognition"].includes(t.capacity) &&
      t.polityKey===offices[t.officeId]?.polityKey && t.slot===offices[t.officeId]?.slot &&
      (!t.end || cmp(t.end,t.from)>=0) && (!t.until || cmp(t.until,t.from)>0) &&
      validKey(t.personId) && validKey(t.officeId) && people[t.personId] && offices[t.officeId] &&
      dateOK(t.from) && (!t.end || dateOK(t.end)) && (!t.until || dateOK(t.until)) &&
      Array.isArray(t.powers) && t.powers.every(p=>offices[t.officeId].powers.includes(p))) ||
    ![...history,...obligations].every(r=>r && dateOK(r.date) && validKey(r.polityKey) && (!r.due || dateOK(r.due)))) return;
  return value;
}

function parentOf(actor,slot) {
  if (typeof slot!=="string" || !/^(?:party|bloc):/.test(slot)) return;
  const collection=slot.startsWith("party:") ? actor?.parties : actor?.powerBlocs;
  const id=slot.slice(slot.indexOf(":")+1);
  return list(collection).find(org=>org?.id===id) || null;
}

// A chair is not public before the organisation itself. Recheck old
// books on every read so a pre-existing snapshot cannot disclose it.
export function publicPoliticalPost(actor,slot,date,office) {
  const parent=parentOf(actor,slot);
  return (!office || visible(office,date)) && (!actor || visible(actor,date)) && (!actor?.government || visible(actor.government,date)) &&
    (parent===undefined || parent===null && office?.publicBeforeDissolution===true &&
      dateOK(office.end) && dateOK(date) && cmp(date,office.end)<0 ||
      visible(parent,date) && (!parent.leader || visible(parent.leader,date)));
}

function posts(actor) {
  const gov = actor.government || {};
  const rows = states.map(slot=>[slot,gov[slot] || (actor.leader?.office === slot ? actor.leader : undefined)]);
  for (const [prefix,group] of [["party",actor.parties],["bloc",actor.powerBlocs]])
    for (const item of list(group)) if (validKey(item?.id)) rows.push([prefix+":"+item.id,item.leader]);
  if (actor.leader && !rows.some(([,p])=>p && sameIdentity(p,actor.leader)))
    rows.push(["leader",actor.leader]);
  for (const rule of list(gov.officeRules)) if (validKey(rule?.slot) && !/^(?:party|bloc):/.test(rule.slot) && !rows.some(([slot])=>slot===rule.slot))
    rows.push([rule.slot,undefined]);
  return rows;
}

function remember(book,p,id,date) {
  if (!validKey(id) || !validKey(nameOf(p)) || !visible(p,date) || (p.birthDate && (!dateOK(p.birthDate) || cmp(p.birthDate,date)>0))) return;
  const prior = book.people[id];
  if (prior && prior.name !== nameOf(p) && !list(prior.aliases).includes(nameOf(p))) return;
  const person = prior || (book.people[id]={id,name:nameOf(p),knownFrom:date});
  // A scenario roster can first be read at the date of the incident. A
  // separately verified opening title can establish an earlier public identity.
  if (person.knownFrom && cmp(date,person.knownFrom)<0) person.knownFrom=date;
  if (dateOK(p.birthDate)) person.birthDate=p.birthDate;
  if (dateOK(p.deathDate) && cmp(p.deathDate,date)<=0) person.deathDate=p.deathDate;
  if (p.termCounts && typeof p.termCounts==="object") person.termCounts={...p.termCounts,...person.termCounts};
  if (Array.isArray(p.aliases)) person.aliases=p.aliases.filter(validKey);
  return person;
}

// Seed only the affected jurisdiction. A shared explicit identity pulls in its
// other jurisdictions. Identical spellings never join different legacy posts.
export function seedOffices(book,world,key,date,linked,asOf=date) {
  const actor = world?.politicalActors?.byPolity?.[key];
  if (!validKey(key) || !actor || !visible(actor,asOf)) return;
  const gov = actor.government || {};
  if (!visible(gov,asOf)) return;
  // A single jump can span the first public appearance of a government.
  // Never project a newly visible post back to the start of that jump.
  const since=(origin,row)=>dateOK(row?.date) && cmp(row.date,origin)>0 ? row.date : origin;
  date=since(since(date,actor),gov);
  // Roster and office definitions are fixed scenario data. An observation
  // anchors their first appearance, with separate dates for changing holders.
  const baseline=gov.officeOrigins?.from;
  const observed=dateOK(baseline) && cmp(baseline,date)<=0 ? since(since(baseline,actor),gov) : date;
  const available=posts(actor).filter(([slot])=>publicPoliticalPost(actor,slot,asOf));
  const originKey=politicalOriginKey(book,key);
  if (linked && !available.some(([slot,p])=>
    (gov.officePersonIds?.[slot] || politicalOfficePersonId(originKey,slot,p))===linked)) return;
  if (originKey!==key) (book.originalKeys ||= {})[key]=originKey;
  for (const p of list(gov.officePeople)) {
    if (visible(p,asOf)) {
      const first=since(since(observed,p),{date:p.birthDate});
      if (cmp(first,asOf)<=0) remember(book,p,p?.id,first);
    }
  }
  for (const [slot,p] of available) {
    const id = scopedOfficeKey(book,key,slot);
    const personId = gov.officePersonIds?.[slot] || politicalOfficePersonId(originKey,slot,p);
    if (book.offices[id] || !validKey(id)) continue;
    const named = p || list(gov.officePeople).find(x=>x?.id===personId);
    if (named && !visible(named,asOf)) continue;
    // A verified term can begin after the recorded opening of this office.
    // A lookup before that date cannot import the eventual holder, including
    // through an empty ledger seeded on a legacy campaign's first lookup.
    const term=states.includes(slot) && actor.officeTenure?.[slot];
    if (term && !publishedTerm(actor,slot,term,asOf)) continue;
    const observation=gov.officeOrigins?.holders?.[slot];
    const verified=observation?.personId===personId && dateOK(observation?.from) &&
      cmp(observation.from,date)<=0 && visible(actor,observation.from) && visible(gov,observation.from);
    const first=since(since(verified?observation.from:!named || dateOK(named.date)?observed:date,named),parentOf(actor,slot));
    const from=term && cmp(term.since,first)>0 ? term.since : first;
    const office = {id,polityKey:key,slot,from,powers:slot.includes(":") ? ["speech","vote","bargain"] : publicPowers.slice(0,6)};
    const spec = gov.officeDefinitions?.[slot];
    if (Array.isArray(spec?.powers)) office.powers=[...new Set(spec.powers.filter(power=>publicPowers.includes(power)))];
    if (spec?.collective===true) office.collective=true;
    if (states.includes(slot) && named) {
      office.leaderLink=actor.leader?.office ? actor.leader.office===slot :
        sameIdentity(named,actor.leader) && (slot==="headOfState" || !sameIdentity(gov.headOfState,actor.leader));
      office.statsLink=slot==="headOfState" && world.countryStats?.[key]?.leader===nameOf(named);
      if (validKey(named.title)) office.title=named.title;
    }
    book.offices[id]=office;
    const person=remember(book,named,personId,from);
    if (person && !person.deathDate) book.tenures.push({id:"start:"+id,officeId:id,polityKey:key,slot,
      personId,capacity:"holder",from,powers:office.powers,basis:"opening"});
  }
}


// Bridge an already admitted legacy appointment exactly once. Never infer
// a death, a dismissal in another jurisdiction or a new constitutional rule.
export function reconcilePoliticalOffices(book,before,after,polityKey,date) {
  if (!book || !dateOK(date) || !before || !after) return;
  const previous=new Map(posts(before)), current=new Map(posts(after));
  for (const o of Object.values(book.offices)) {
    if (o.polityKey!==polityKey || !activeOn(o,date)) continue;
    const slot=o.slot,old=previous.get(slot),now=current.get(slot);
    const retired=/^(?:party|bloc):/.test(slot) && previous.has(slot) && !current.has(slot);
    const binding=before.government?.officePersonIds?.[slot];
    const replacement=now?.personId || now?.id;
    const same=binding && replacement ? binding===replacement : sameIdentity(old,now);
    if (!retired && (o.collective || !now && !old || same)) continue;
    if (now && !visible(now,date)) continue;
    const present=book.tenures.filter(t=>t.officeId===o.id && activeOn(t,date));
    const requested=politicalOfficePersonId(politicalOriginKey(book,polityKey),slot,now);
    if (present.some(t=>t.personId===requested && t.capacity==="holder")) continue;
    const person=now && remember(book,now,requested,date);
    if (now && (!person || person.deathDate && cmp(person.deathDate,date)<=0)) return false;
    const id=JSON.stringify(["appointment",o.id,date,requested,book.tenures.length]);
    // A dissolved organisation has no vacant chair to fill. Keep its
    // earlier terms for dated views, but end every current claim and duty.
    if (retired) {
      o.end=date;
      if (publicPoliticalPost(before,slot,date)) o.publicBeforeDissolution=true;
    }
    for (const t of present) if (retired || ["holder","acting","regent"].includes(t.capacity))
      Object.assign(t,{end:date,endedBy:id});
    if (person) {
      book.tenures.push({id,officeId:o.id,polityKey,slot,personId:person.id,capacity:"holder",
        from:date,powers:o.powers,basis:"confirmed appointment"});
      person.termCounts ||= {};
      person.termCounts[o.id]=(person.termCounts[o.id] || 0)+1;
    }
    for (const due of book.obligations) if (due.officeId===o.id && !due.closed &&
      (retired || person || due.kind==="review" && present.some(t=>t.personId===due.personId)))
      Object.assign(due,{closed:date,resolvedBy:id});
    const ids=after.government?.officePersonIds;
    if (ids && Object.hasOwn(ids,slot)) {
      if (person) ids[slot]=person.id;
      else delete ids[slot];
    }
    book.history.push({id:"authority:"+id,date,kind:person?"appointment":"vacancy",slot,polityKey,
      title:person ? person.name+" takes office" : retired ? "Office dissolved" : "Office vacant",description:polityKey+" · "+slot,status:"confirmed"});
  }
  return true;
}

export function unavailable(book,id,date) {
  const person=book.people[id];
  if (!person || !visible(person,date) || (person.knownFrom && cmp(person.knownFrom,date)>0) ||
      person.deathDate && cmp(person.deathDate,date)<=0) return true;
  return list(person.absences).some(entry=>activeOn(entry,date));
}
const effective = (book,t,date) => activeOn(t,date) && visible(t,date) && !unavailable(book,t.personId,date) &&
  ["holder","acting","regent"].includes(t.capacity);
export function canExercisePoliticalPower(world,{polityKey,slot,personId,power,date,territory}) {
  if (!dateOK(date) || ![personId,polityKey,slot].every(validKey) || !publicPowers.includes(power)) return false;
  const book=world?.politicalAuthority || emptyAuthority();
  const id=scopedOfficeKey(book,polityKey,slot);
  const actor=world?.politicalActors?.byPolity?.[polityKey];
  if (!publicPoliticalPost(actor,slot,date,book.offices[id])) return false;
  if (!book.offices[id]) {
    const shadow=structuredClone(book);
    seedOffices(shadow,world,polityKey,date);
    return !!shadow.offices[id] && canExercisePoliticalPower({politicalAuthority:shadow},{polityKey,slot,personId,power,date,territory});
  }
  if (book.offices[id].polityKey!==polityKey || !activeOn(book.offices[id],date)) return false;
  const eligible = book.tenures.filter(t=>t.officeId===id && effective(book,t,date) &&
    t.powers.includes(power) && (!t.territory || t.territory===territory));
  const deputies=eligible.filter(t=>t.capacity!=="holder");
  if (book.offices[id].collective) {
    // A delegate exercises only their principal's share of a collective
    // mandate. Co-holders retain their own powers and territorial scope.
    return eligible.some(t=>t.personId===personId && (t.capacity!=="holder" ||
      !deputies.some(d=>d.principalId===personId)));
  }
  const acting=deputies.length ? deputies : eligible;
  return acting.length===1 && acting[0].personId===personId;
}

export function politicalAuthorityView(world,polityKey,date) {
  const empty={offices:[],obligations:[],history:[]};
  const book=world?.politicalAuthority;
  if (!book || !dateOK(date)) return empty;
  const actor=world?.politicalActors?.byPolity?.[polityKey];
  const published=r=>{
    const slot=r.slot || book.offices[r.officeId]?.slot;
    return publicPoliticalPost(actor,slot,date,slot && book.offices[scopedOfficeKey(book,polityKey,slot)]);
  };
  const local=r=>r.polityKey===polityKey && visible(r,date) && published(r);
  const history=book.history.filter(local);
  const obligations=book.obligations.filter(r=>local(r) && (!r.closed || cmp(r.closed,date)>0))
    .map(r=>{
      const copy={...r};
      delete copy.closed;
      delete copy.resolvedBy;
      if (copy.reviewed && cmp(copy.reviewed,date)>0) delete copy.reviewed;
      return copy;
    });
  const offices=Object.values(book.offices).filter(o=>o.polityKey===polityKey && activeOn(o,date) && published(o)).map(o=>{
    const holders=book.tenures.filter(t=>t.officeId===o.id && activeOn(t,date) && visible(t,date) &&
      visible(book.people[t.personId],date)).map(t=>({
      personId:t.personId,name:book.people[t.personId].name,capacity:t.capacity,from:t.from,
      absence:list(book.people[t.personId].absences).find(row=>activeOn(row,date))?.kind,
      suspended:unavailable(book,t.personId,date),scope:t.powers,
      powers:effective(book,t,date)?t.powers.filter(power=>canExercisePoliticalPower(world,{
        personId:t.personId,polityKey,slot:o.slot,date,power,territory:t.territory})):[],
      ...(t.until && {until:t.until}),...(t.territory && {territory:t.territory}),...(t.observer && {observer:t.observer})}));
    const interim=holders.find(t=>!t.suspended && ["acting","regent"].includes(t.capacity));
    const legal=holders.find(t=>t.capacity==="holder");
    const status=history.findLast(r=>r.slot===o.slot)?.status==="disputed" ? "disputed" :
      interim?.capacity || (legal ? legal.suspended ? "suspended" : "confirmed" :
        obligations.some(r=>r.officeId===o.id) ? "pending" : "vacant");
    return {id:o.id,slot:o.slot,holders,status};
  });
  return {offices,obligations,history};
}

// Compatibility projection for readers still consuming the canonical actor.
// Legal titles stay with their holders during a temporary delegation.
export function projectOffices(world,book,touched,date) {
  const actors=world.politicalActors.byPolity;
  for (const id of touched) {
    const {polityKey,slot}=book.offices[id], actor=actors[polityKey];
    if (!actor) continue;
    const legal=book.tenures.filter(t=>t.officeId===id && activeOn(t,date) && t.capacity==="holder");
    const holder=legal.length===1 && book.people[legal[0].personId];
    const gov=actor.government ||= {};
    const [prefix,...parts]=slot.split(":");
    const org=list(prefix==="party"?actor.parties:prefix==="bloc"?actor.powerBlocs:[]).find(o=>o.id===parts.join(":"));
    const target=states.includes(slot)?gov:slot==="leader"?actor:org;
    const field=target===gov?slot:"leader";
    const was=target?.[field];
    const office=book.offices[id];
    const title=office.title || was?.title;
    if (holder && (gov.officePersonIds?.[slot] || politicalOfficePersonId(politicalOriginKey(book,polityKey),slot,was))===holder.id && was) continue;
    const next=holder && {id:holder.id,name:holder.name,...(title && {title})};
    if (target) {
      if (next) target[field]=next;
      else delete target[field];
    }
    if (gov.officePersonIds && Object.hasOwn(gov.officePersonIds,slot)) {
      if (holder) gov.officePersonIds[slot]=holder.id;
      else delete gov.officePersonIds[slot];
    }
    if (office.leaderLink) {
      if (next) actor.leader={...next,office:slot};
      else delete actor.leader;
    }
    const stats=world.countryStats?.[polityKey];
    if (stats && office.statsLink) {
      if (next) stats.leader=next.name;
      else delete stats.leader;
    }
  }
}

// A confirmed death can involve several crowns but still belong to a
// different person from the one in this government's public record.
export function distinctOfficeholders(world,key,actor,date) {
  const book=world?.politicalAuthority;
  if (!book || !dateOK(date) || !actor?.government) return [];
  const notes=new Set(),profiles=world.politicalActors?.byPolity || {};
  for (const t of book.tenures) {
    if (!t.endedBy || t.capacity!=="holder" || !states.includes(t.slot) || !visible(t,date) ||
        !dateOK(t.end) || cmp(t.end,date)>0) continue;
    const person=book.people[t.personId], source=profiles[t.polityKey];
    if (!person || person.deathDate!==t.end || !visible(person,date) || !source ||
        !publicPoliticalPost(source,t.slot,date,book.offices[t.officeId])) continue;
    const {name}=person;
    if (!book.history.some(row=>row.kind==="death" && row.date===t.end && row.sourceId===t.endedBy &&
        row.polityKey===t.polityKey && row.slot===t.slot && visible(row,date))) continue;
    // In a country affected by the death, check other public titles too.
    // In all other countries only this government's own title is relevant.
    const keys=t.polityKey===key ? Object.keys(profiles) : [key];
    for (const country of keys) {
      const current=profiles[country];
      if (country===t.polityKey || !current?.government) continue;
      if (country!==key && !states.some(slot=>nameOf(current.government[slot])===name)) continue;
      const projection=country===key ? actor : datedPoliticalActor(world,country,date,current);
      for (const slot of states) {
        const incumbent=projection?.government?.[slot];
        if (nameOf(incumbent)!==name || !visible(incumbent,date) ||
            !publicPoliticalPost(current,slot,date,book.offices[scopedOfficeKey(book,country,slot)])) continue;
        const id=current.government.officePersonIds?.[slot] || incumbent.personId || incumbent.id;
        if (!validKey(id) || id===t.personId) continue;
        const title=slot==="headOfState"?"head of state":"head of government";
        notes.add(name+" remains the "+title+" of "+country+". The death in "+t.polityKey+
          " on "+t.end+" was a different person with the same name.");
        if (notes.size===3) return [...notes];
      }
    }
  }
  return [...notes];
}

