/*! erafield - political deadlines independent of story count. AGPL-3.0-or-later. */
import { addGameMonths, compareGameDates as cmp, isCanonicalGameDate as dateOK } from "./gameDates.js";
import { visiblePoliticalObservation as visible } from "./politicalVisibility.js";
import { applyPoliticalActorOperation } from "./politicalActorOps.js";
import { resolvePoliticalAutonomy } from "./politicalAutonomy.js";
import { list,validKey } from "./politicalAuthority.js";
import { isDissolvedPolity } from "./ownerNames.js";

export function updateDuties(book,answer,source,slot,officeId) {
  const {date,polityKey,id} = source;
  const cancelled=new Set(list(answer.cancelIds));
  for (const o of book.obligations) if (o.polityKey===polityKey && o.officeId===officeId && !o.closed && cancelled.has(o.id))
    Object.assign(o,{closed:date,resolvedBy:id});
  for (const [i,entry] of list(answer.obligations).entries()) {
    if (!entry?.kind || entry.due && !dateOK(entry.due)) continue;
    const key=JSON.stringify([id,officeId,i]);
    if (book.obligations.some(row=>row.id===key)) continue;
    book.obligations.push({...entry,id:key,polityKey,slot,officeId,date,sourceId:id});
  }
}

// A confirmed change of mandate can retire duties before their due date.
// Only a seated national legislature can supersede an earlier chamber.
const cabinetRecord = row => row?.status==="confirmed" && visible(row,row.date) &&
  (!row.result || visible(row.result,row.date)) && (["confidence","government","coalition","leadership","appointment"].includes(row.kind) ||
    row.kind==="election" && row.result?.scope==="national" && row.result?.kind==="legislative" && row.result?.outcome==="held");

export function politicalCalendar(book,world,rows,origin,target) {
  const dates=new Set(rows.map(r=>r.date));
  for (const r of list(world.politicalRecords)) if (cabinetRecord(r) &&
      dateOK(r.date) && cmp(r.date,origin)>=0 && cmp(r.date,target)<=0 &&
      (world.politicalActors?.byPolity?.[r.polityKey]?.government?.autonomyRules || book.memory[r.polityKey] ||
       rows.some(row=>row.polityKey===r.polityKey && partyAct(row.kind))))
    dates.add(r.date);
  const monthly=Object.entries(world.politicalActors?.byPolity || {}).some(([,a])=>a?.government?.autonomyRules) ||
    Object.keys(book.memory).length || rows.some(r=>partyAct(r.kind));
  if (monthly && dateOK(origin)) {
    let month=addGameMonths(origin.slice(0,-2)+"01",1);
    while (dateOK(month) && cmp(month,target)<=0) {
      dates.add(month);
      const next=addGameMonths(month,1);
      if (!dateOK(next) || cmp(next,month)<=0) break;
      month=next;
    }
  }
  const visited=new Set();
  return function nextDate() {
    for (const t of book.tenures) if (!t.end && t.until && cmp(t.until,target)<=0) dates.add(t.until);
    for (const o of book.obligations) if (!o.closed && !o.reviewed && o.due && cmp(o.due,target)<=0) dates.add(o.due);
    const date=Array.from(dates).filter(d=>!visited.has(d)).sort(cmp)[0];
    visited.add(date);
    dates.delete(date);
    return date;
  };
}

export const partyAct=kind=>["confidence","formation","bargain","withdraw_support"].includes(kind);

export function runCabinets(world,book,date,rows,players,monthStart,changed=new Set()) {
  for (const [polityKey,actor] of Object.entries(world.politicalActors?.byPolity || {})) {
    if (!validKey(polityKey) || !visible(actor,date) || !visible(actor.government,date)) continue;
    const developments=rows.filter(r=>r.polityKey===polityKey && partyAct(r.kind));
    const obligations=book.obligations.filter(o=>!o.officeId && !o.closed && o.polityKey===polityKey);
    const memory=book.memory[polityKey],rules=actor.government.autonomyRules;
    const due=obligations.some(o=>o.due && !o.reviewed && cmp(o.due,date)<=0);
    const inactive=isDissolvedPolity(world,polityKey);
    if (!developments.length && !due && !(monthStart && (memory || rules)) &&
        !((changed.has(polityKey) || inactive) && (memory || obligations.length)) &&
        !((rules || memory || obligations.length) && (list(world.politicalRecords).some(r=>r.polityKey===polityKey && r.date===date && cabinetRecord(r)) ||
          book.history.some(r=>r.polityKey===polityKey && r.date===date && r.slot==="headOfGovernment")))) continue;
    const records=list(world.politicalRecords).filter(r=>r.polityKey===polityKey && visible(r,date) && (!r.result || visible(r.result,date)));
    const answer=resolvePoliticalAutonomy({date,polityKey,actor,records,memory,developments,obligations,rules,inactive,player:players.has(polityKey)});
    const source={id:JSON.stringify([polityKey,date,developments.map(r=>r.id)]),polityKey,date};
    const trial={politicalActors:{...world.politicalActors,byPolity:{[polityKey]:structuredClone(actor)}}};
    const okay=list(answer.operations).every(op=>{
      if (op.polityKey!==polityKey) return false;
      const result=applyPoliticalActorOperation(trial,{...JSON.parse(op.argsJson),op:op.op,polityKey},
        {strictElectionTransitions:true,eventDate:date});
      return result.applied && !result.error;
    });
    for (const r of developments) {
      const decision=list(answer.decisions).find(d=>d.id===r.id);
      book.decisions[r.id]={date,status:okay && decision ? decision.status : "rejected",reason:decision?.reason,eventId:r.eventId};
    }
    if (!okay) continue;
    if (answer.memory) book.memory[polityKey]=answer.memory;
    world.politicalActors.byPolity[polityKey]=trial.politicalActors.byPolity[polityKey];
    updateDuties(book,answer,source);
    for (const [index,report] of list(answer.reports).entries()) {
      if (!visible(report,date)) continue;
      const id="authority:"+JSON.stringify([source.id,index]);
      if (!book.history.some(r=>r.id===id)) book.history.push({...report,id,date,polityKey,status:report.status||"confirmed",
        eventId:developments.find(r=>r.id===report.sourceId)?.eventId || developments[0]?.eventId});
    }
  }
}
