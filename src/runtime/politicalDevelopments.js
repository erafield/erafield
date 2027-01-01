/*! erafield - resolve public developments on a detached, dated campaign. AGPL-3.0-or-later. */
import { compareGameDates as cmp, isCanonicalGameDate as dateOK } from "./gameDates.js";
import { visiblePoliticalObservation as visible } from "./politicalVisibility.js";
import { resolveSuccession, resolveSimultaneousTransfers } from "./politicalSuccession.js";
import { list,validKey,activeOn,emptyAuthority,scopedOfficeKey,seedOffices,projectOffices,
  canExercisePoliticalPower,readAuthority,publicPoliticalPost } from "./politicalAuthority.js";
import { applyPoliticalActorOperation } from "./politicalActorOps.js";
import { reconcilePoliticalOffices,renameAuthority,renamePoliticalRecords,politicalOriginKey } from "./politicalAuthority.js";
import { applyPoliticalRecords } from "./politicalDecisionRecords.js";
import { advanceElectionCalendar } from "./politicalElectionCalendar.js";
import { politicalCalendar, runCabinets, partyAct, updateDuties } from "./politicalAuthorityCalendar.js";

const life=["death","detention","incapacity","recovery","release"];
const changeKinds=[...life,"resignation","abdication","deposition","appointment","control","claim","recognition","delegation"];
const phase=r=>r.kind==="death"?0:r.kind==="expiry"?1:life.includes(r.kind)?2:
  ["resignation","abdication","deposition"].includes(r.kind)?3:r.kind==="appointment"?4:r.kind==="recognition"?6:r.kind==="exercise"?7:5;
const order=(a,b)=>phase(a)-phase(b) || (a.id<b.id?-1:a.id>b.id?1:0);
const onDay=(t,date)=>activeOn(t,date) || !t.end && t.until===date;
const subjects=(book,r)=>Object.values(book.offices).filter(o=>activeOn(o,r.date)).filter(o=>life.includes(r.kind) ?
  book.tenures.some(t=>t.officeId===o.id && t.personId===r.personId && onDay(t,r.date)) ||
  r.kind==="death" && book.obligations.some(job=>job.officeId===o.id && !job.closed &&
    job.personId===r.personId && ["consent","appointment","review"].includes(job.kind)) :
  o.id===scopedOfficeKey(book,r.polityKey,r.slot));
const labels={headOfState:"head of state",headOfGovernment:"head of government",leader:"political leader"};
const describe={death:"has died",resignation:"has resigned",abdication:"has abdicated",detention:"is in custody",
  release:"has been released",incapacity:"cannot perform official duties",recovery:"has returned to duty",
  deposition:"faces removal",claim:"claims the office",control:"has taken effective control",
  recognition:"has received recognition",expiry:"reaches the end of a mandate",appointment:"is nominated",delegation:"receives delegated duties"};

export function scheduledDevelopments(world,origin,target) {
  const rows=[];
  for (const [polityKey,actor] of Object.entries(world.politicalActors?.byPolity || {})) {
    if (!validKey(polityKey) || !visible(actor,target) || !visible(actor.government,target)) continue;
    for (const row of list(actor.government.officeSchedule)) {
      if (!validKey(row?.id) || !changeKinds.includes(row.kind) || !dateOK(row.date) ||
          cmp(row.date,origin)<0 || !visible(row,target) || !validKey(row.personId || row.successorId)) continue;
      const id="scheduled:"+JSON.stringify([politicalOriginKey(world.politicalAuthority,polityKey),row.id]);
      if (!world.politicalAuthority?.decisions?.[id]) rows.push({...row,id,polityKey,source:"scenario",eventId:undefined});
    }
  }
  return rows;
}

// A long jump can contain a roster entry first observed after an
// earlier incident. Existence at the end of the jump cannot prove identity
// on the incident date, including during the simultaneous-death prepass.
function knownOn(book,id,date) {
  const p=book.people[id];
  return p && visible(p,date) && (!p.knownFrom || cmp(p.knownFrom,date)<=0) && (!p.birthDate || cmp(p.birthDate,date)<=0);
}

