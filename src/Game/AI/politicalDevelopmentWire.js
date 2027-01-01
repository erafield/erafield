/*! erafield - small input vocabulary and native political receipts. AGPL-3.0-or-later. */
import { advancePoliticalAuthority,scheduledDevelopments,developmentsFor } from "../../runtime/politicalDevelopments.js";
export { developmentsFor,linkAuthorityReports } from "../../runtime/politicalDevelopments.js";
import { list,validKey,emptyAuthority,seedOffices,politicalAuthorityView,publicPowers } from "../../runtime/politicalAuthority.js";
import { compareGameDates as cmp,isCanonicalGameDate as dateOK } from "../../runtime/gameDates.js";
import { visiblePoliticalObservation as visible } from "../../runtime/politicalVisibility.js";
import { applyPoliticalRecords } from "../../runtime/politicalDecisionRecords.js";
import { humanCountriesOf } from "../../runtime/humanPolities.js";
import { uiString } from "../../runtime/translator.js";

export const developmentGuide="Use these exact row shapes in event.politicalProposals. Take polityKey, partyId and personId from the exact roster for this event. Examples below show keys only. Never copy a sample ID. Use only supplied dated life facts. One row per established public fact or attempted exercise. No other fields, Markdown, duplicate changes or inferred successor. Rumours and wishes give [].\n{\"development\":\"death\",\"polityKey\":\"<country>\",\"personId\":\"<person>\"} (also detention, release, incapacity, recovery)\n{\"development\":\"abdication\",\"polityKey\":\"<country>\",\"slot\":\"headOfState\",\"personId\":\"<person>\"} (also resignation, claim, control)\n{\"development\":\"withdraw_support\",\"polityKey\":\"<country>\",\"partyId\":\"<party>\",\"mode\":\"support\"} (support for confidence and supply, issue for one bill with its issue field, coalition for leaving)\n{\"development\":\"exercise\",\"polityKey\":\"<country>\",\"slot\":\"headOfState\",\"personId\":\"<person>\",\"power\":\"speech\"} (also diplomacy, command or orders). Use for every dependent act, even if authority is uncertain. Use separate events for distinct acts.";

const fields={
  death:["personId"],detention:["personId"],release:["personId"],incapacity:["personId"],recovery:["personId"],
  resignation:["personId","slot"],abdication:["personId","slot"],claim:["personId","slot"],control:["personId","slot"],
  exercise:["personId","slot","power"],withdraw_support:["partyId","mode"],bargain:["partyId","act"],
};
function rosterPerson(world,key,date,reference) {
  if (!validKey(reference)) return;
  const book=emptyAuthority();
  seedOffices(book,world,key,date);
  // A collective title cannot fit in the legacy single-incumbent field.
  // Keep each public member addressable even when temporarily suspended.
  // Resolving a reference still gives no permission to exercise a power.
  if (world.politicalAuthority) {
    for (const office of politicalAuthorityView(world,key,date).offices) for (const h of office.holders) {
      if (!["holder","acting","regent"].includes(h.capacity) || !validKey(h.personId) || !validKey(h.name)) continue;
      book.people[h.personId] ||= {id:h.personId,name:h.name};
    }
  }
  if (book.people[reference]) return reference;
  // A unique public name can locate one entry in this supplied roster only.
  // Never infer common identity across offices or across jurisdictions.
  const candidates=Object.values(book.people).filter(p=>p.name===reference || list(p.aliases).includes(reference));
  if (candidates.length===1) return candidates[0].id;
}

