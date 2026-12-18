/*! erafield Worldwright reviewed history, reminders and scene offer helpers. AGPL-3.0-or-later. */
import { seedHistoryDocumentText } from "../AI/historyConsolidation.js";
import { hasHistoryTiers } from "../../runtime/historyTiers.js";
import { addReminder,editReminder,removeReminder,normalizeReminders,REMINDERS_LIMIT,REMINDER_MAX_CHARS,recordGmChange } from "../../runtime/gmChanges.js";
import { isSceneInProgress } from "../AI/interactiveRewind.js";
import { eventRowIdentity } from "../../runtime/eventEditorRows.js";
import { eventCanonicalKey } from "../../runtime/eventDedup.js";
import { normalizeEventEntry } from "../../runtime/gameState.js";
import { syncManualEventTimelineHistory } from "../../runtime/manualEventTimeline.js";
import { isGameDate,compareGameDates } from "../../runtime/gameDates.js";
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const clean=value=>String(value??"").trim();
// Legacy normalized history records can acquire generated timestamps on every
// read. Compare their actual text, revision, tiers and coverage instead.
export function historyEditBasis(world){
    const doc=world?.historyDocument??null;
    const {updatedAt:_updated,...semantic}=doc??{};
    const passes=(world?.consolidatedHistory??[]).map(({createdAt:_created,...entry})=>entry);
    return JSON.stringify({document:doc?semantic:null,passes,canon:world?.canonFacts??[]});
}
// Only offer sections present on disk. A tiered document may also contain
// a free-standing note appended by a later, summary-only time skip.
export function historySections(doc){
  if(!hasHistoryTiers(doc))return [];
  return [
    ...(doc.eras??[]).map((era,i)=>({key:"era-"+i,label:era.from+" – "+era.to,text:era.text,field:"eras",index:i})),
    ...(doc.years??[]).map((year,i)=>({key:"year-"+i,label:String(year.year),text:year.text,field:"years",index:i})),
    ...(doc.text?[{key:"note",label:"Additional notes",text:doc.text,field:"text"}]:[]),
  ];
}

export function prepareHistoryEdit(world,basis,draft,game,{reset=false,flatten=false,section=null}={}){
    if(historyEditBasis(world)!==basis)throw new Error("The history document or pass ledger changed. Reload the inspector.");
    const current=world.historyDocument??null,passes=world.consolidatedHistory??[];
    if(section!==null){
    // The full semantic basis above guards the position, dates and prior text,
    // including multiple era records with the same span.
    const selected=historySections(current).find(entry=>entry.key===section);
    if(!selected||reset||flatten)throw new Error("Select an existing summary section.");
    const text=clean(draft);
    if(!text||text===clean(selected.text))throw new Error("Enter new text for this section.");
    const {field,index}=selected;
    const value=field==="text"?text:current[field].map((entry,i)=>i===index?{...entry,text}:entry);
    const historyDocument={...current,[field]:value,revision:(current.revision??0)+1,updatedAt:new Date().toISOString(),source:"manual"};
    return recordGmChange({...world,historyDocument},{kind:"history",summary:"Edited one section of the campaign summary by hand.",round:game.round,date:game.gameDate});
  }
  if(reset){
        if(!current&&!passes.length)throw new Error("There is no compression to reset.");
        return recordGmChange({...world,historyDocument:null,consolidatedHistory:[]},{kind:"history",summary:"Reset the history compression document and pass ledger by hand.",round:game.round,date:game.gameDate});
    }
    const text=clean(draft);
    if((current?seedHistoryDocumentText(world).trim():"")===text)throw new Error("The history document is unchanged.");
    if(hasHistoryTiers(current)&&!flatten)throw new Error("Confirm the manual flattening of the history tiers.");
    const next=text?{text,revision:(current?.revision??0)+1,updatedAt:new Date().toISOString(),source:"manual",throughDate:current?.throughDate??"",throughEventId:current?.throughEventId??"",throughRound:current?.throughRound??0}:null;
    return recordGmChange({...world,historyDocument:next},{kind:"history",summary:next?"Rewrote the history document by hand; it is the account of the past to go by.":"Cleared the history document by hand.",round:game.round,date:game.gameDate});
}
export function prepareReminderChange(world,change,game){
    const reminders=normalizeReminders(world.simulationReminders);
    const text=clean(change.text);
    const options={round:game.round,date:game.gameDate};
    if(change.kind!=="withdraw"&&(!text||text.length>REMINDER_MAX_CHARS))throw new Error("Write a reminder within the native character limit.");
    if(change.kind==="issue"){
        if(reminders.length>=REMINDERS_LIMIT)throw new Error("The reminder limit is reached. Withdraw one first.");
        return addReminder(world,{text,...options});
    }
    const selected=reminders.filter(entry=>entry.id===change.shown?.id);
    if(selected.length!==1||!same(selected[0],change.shown))throw new Error("The selected reminder changed or disappeared. Reload the inspector.");
    if(change.kind==="edit"){
        if(selected[0].text===text)throw new Error("The reminder is unchanged.");
        return editReminder(world,selected[0].id,text);
    }
    if(change.kind==="withdraw")return removeReminder(world,selected[0].id,options);
    throw new Error("Unknown reminder operation.");
}
export function prepareSceneOffer(world,events,game,{shown,expectedOffer,unseen,clear=false}){
    if(isSceneInProgress(world.activeInteractive))throw new Error("A scene is already in progress. End it or set it aside first.");
    if(!same(world.interactiveOffer??null,expectedOffer??null))throw new Error("The interactive offer changed. Reload the inspector.");
    if(clear){
        if(!world.interactiveOffer)throw new Error("The offer is already gone.");
        return {...world,interactiveOffer:null};
    }
    if(unseen?.size)throw new Error("Finish revealing the last time skip before starting a scene.");
    const id=clean(shown?.id),rows=events.filter(row=>clean(row.id)===id);
    if(!id||rows.length!==1||!same(rows[0],shown))throw new Error("The selected event changed or is ambiguous. Reload the record.");
    if(!isGameDate(shown.date)||compareGameDates(shown.date,game.gameDate)>0)throw new Error("A scene must use an event on or before the current campaign date.");
    return {...world,interactiveOffer:{eventId:id,round:game.round}};
}