function lifeEvent(book,r) {
  const p=book.people[r.personId];
  if (!p || p.deathDate && cmp(p.deathDate,r.date)<0) return false;
  if (r.kind==="death") {
    p.deathDate=r.date;
    return true;
  }
  const ends={release:"detention",recovery:"incapacity"};
  const kind=ends[r.kind] || r.kind;
  const prior=list(p.absences).find(x=>x.kind===kind && activeOn(x,r.date));
  if (ends[r.kind]) {
    if (!prior) return false;
    prior.end=r.date;
  } else if (!prior) (p.absences ||= []).push({from:r.date,kind,sourceId:r.id});
  return true;
}

function recordOffice(book,r,o,answer) {
  const {date,kind,eventId}=r;
  const name=book.people[r.successorId || r.personId]?.name || o.polityKey;
  const label=labels[o.slot] || o.slot;
  const grants=list(answer.grants).map(g=>book.people[g.personId]?.name+" ("+g.capacity+")"+
    (g.territory?" in "+g.territory:"")+(g.until?" until "+g.until:""));
  const title=name+" "+describe[kind]+(kind==="death"?" · "+o.polityKey:"");
  const parts=[o.polityKey+" · "+label,grants.join(", "),answer.reason,
    ...list(answer.obligations).map(x=>[x.reason===answer.reason?"":x.reason,x.due && "due "+x.due].filter(Boolean).join(" "))];
  const description=[...new Set(parts.filter(Boolean).map(part=>part.replace(/[. ]+$/,"")))].join(". ")+".";
  book.history.push({id:"authority:"+JSON.stringify([r.id,o.id]),sourceId:r.id,eventId,date,kind,
    polityKey:o.polityKey,slot:o.slot,title,description,status:answer.status});
}

function resolveOffice(book,world,r,o,touched) {
  const {date,kind}=r;
  const actor=world.politicalActors.byPolity[o.polityKey];
  const otherRules=list(actor?.government?.officeRules)
    .filter(rule=>visible(rule,date) && publicPoliticalPost(actor,rule.slot,date) &&
      (rule.source!=="generated" || rule.accepted===true) &&
      (!rule.from || cmp(rule.from,date)<=0) && (!rule.until || cmp(rule.until,date)>0));
  const rules=otherRules.filter(rule=>rule?.slot===o.slot);
  const context={date,trigger:kind,office:o,rules,people:book.people,
    tenures:book.tenures.filter(t=>activeOn(t,date) || (t.id===r.tenureId || kind==="death" && t.personId===r.personId) && onDay(t,date)),
    obligations:book.obligations.filter(x=>x.officeId===o.id && !x.closed),event:r,polityKey:o.polityKey};
  // Recognition requires a publicly established position on the observation
  // date. Do not let an excluded claim create a competing recognition either.
  // Expiry and death still close the underlying tenures independently.
  if (kind==="recognition") context.tenures=context.tenures.filter(t=>visible(t,date));
  if (kind==="appointment" && r.alternatives.some(row=>row.slot!==o.slot)) {
    context.otherOffices=Object.fromEntries(Object.entries(book.offices).filter(([,office])=>
      office.polityKey===o.polityKey && activeOn(office,date) && publicPoliticalPost(actor,office.slot,date)));
    context.otherRules=otherRules;
    context.otherObligations=book.obligations.filter(x=>x.polityKey===o.polityKey && !x.closed);
  }
  const resolve=event=>resolveSuccession({...context,event});
  let answer=["appointment","delegation"].includes(kind)
    ? resolveSimultaneousTransfers(context,r.alternatives) : resolve(r);
  if (kind==="recognition" && answer.status==="confirmed" && list(r.alternatives).length) {
    // Conflicting functions cannot be assigned by source ordering. Preserve
    // any independently established, uncontested functions of this observer.
    const conflicts=new Set(r.alternatives.filter(other=>resolve(other).status==="confirmed")
      .flatMap(other=>other.powers ?? o.powers));
    if (conflicts.size) {
      const remaining=(r.powers ?? o.powers).filter(power=>!conflicts.has(power));
      answer={...(remaining.length ? resolve({...r,powers:remaining}) : {}),status:"disputed",
        reason:"Conflicting recognition in the same jurisdiction."};
    }
  }
  if (answer.status==="rejected" && kind!=="death" && kind!=="expiry") return answer.status;
  const end=new Set(list(answer.endIds));
  for (const t of book.tenures) if (t.officeId===o.id && !t.end && (end.has(t.id) ||
      kind==="death" && t.personId===r.personId || kind==="expiry" && t.id===r.tenureId)) {
    t.end=date;
    t.endedBy=r.id;
  }
  for (const [i,grant] of list(answer.grants).entries()) {
    const p=book.people[grant.personId];
    if (!p || p.deathDate && cmp(p.deathDate,date)<=0) throw new Error("Invalid successor.");
    const id=JSON.stringify([r.id,o.id,i]);
    book.tenures.push({...grant,id,slot:o.slot,officeId:o.id,polityKey:o.polityKey,from:date,sourceId:r.id,
      powers:list(grant.powers).filter(power=>o.powers.includes(power))});
    if (grant.capacity==="holder") {
      p.termCounts ||= {};
      p.termCounts[o.id]=(p.termCounts[o.id] || 0)+1;
    }
  }
  updateDuties(book,answer,{...r,polityKey:o.polityKey},o.slot,o.id);
  recordOffice(book,r,o,answer);
  touched.add(o.id);
  return answer.status;
}