export function admitDevelopment(world,event,proposal) {
  const {development:kind,polityKey}=proposal;
  if (!Object.hasOwn(fields,kind) || !validKey(polityKey) || !dateOK(event.date) || !visible(event,event.date) ||
      !visible(event.impacts,event.date) || ["draft","proposed","rejected"].includes(event.status) ||
      !list(event.concerns).includes(polityKey) || !visible(world.politicalActors?.byPolity?.[polityKey],event.date)) return;
  const keys=kind==="withdraw_support" && proposal.mode==="issue" ? [...fields[kind],"issue"] : fields[kind];
  if (Object.keys(proposal).some(k=>!["development","polityKey","kind",...keys].includes(k)) ||
      keys.some(k=>!validKey(proposal[k]) || proposal[k].length>256)) return;
  if (keys.includes("personId")) {
    const personId=rosterPerson(world,polityKey,event.date,proposal.personId);
    if (!personId) return;
    proposal={...proposal,personId};
  }
  if (kind==="exercise" && !publicPowers.includes(proposal.power)) return;
  if (kind==="withdraw_support" && !["issue","support","coalition"].includes(proposal.mode)) return;
  if (kind==="bargain" && !["offer","accept","reject"].includes(proposal.act)) return;
  // Irreversible facts need an independent, dated scenario source. A model
  // cannot label an order "scripted" to force a death or a seizure of power.
  if (!["exercise","claim","withdraw_support","bargain"].includes(kind)) {
    const matches=scheduledDevelopments(world,event.date,event.date).filter(r=>r.kind===kind &&
      r.polityKey===polityKey && keys.every(k=>r[k]===proposal[k]));
    if (matches.length!==1) return;
    return {id:matches[0].id,kind,polityKey,source:"scenario"};
  }
  const id="development:"+JSON.stringify([event.date,polityKey,kind,...keys.map(k=>proposal[k])]);
  if (!validKey(id)) return;
  return {id,kind,polityKey,source:"turn",...Object.fromEntries(keys.map(k=>[k,proposal[k]]))};
}


export function authorityBrief(world,keys,date) {
  if (!dateOK(date)) return "";
  const result=[];
  for (const key of new Set(list(keys))) {
    if (!validKey(key) || !visible(world?.politicalActors?.byPolity?.[key],date)) continue;
    const book=world.politicalAuthority || emptyAuthority();
    const view=politicalAuthorityView(world,key,date);
    if (!view.offices.length && !view.obligations.length) {
      const shadow=emptyAuthority();
      seedOffices(shadow,world,key,date);
      for (const t of shadow.tenures) if (["headOfState","headOfGovernment"].includes(t.slot) &&
          !Object.values(book.offices).some(o=>o.polityKey===key && o.slot===t.slot))
        result.push([key,t.slot,t.personId,shadow.people[t.personId].name]);
    } else {
      for (const o of view.offices) {
        const occupants=o.holders.map(h=>[h.personId,h.name,h.capacity,h.suspended?[]:h.powers,...(h.territory?[{territory:h.territory}]:[])]);
        result.push([key,o.slot,o.status,occupants]);
      }
      for (const o of view.obligations.slice(-3)) result.push([key,o.kind,o.due || "",o.reason]);
      for (const who of Object.values(book.people)) if (visible(who,date) && dateOK(who.deathDate) && cmp(who.deathDate,date)<=0 &&
        book.tenures.some(t=>visible(t,date) && t.polityKey===key && t.personId===who.id && cmp(t.from,date)<=0 &&
          view.offices.some(o=>o.id===t.officeId))) result.push([key,who.id,who.name,"deceased"]);
    }
    for (const p of list(world.politicalActors.byPolity[key].parties).filter(p=>visible(p,date) && validKey(p.id)).slice(0,6))
      if (visible(world.politicalActors.byPolity[key],date)) result.push([key,"party",p.id,p.name]);
    if (result.length>=14) break;
  }
  return result.length ? "[Offices as of "+date+"] A claimant cannot exercise a holder's powers. Use only a permitted speaker.\n"+
    result.slice(0,14).map(r=>JSON.stringify(r)).filter(r=>r.length<=600).join("\n") : "";
}

function hold(event,key) {
  event.politicalOutcomeIncomplete=true;
  const description=uiString("The change of leadership has not been established. No new instructions took effect.");
  event.title=uiString("Authority to act remains unconfirmed in {{polity}}",{polity:key});
  event.description=description;
  event.digest=description;
  delete event.quote;
  delete event.publicStatement;
}

// Preview exactly the public receipts that final settlement will see.
// Replaying party developments against the opening chamber alone can publish
// a division even though a later election superseded the motion.
function previewAuthority(world,events,originDate,targetDate,players) {
  const retained=events.filter(e=>dateOK(e?.date) && cmp(e.date,originDate)>=0 && cmp(e.date,targetDate)<=0);
  const recorded=applyPoliticalRecords(world,retained);
  return advancePoliticalAuthority(recorded,developmentsFor(retained),{
    originWorld:world,originDate,targetDate,players,events:retained,
  });
}