// Metadata and its reaction queue/timeline linkage commit as one native generation.
// A duplicated ID cannot safely address a turn-history link or an outreach job.
export function prepareEventEditorChange({world,events,game},change,{now=Date.now(),outreachId}={}){
    if(!Array.isArray(events))throw Error("The canonical event ledger could not be read.");
    const shown=change.shown,selected=shown?events.filter(e=>clean(e.id)===clean(shown.id)):[];
    if(!change.add&&(!clean(shown?.id)||selected.length!==1||eventRowIdentity(selected[0])!==eventRowIdentity(shown)||!same(selected[0],shown)))throw Error("The selected event changed or is ambiguous. Reload the inspector.");
    const prior=selected[0],raw=change.add??(change.remove?null:change.update?.(prior));
    if(!change.remove&&(!raw||!isGameDate(raw.date)||!clean(raw.title)))throw Error("An event needs a valid date and title.");
    const next=raw?normalizeEventEntry(raw):null;
    if(raw&&(!next||!clean(next.id)||(!change.add&&eventRowIdentity(next)!==eventRowIdentity(prior))))throw Error("The event identity cannot be changed.");
    if(change.add&&events.some(e=>clean(e.id)===clean(next.id)))throw Error("The event ID already exists.");
    if(prior&&next&&!same(prior.impacts,next.impacts))throw Error("Event metadata cannot change applied state impacts.");
    const ordered=(change.add?[...events,next]:change.remove?events.filter(e=>e!==prior):events.map(e=>e===prior?next:e)).sort((a,b)=>compareGameDates(a.date,b.date)||String(a.createdAt??"").localeCompare(String(b.createdAt??"")));
    if(new Set(ordered.map(eventCanonicalKey)).size!==ordered.length)throw Error("The edit would deduplicate canonical events. Resolve duplicate history explicitly first.");
    const target=next??prior,key=eventRowIdentity(target);
    const queue=Array.isArray(world.pendingEventOutreach)?world.pendingEventOutreach:[];
    const matches=queue.filter(q=>eventRowIdentity({id:q.sourceEventId,createdAt:q.sourceEventCreatedAt})===key);
    if(matches.length>1)throw Error("The event reaction queue is ambiguous.");
    let updated=queue;
    if(!next?.npcReaction?.enabled||next.npcReaction.evaluatedAt)updated=queue.filter(q=>!matches.includes(q));
    else if(!matches.length||change.restart){
        const timing={queuedAt:new Date(now).toISOString(),deliverAfter:new Date(now+12000).toISOString(),attempts:0,lastError:""};
        updated=matches.length?queue.map(q=>q===matches[0]?{...q,...timing}:q):[...queue,{id:outreachId,sourceEventId:next.id,sourceEventCreatedAt:next.createdAt,...timing}];
        if(!matches.length&&!outreachId)throw Error("A reaction queue identity is required.");
    }
    let nextWorld={...world,pendingEventOutreach:updated};
    if(change.remove){nextWorld={...nextWorld,simulationHistory:(world.simulationHistory??[]).map(h=>({...h,eventIds:(h.eventIds??[]).filter(id=>id!==prior.id)})),...(world.interactiveOffer?.eventId===prior.id?{interactiveOffer:null}:{})};}
    nextWorld=syncManualEventTimelineHistory(nextWorld,ordered,game).world;
    if(change.summary)nextWorld=recordGmChange(nextWorld,{kind:"timeline",summary:change.summary,round:game.round,date:game.gameDate});
    return {events:ordered,world:nextWorld};
}