function dependsOn(row,id,rows) {
  const pending=[...list(row.requires)],visited=new Set();
  while (pending.length) {
    const current=pending.pop();
    if (current===id) return true;
    if (visited.has(current)) continue;
    visited.add(current);
    pending.push(...list(rows.find(r=>r.id===current)?.requires));
  }
  return false;
}

function change(book,world,r,rows,touched) {
  if (r.requires && (!Array.isArray(r.requires) || !r.requires.every(id=>book.decisions[id]?.status==="confirmed"))) return "deferred";
  if (r.kind==="exercise") return canExercisePoliticalPower(world,r)?"confirmed":"rejected";
  if (!validKey(r.personId || r.successorId) || !knownOn(book,r.personId || r.successorId,r.date)) return "rejected";
  const offices=subjects(book,r).filter(o=>publicPoliticalPost(world.politicalActors?.byPolity?.[o.polityKey],o.slot,r.date));
  if (life.includes(r.kind)) {
    if (!lifeEvent(book,r)) return "rejected";
  } else if (!offices.length) return "rejected";
  const results=[];
  for (const o of offices) {
    // A dependent handover is a sequence, not a simultaneous contest.
    // Dry-run eligible rivals under exactly the same dated law and roster.
    const alternatives=["appointment","delegation","recognition"].includes(r.kind) ? rows.filter(other=>
      other.id!==r.id && other.kind===r.kind && other.polityKey===o.polityKey &&
      (other.slot===o.slot || r.kind==="appointment" &&
        (other.successorId || other.personId)===(r.successorId || r.personId)) &&
      (!other.requires || Array.isArray(other.requires) && other.requires.every(id=>book.decisions[id]?.status==="confirmed")) &&
      !dependsOn(r,other.id,rows) && !dependsOn(other,r.id,rows) &&
      (r.kind!=="recognition" || !o.collective && other.observer===r.observer && other.territory===r.territory &&
       (other.successorId || other.personId)!==(r.successorId || r.personId) &&
       list(other.powers ?? o.powers).some(p=>list(r.powers ?? o.powers).includes(p)))) : [];
    results.push(resolveOffice(book,world,{...r,disputed:false,alternatives},o,touched));
  }
  // Life facts stand independently of a contested or pending vacancy.
  if (life.includes(r.kind)) return "confirmed";
  return results[0] || "rejected";
}