// A speaker in one jurisdiction cannot lend their powers to a different
// government in the same article. Resolve command against the actual unit,
// never an owner supplied alongside a movement proposal.
function restrictInstructions(impacts,exercises,world) {
  const allows=(country,power)=>exercises.some(p=>p.polityKey===country && p.power===power);
  let withheld=false;
  function retain(key,predicate) {
    if (!Array.isArray(impacts[key])) return;
    const before=impacts[key], after=before.filter(predicate);
    if (before.length===after.length) return;
    withheld=true;
    if (after.length) impacts[key]=after;
    else delete impacts[key];
  }
  retain("createdChats",chat=>allows(chat?.speaker,"diplomacy"));
  retain("unitOps",op=>{
    if (op?.op==="spawn") return allows(op.unit?.ownerCode,"command");
    const id=op?.unitId || op?.id;
    const units=id ? list(world.units).filter(unit=>unit?.id===id) : [];
    return units.length===1 && allows(units[0].ownerCode,"command");
  });
  retain("politicalActorOps",op=>op?.op!=="set-strategy" || !exercises.some(p=>p.polityKey===op.polityKey) ||
    allows(op.polityKey,"orders"));
  return withheld;
}

// A report about using an existing power is not evidence that the speaker
// acquired a new one. Preserve the reported account for readers, but project
// only its bounded receipt as the official record for subsequent advice.
function civilReceipt(world,event) {
  if (event.politicalScriptId || event.politicalOutcomeIncomplete || event.politicalOutcomes?.length) return;
  const rows=list(event.politicalDevelopments);
  if (rows.length!==1 || rows[0].kind!=="exercise" || rows[0].power!=="orders") return;
  const row=rows[0],book=world.politicalAuthority;
  const receipt=book?.decisions[row.id];
  if (!receipt || receipt.date!==event.date || receipt.status!=="confirmed") return;
  const holder=politicalAuthorityView(world,row.polityKey,event.date).offices.find(o=>o.slot===row.slot)
    ?.holders.find(h=>h.personId===row.personId && h.powers.includes("orders"));
  if (!holder) return;
  const title=uiString("{{speaker}} issues a civil order in {{polity}}",{speaker:holder.name,polity:row.polityKey});
  const scope=uiString("This order does not transfer political office or military command.");
  return {title,description:scope,digest:title+". "+scope};
}

export function politicalAdviceEvents(world,events) {
  return list(events).map(e=>{
    const verified=civilReceipt(world,e);
    if (!verified) return e;
    const {quote,publicStatement,...shown}=e;
    return {...shown,...verified};
  });
}

// Recheck on the retained timeline before applying any orders, front moves or
// strategies. Preview and final settlement use the same succession resolver.
export function checkDevelopmentDependencies(events,game,world) {
  const ordered=list(events).filter(e=>dateOK(e?.date)).sort((a,b)=>cmp(a.date,b.date));
  if (!ordered.length) return new Set();
  const failed=new Set();
  for (const r of list(world.politicalRecords).filter(r=>visible(r,game?.gameDate)).sort((a,b)=>cmp(a.date,b.date))) {
    if (r.status==="pending" && r.result?.op==="replace-leader") failed.add(r.polityKey);
    if (r.status==="confirmed" && ["government","leadership","succession"].includes(r.kind)) failed.delete(r.polityKey);
  }
  const blocked=new Set();
  const targetDate=ordered.at(-1).date,originDate=game?.gameDate || ordered[0].date;
  const preview=ordered.some(e=>e.politicalDevelopments?.length) ?
    previewAuthority(world,ordered,originDate,targetDate,humanCountriesOf(game)) : world;
  for (const event of ordered) {
    for (const r of list(event.politicalOutcomes)) {
      if (r.status==="pending" && r.result?.op==="replace-leader") failed.add(r.polityKey);
      if (r.status==="confirmed" && ["government","leadership","succession"].includes(r.kind)) failed.delete(r.polityKey);
    }
    const parts=list(event.politicalDevelopments);
    const refused=parts.filter(r=>r.source!=="calendar" && preview.politicalAuthority?.decisions[r.id]?.status!=="confirmed");
    const broken=refused.find(r=>r.kind==="exercise") || refused[0];
    const exercises=parts.filter(p=>p.kind==="exercise");
    const invalidPower=list(event.politicalOutcomes).find(r=>r.kind==="malformed" && r.result?.subject?.act==="exercise");
    if (invalidPower && !event.politicalScriptId) {
      blocked.add(event.id);
      event.impacts={actionIds:list(event.impacts?.actionIds)};
      event.politicalOutcomes=[invalidPower];
      hold(event,invalidPower.polityKey);
      continue;
    }
    const withheld=exercises.length && event.impacts && restrictInstructions(event.impacts,exercises,world);
    if (withheld) blocked.add(event.id);
    if (broken) {
      if (broken.kind==="exercise") {
        // The entire exercise is contingent. Retain the action reference so
        // the player's order remains outstanding, never a derivative effect.
        blocked.add(event.id);
        event.impacts={actionIds:list(event.impacts?.actionIds)};
        delete event.politicalOutcomes;
      }
      hold(event,broken.polityKey);
    } else if (parts.length) {
      const reports=preview.politicalAuthority?.history.filter(r=>parts.some(p=>p.id===r.sourceId) || r.eventId===event.id) || [];
      if (reports.length && !event.politicalScriptId) {
        event.title=reports[0].title;
        event.description=reports.map(r=>r.description).join(" ");
        event.digest=event.title;
        delete event.quote;
      } else {
        const receipt=civilReceipt(preview,event);
        if (receipt && event.digest!==receipt.digest) {
          const article=event.description;
          Object.assign(event,receipt);
          if (article) event.description+="\n\n"+uiString("Reported account")+"\n"+article;
        }
      }
    }
    if (!failed.size || event.politicalScriptId || !Array.isArray(event.impacts?.politicalActorOps)) continue;
    // Legacy articles may lack an actor reference. After an unresolved
    // succession require evidence for new executive direction in that country.
    event.impacts.politicalActorOps=event.impacts.politicalActorOps.filter(op=>{
      if (op.op!=="set-strategy" || !failed.has(op.polityKey) ||
          parts.some(p=>p.kind==="exercise" && p.power==="orders" && p.polityKey===op.polityKey && !broken)) return true;
      hold(event,op.polityKey);
      return false;
    });
  }
  return blocked;
}