// Callers pass only native decisions or rows admitted at the turn boundary.
// Source ids, rather than story positions, make rerunning a turn idempotent.
export function advancePoliticalAuthority(input,developments=[],options={}) {
  const {originDate:origin,targetDate:target,originWorld=input,players=[]}=options;
  if (!dateOK(origin) || !dateOK(target) || cmp(target,origin)<0) return input;
  const prior=readAuthority(options.events ? originWorld.politicalAuthority : input.politicalAuthority);
  if ((options.events ? originWorld : input).politicalAuthority && !prior) return input;
  const unique=new Map();
  const kept=options.partialReveal ? retainedSchedule(options.events) : null;
  const schedule=scheduledDevelopments(originWorld,origin,target).filter(r=>!kept || kept.has(r.id));
  for (const r of [...schedule,...list(developments)]) {
    if (!r || !validKey(r.id) || !validKey(r.polityKey) || !originWorld.politicalActors?.byPolity?.[r.polityKey] ||
        !dateOK(r.date) || cmp(r.date,origin)<0 || !visible(r,target) || prior?.decisions[r.id] ||
        !(changeKinds.includes(r.kind) || r.kind==="exercise" || partyAct(r.kind))) continue;
    if (!unique.has(r.id)) unique.set(r.id,r);
  }
  const rows=[...unique.values()];
  // Snapshot configured offices on the first observed turn, not the turn
  // a death happens to occur in. Leave unconfigured legacy worlds untouched.
  const configured=Object.entries(originWorld.politicalActors?.byPolity || {}).filter(([,actor])=>{
    const g=actor?.government;
    return g && (list(g.officeRules).length || list(g.officeSchedule).length ||
      Object.keys(g.officeDefinitions || {}).length || Object.keys(g.officePersonIds || {}).length);
  });
  if (!prior && !rows.length && !configured.length && !Object.values(input.politicalActors?.byPolity || {}).some(a=>a?.government?.autonomyRules)) return input;
  const book=prior?structuredClone(prior):emptyAuthority();
  for (const [key] of configured) seedOffices(book,originWorld,key,origin,undefined,target);
  const changes=list(options.events).flatMap(e=>dateOK(e?.date) && cmp(e.date,origin)>=0 && cmp(e.date,target)<=0 ?
    list(e.impacts?.politicalActorOps).filter(op=>validKey(op?.polityKey) &&
      originWorld.politicalActors?.byPolity?.[op.polityKey] && input.politicalActors?.byPolity?.[op.polityKey] &&
      (originWorld.politicalActors.byPolity[op.polityKey].government?.autonomyRules || book.memory[op.polityKey] ||
       book.obligations.some(o=>o.polityKey===op.polityKey && !o.closed && !o.officeId) ||
       rows.some(r=>r.polityKey===op.polityKey || life.includes(r.kind)) ||
       Object.values(book.offices).some(o=>o.polityKey===op.polityKey)))
      .map(op=>({date:e.date,op,eventId:e.id})) : []);
  const next=politicalCalendar(book,input,[...rows,...changes],origin,target);
  let date=next();
  if (!date) {
    // A quiet turn is not an office event. Keep only the first observation
    // of an occupied post on its owning profile, never a speculative ledger
    // or a future candidate. A different incumbent cannot inherit this date.
    if (!configured.length || cmp(target,origin)<=0) return input;
    if (prior && (Object.keys(prior.people).length!==Object.keys(book.people).length ||
        Object.keys(prior.offices).length!==Object.keys(book.offices).length)) return {...input,politicalAuthority:book};
    let byPolity;
    for (const [key] of configured) {
      const actor=input.politicalActors.byPolity[key],g=actor?.government;
      if (!g || !visible(actor,target) || !visible(g,target) || prior && Object.values(prior.offices).some(o=>o.polityKey===key)) continue;
      const from=dateOK(g.officeOrigins?.from) && cmp(g.officeOrigins.from,origin)<=0 ? g.officeOrigins.from : origin;
      const holders={...g.officeOrigins?.holders};
      let changed=from!==g.officeOrigins?.from;
      for (const t of book.tenures) if (t.polityKey===key && t.basis==="opening" && t.capacity==="holder" &&
          holders[t.slot]?.personId!==t.personId) {
        holders[t.slot]={personId:t.personId,from:t.from};
        changed=true;
      }
      if (!changed) continue;
      byPolity ||= {...input.politicalActors.byPolity};
      byPolity[key]={...actor,government:{...g,officeOrigins:{from,holders}}};
    }
    return byPolity ? {...input,politicalActors:{...input.politicalActors,byPolity}} : input;
  }
  const world={...input,politicalAuthority:book,politicalActors:structuredClone(input.politicalActors),
    ...(input.countryStats && {countryStats:structuredClone(input.countryStats)})};
  const playerKeys=new Set(players);
  const starting=new Set(changes.map(r=>r.op.polityKey));
  for (const key of starting) {
    world.politicalActors.byPolity[key]=structuredClone(originWorld.politicalActors.byPolity[key]);
    seedOffices(book,originWorld,key,origin);
  }
  const touched=new Set();
  while (date) {
    const today=rows.filter(r=>r.date===date);
    for (const t of book.tenures) if (!t.end && t.until===date) {
      today.push({id:"expiry:"+t.id,kind:"expiry",tenureId:t.id,personId:t.personId,
        date,slot:t.slot,polityKey:t.polityKey,source:"calendar"});
    }
    for (const r of today) {
      seedOffices(book,world,r.polityKey,origin,undefined,date);
      // Establish the other titles at first contact, even for a purely
      // local act. Waiting until a later death makes the opening title depend
      // on how many separate time advances preceded that death.
      if (!partyAct(r.kind) && validKey(r.personId) && book.people[r.personId]) {
        for (const key of Object.keys(originWorld.politicalActors.byPolity))
          if (key!==r.polityKey) seedOffices(book,world,key,origin,r.personId,date);
      }
    }
    const changed=new Set();
    for (const {op,eventId} of changes.filter(change=>change.date===date)) {
      const key=op.polityKey, before=world.politicalActors.byPolity[key];
      let args;
      try { args=JSON.parse(op.argsJson); } catch { continue; }
      const result=applyPoliticalActorOperation({politicalActors:world.politicalActors},
        {...args,op:op.op,polityKey:key},{eventDate:date,strictElectionTransitions:true});
      if (!result.applied) continue;
      const length=book.history.length;
      const trial=structuredClone(book);
      if (reconcilePoliticalOffices(trial,before,result.actor,key,date)===false) {
        world.politicalActors.byPolity[key]=before;
        continue;
      }
      Object.assign(book,trial);
      if (["set-government","set-political-system"].includes(op.op)) changed.add(key);
      for (const report of book.history.slice(length)) report.eventId=eventId;
    }
    // A chain cannot appoint someone else who dies in the same phase.
    for (const r of today) if (r.kind==="death" && knownOn(book,r.personId,date) && !book.people[r.personId].deathDate &&
      (!r.requires || Array.isArray(r.requires) && r.requires.every(id=>book.decisions[id]?.status==="confirmed")))
      book.people[r.personId].deathDate=date;
    // Dependencies override phase order. Process a dependency cycle only as
    // unresolved requests, never let source id order select a winner.
    const pending=[...today].sort(order);
    const ordered=[];
    while (pending.length) {
      const index=pending.findIndex(r=>!list(r.requires).some(id=>pending.some(p=>p.id===id)));
      if (index<0) {
        for (const row of pending) book.decisions[row.id]={date,status:"deferred",eventId:row.eventId};
        break;
      }
      ordered.push(...pending.splice(index,1));
    }
    for (const r of ordered) {
      if (partyAct(r.kind) || book.decisions[r.id] || r.kind==="expiry" && book.tenures.some(t=>t.id===r.tenureId && t.end)) continue;
      const status=change(book,world,r,today,touched);
      book.decisions[r.id]={date,status,eventId:r.eventId};
    }
    projectOffices(world,book,touched,date);
    touched.clear();
    const cabinetRows=[];
    for (const r of ordered.filter(row=>partyAct(row.kind))) {
      if (r.requires && (!Array.isArray(r.requires) || !r.requires.every(id=>book.decisions[id]?.status==="confirmed")))
        book.decisions[r.id]={date,status:"deferred",eventId:r.eventId};
      else cabinetRows.push(r);
    }
    runCabinets(world,book,date,cabinetRows,playerKeys,date.endsWith("-01") && cmp(date,origin)>0,changed);
    for (const r of cabinetRows) book.decisions[r.id] ??= {date,status:"deferred",eventId:r.eventId};
    for (const o of book.obligations) if (o.due && !o.closed && !o.reviewed && cmp(o.due,date)<=0) {
      o.reviewed=date;
      book.history.push({id:"authority:due:"+o.id,date,kind:o.kind,slot:o.slot,polityKey:o.polityKey,
        title:"Decision due in "+o.polityKey,description:o.reason,status:"pending"});
    }
    date=next();
  }
  return world;
}

// A turn can contain several public changes on the same day. Only replay
// the source named by each retained receipt, including all linked offices.
// Calendared changes remain pending for a subsequent advance after a cut.
function retainedSchedule(events) {
  const sources=new Set();
  for (const event of list(events)) for (const row of list(event?.politicalDevelopments)) {
    if (row?.source==="scenario") sources.add(row.id);
    if (row?.source!=="calendar" || !row.id?.startsWith?.("authority:[")) continue;
    try {
      const pair=JSON.parse(row.id.slice("authority:".length));
      if (Array.isArray(pair) && pair.length===2 && typeof pair[0]==="string") sources.add(pair[0]);
    } catch { /* an unbound report cannot authorise an office change */ }
  }
  return sources;
}

export function developmentsFor(events) {
  return list(events).flatMap(e=>visible(e,e.date) && dateOK(e.date) ? list(e.politicalDevelopments)
    .filter(r=>r?.source==="turn" && ["claim","exercise","withdraw_support","bargain"].includes(r.kind))
    .map(r=>({...r,eventId:e.id,date:e.date})) : []);
}

export function linkAuthorityReports(world,events) {
  const book=world.politicalAuthority;
  if (!book) return world;
  const reports=new Map(book.history.map(row=>[row.id,row]));
  const sources=new Map();
  for (const event of events) for (const part of list(event.politicalDevelopments)) {
    if (part?.source==="calendar") {
      const row=reports.get(part.id);
      if (row && row.date===event.date && row.polityKey===part.polityKey)
        sources.set(row.sourceId || row.id,event.id);
    } else if (part?.source==="scenario" && book.decisions[part.id]?.date===event.date)
      sources.set(part.id,event.id);
  }
  if (!sources.size) return world;
  return {...world,politicalAuthority:{...book,history:book.history.map(row=>{
    const eventId=sources.get(row.sourceId || row.id);
    return eventId && !row.eventId ? {...row,eventId} : row;
  })}};
}