// The preview has opening keys. Apply only renames actually accepted before
// this calendar article, never the end-of-turn roster. Its proof and the
// schedule keep the original identifiers. No free-form prose is rewritten.
export function labelCalendarReports(events,renames) {
  if (!renames?.length) return;
  const byEvent=new Map();
  for (const row of renames) {
    if (!byEvent.has(row.eventId)) byEvent.set(row.eventId,[]);
    byEvent.get(row.eventId).push(row);
  }
  const applied=[];
  const label=key=>applied.reduce((name,r)=>r.from===name?r.to:name,key);
  for (const event of events) {
    applied.push(...(byEvent.get(event.id) || []));
    const part=event.politicalDevelopments?.[0];
    if (!applied.length || part?.source!=="calendar" || !validKey(part.polityKey)) continue;
    const from=part.polityKey,to=label(from);
    if (from===to) continue;
    if (part.kind==="death" && event.title?.endsWith(" · "+from)) {
      const was=event.title;
      event.title=was.slice(0,-from.length)+to;
      if (event.digest===was) event.digest=event.title;
    }
    if (event.description?.startsWith(from+" · ")) event.description=to+event.description.slice(from.length);
    if (Array.isArray(event.concerns)) event.concerns=event.concerns.map(label);
  }
}

// The native calendar advances even when no article was selected, or a
// provider did not return. Build missing public reports before final id allocation.
export function prepareAuthorityTimeline(world,game,events,targetDate,players) {
  const originDate=game?.gameDate;
  if (!dateOK(originDate) || !dateOK(targetDate)) return events;
  const next=previewAuthority(world,events,originDate,targetDate,players);
  if (!next.politicalAuthority || next.politicalAuthority===world.politicalAuthority) return events;
  const before=world.politicalAuthority?.history?.length || 0;
  const claimed=new Set(events.flatMap(e=>list(e.politicalDevelopments).map(d=>d.id)));
  const ids=new Set(events.map(e=>e.id));
  const groups=new Map();
  for (const report of next.politicalAuthority.history.slice(before)) {
    if (!visible(report,targetDate) || report.eventId || claimed.has(report.sourceId)) continue;
    const key=report.sourceId || report.id;
    if (!groups.has(key)) groups.set(key,[]);
    groups.get(key).push(report);
  }
  if (!groups.size) return events;
  const augmented=events.slice();
  let n=0;
  for (const reports of groups.values()) {
    const {date,title,kind,polityKey}=reports[0];
    let id;
    do id="office-"+date+"-"+(++n); while (ids.has(id));
    const description=reports.map(r=>r.description).filter(Boolean).join(" ");
    augmented.push({id,date,kind:"politics",source:"ai",title,description,digest:title,impacts:{},
      concerns:[...new Set(reports.map(r=>r.polityKey))],
      politicalDevelopments:[{id:reports[0].id,source:"calendar",kind,polityKey}]});
  }
  return augmented;
}