export function advancePoliticalTurn(world,events,options) {
  const through = options?.targetDate;
  let retained = through ? list(events).filter(event => event?.date && cmp(event.date,through) <= 0) : events;
  const recorded = applyPoliticalRecords(world,retained);
  let elected=advanceElectionCalendar(recorded,retained,options);
  let originWorld=options?.originWorld || elected;
  for (const {from,to} of list(options?.renames)) {
    // Calendar advancement starts from the original chamber. Apply the
    // authoritative rename to its new receipts as well as the old records.
    elected=renamePoliticalRecords(elected,from,to);
    const source=originWorld.politicalActors?.byPolity?.[from];
    if (!source || originWorld.politicalActors.byPolity[to]) continue;
    const byPolity={...originWorld.politicalActors.byPolity,[to]:{...source,polityKey:to}};
    delete byPolity[from];
    originWorld=renameAuthority({...originWorld,politicalActors:{...originWorld.politicalActors,byPolity}},from,to);
    // Re-route references only on the private replay projection. Sources
    // and archived articles keep their original identity and wording.
    const route=r=>r?.polityKey===from?{...r,polityKey:to}:r;
    retained=list(retained).map(e=>({...e,
      ...(e.politicalDevelopments && {politicalDevelopments:list(e.politicalDevelopments).map(route)}),
      ...(e.impacts?.politicalActorOps && {impacts:{...e.impacts,politicalActorOps:list(e.impacts.politicalActorOps).map(route)}}),
    }));
  }
  return linkAuthorityReports(advancePoliticalAuthority(elected,developmentsFor(retained),{...options,originWorld,events:retained}),retained);
}

