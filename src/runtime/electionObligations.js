/*! Open Historia - native election window and bounded attention planner. */
import { compareGameDates, isCanonicalGameDate } from "./gameDates.js";
import { planPoliticalElections } from "./politicalElectionCalendar.js";
export { electionDateWindow, electionObligationOf } from "./electionSchedule.js";
import { resolveScriptedPolityIdentity } from "./polityIdentity.js";
import { readingWorld } from "./worldLookups.js";
import { powerTierForPolity } from "./powerStatus.js";
import { getPoliticalProfile } from "./politicalActors.js";
import { advancePoliticalActorPreview } from "./politicalEventPreview.js";
import { noteReceipt, RECEIPT_MAX_NOTES } from "./applicationReceipt.js";

const clean=value=>typeof value==="string"?value.trim():"";
const list=value=>Array.isArray(value)?value:[];
export const ELECTION_ATTENTION_LIMIT=12;
const rank={ "major-power":2,"regional-power":1,"minor-power":0 };
const byDeadline=(a,b)=>compareGameDates(a.latestDate,b.latestDate)||a.polity.localeCompare(b.polity);
const byIdentity=(a,b)=>a.polity.localeCompare(b.polity)||a.id.localeCompare(b.id);

// Bound attention, not truth. Unselected obligations remain present in the
// canonical government's schedule; never mutate it merely to fit a prompt.
export const planElectionAttention = (world, options) =>
  readingWorld(world, () => electionAttentionForWorld(world, options));

const electionAttentionForWorld=(world,{originDate,targetDate,people=[],round=0,segmentIndex=0,limit=ELECTION_ATTENTION_LIMIT}={})=>{
  if(!isCanonicalGameDate(originDate)||!isCanonicalGameDate(targetDate)||compareGameDates(targetDate,originDate)<0)return {selected:[],total:0,waiting:0};
  const seats=new Set(list(people).map(p=>resolveScriptedPolityIdentity(world,p)).filter(Boolean));
  const candidates=[];
  // Attention follows the same scoped windows as the native calendar. Keep
  // the journal small: full partial counts and rule payloads stay in state.
  for(const row of planPoliticalElections(world,{originDate,targetDate})){
    const {id,kind,scope,precision,earliestDate,latestDate,status,polityKey:polity}=row;
    const government=getPoliticalProfile(world,polity)?.government;
    if(!government)continue;
    candidates.push({id,kind,scope,precision,earliestDate,latestDate,status,polity,
      ...(row.partial?{progress:row.partial.winnerId?"certified":"partial"}:{}),
      player:seats.has(polity),tier:powerTierForPolity(world,polity),
      legislature:clean(government.legislature),legislatureSeats:government.legislatureSeats});
  }
  const cap=Math.max(0,Math.min(ELECTION_ATTENTION_LIMIT,Math.trunc(Number(limit)||0)));
  const selected=[];
  const turn=Math.max(0,Math.trunc(Number(round)||0))+Math.max(0,Math.trunc(Number(segmentIndex)||0));
  const fill=rows=>{
    const room=cap-selected.length;
    if(!room)return;
    rows.sort(byDeadline);
    if(rows.length<=room){
      selected.push(...rows);
      return;
    }
    // Leave at least one rotating seat, even with a tiny budget. Rotate
    // through the remainder only so reserved rows never consume a turn.
    const lane=Math.floor(room/3);
    const oldest=rows.slice(0,lane);
    const rest=rows.slice(lane).sort((a,b)=>Number(b.player)-Number(a.player)
      || (rank[b.tier]??0)-(rank[a.tier]??0) || byDeadline(a,b));
    const priority=Math.min(room-1,Math.max(1,lane));
    const rotating=rest.slice(priority).sort(byIdentity);
    const seatsLeft=room-lane-priority;
    const start=(turn*seatsLeft)%rotating.length;
    selected.push(...oldest,...rest.slice(0,priority));
    for(let i=0;i<seatsLeft;i++)selected.push(rotating[(start+i)%rotating.length]);
  };
  fill(candidates.filter(row=>row.status!=="open-window"));
  fill(candidates.filter(row=>row.status==="open-window"));
  return {selected,total:candidates.length,waiting:candidates.length-selected.length};
};

export const describeElectionAttention=(plan,{outcomes=plan?.outcomes === true}={})=>{
  if(!plan?.selected?.length)return "";
  const lines=plan.selected.map(row=>{
    const window=row.earliestDate===row.latestDate?row.earliestDate:`${row.earliestDate} through ${row.latestDate}`;
    const timing=row.status==="overdue"?"overdue":row.status==="deadline"?"deadline in this segment":"window opens or remains open; not yet due";
    const type=row.kind==="unspecified"?"election type not established":row.kind;
    const scope=row.scope&&row.scope!=="national"?row.scope+" ":"";
    const progress=row.progress==="certified"?"; certified winner awaits accession":row.progress==="partial"?"; partial return":"";
    return `- ${row.polity}: ${window} (${timing}; ${scope}${type}${progress}; ${row.id})`;
  });
  return [
    "[Election obligations]",
    outcomes ? "The game simulates scheduled national ballots and publishes the returns. Do not write a competing result, vote count, seat allocation, inauguration or cabinet for these elections. Campaign developments and genuine schedule changes use event.politicalProposals with the exact electionId. An open window need not be resolved now. A held vote does not appoint a cabinet. Keep an unknown next date unknown and never invent a reason to postpone." :
    "These are calendar windows from canonical Political World, not invented dates. Address deadlines in this segment and overdue elections; an open window does not require an immediate election. If an election is held, record its actual type and matching native political result. A legislative result does not itself appoint a cabinet; an executive result writes the correct office. Resolve a changed obligation using set-government argsJson with electionResolution:{id,outcome,kind,reason} (outcome held/deferred/suspended/superseded) and patch.nextElection:{status,kind,earliestDate,latestDate} (scheduled), or {status,kind,reason} (suspended/none/unknown). Unknown next date stays unknown. Do not invent a term or date. If the event budget or established canon does not support a resolution, leave the obligation outstanding rather than inventing a postponement.",
    ...lines,
    ...(plan.waiting?[ `${plan.waiting} additional eligible election windows remain in the native backlog and will receive later attention.` ]:[]),
  ].join("\n");
};

// An obligation is outstanding only if the active canonical polity still
// carries that exact window. Renames use the native identity registry;
// an actual dissolution in the committed world is not an overdue election.
export const outstandingElectionObligations=(rows,world,stopDate)=>{
  if(!isCanonicalGameDate(stopDate))return [];
  if(!list(rows).length)return [];
  const active=new Map(planPoliticalElections(world,{originDate:stopDate,targetDate:stopDate})
    .map(row=>[JSON.stringify([row.polityKey,row.id]),row]));
  const seen=new Set(),out=[];
  for(const row of list(rows)){
    if(!isCanonicalGameDate(row?.latestDate)||compareGameDates(row.latestDate,stopDate)>0
      ||(row.originDate&&compareGameDates(row.originDate,stopDate)>=0))continue;
    const polity=resolveScriptedPolityIdentity(world,row.polity);
    if(!polity)continue;
    const key=JSON.stringify([polity,row.id]);
    if(!active.has(key)||seen.has(key))continue;
    seen.add(key);
    const {partial}=active.get(key);
    out.push({...row,polity,...(partial?{progress:partial.winnerId?"certified":"partial"}:{})});
  }
  return out;
};

// Only ask for correction of a bounded subset that fits the segment's event
// allowance. Other selected windows are still tracked for the next turn.
export const electionCorrectionReview=(plan,world,events,{stopDate,eventCeiling,authoredCount=0}={})=>{
  const capacity=Math.max(0,Math.trunc(Number(eventCeiling)||0)-Math.max(0,Math.trunc(Number(authoredCount)||0)));
  const due=list(plan?.selected).filter(row=>isCanonicalGameDate(stopDate)&&compareGameDates(row.latestDate,stopDate)<=0).slice(0,capacity);
  const preview=due.length?advancePoliticalActorPreview(world,events):world;
  const missing=outstandingElectionObligations(due,preview,stopDate);
  const feedback=missing.length?
    "Election coverage correction: the following due obligations remain unresolved in your otherwise usable answer: "+missing.map(row=>row.polity+" ("+row.id+")").join("; ")+". Redo the same interval, preserving other valid events and authored beats. Within the event ceiling, record a supported election result or genuine deferral, suspension or supersession using canonical politicalActorOps. Do not invent dates, outcomes or a postponement merely to satisfy this request.":"";
  // Keys retain the original plan identity across a same-event rename.
  const missingKeys=due.filter(row=>missing.some(current=>current.id===row.id
    &&current.polity===resolveScriptedPolityIdentity(preview,row.polity))).map(row=>JSON.stringify([row.polity,row.id]));
  return {missing:missing.length,missingKeys,feedback,stopDate,eventCount:list(events).length,eventCeiling};
};

const NOTE_PREFIX="Election obligation remains outstanding: ";
// Recompute at final commit, including Intervene. A note from the longer
// journal is not evidence that the shorter prefix missed an election.
export const refreshElectionCoverageReceipt=(receipt,rows,world,stopDate,originDate)=>{
  if(!receipt)return;
  receipt.notes=receipt.notes.filter(note=>!String(note.text??"").startsWith(NOTE_PREFIX));
  if(!isCanonicalGameDate(stopDate))return;
  // Old journals may only have segment origins. A same-day amendment or
  // a prefix ending before the first segment creates no coverage duty.
  if(originDate!==undefined){
    if(!isCanonicalGameDate(originDate)||compareGameDates(originDate,stopDate)>=0)return;
  }else if(list(rows).length&&!rows.some(row=>!row.originDate||compareGameDates(row.originDate,stopDate)<0))return;

  // The prompt is capped and may predate a snap election or a date change.
  // Read every current scoped obligation from the committed prefix instead.
  const due=planPoliticalElections(world,{originDate:stopDate,targetDate:stopDate})
    .filter(row=>compareGameDates(row.latestDate,stopDate)<=0);
  const room=RECEIPT_MAX_NOTES-receipt.notes.length;
  const details=due.length>room?Math.max(0,room-1):due.length;
  for(const row of due.slice(0,details)){
    const message=row.partial?.winnerId?"Certified winner awaiting a lawful transfer of office.":
      row.partial?"Complete the existing return when the missing facts become available.":
      "No canonical resolution was applied; keep the obligation overdue and address it in a later period.";
    noteReceipt(receipt,"short",NOTE_PREFIX+row.polityKey+" ("+row.id+"). "+message);
  }
  if(details<due.length){
    noteReceipt(receipt,"short",NOTE_PREFIX+String(due.length-details)+" more unresolved deadlines in the election calendar.");
  }
};

// Explicit mutations that actually reached native application must also have
// their source operation in the persisted event log. An omission is soft;
// loss of the source of an applied mutation is a different invariant.
const resolutionOps=event=>list(event?.impacts?.politicalActorOps).filter(op=>{
  if(op?.op!=="set-government")return false;
  try{return Boolean(JSON.parse(op.argsJson)?.electionResolution);}catch{return false;}
});
export const verifyElectionResolutionSources=(appliedEvents,persistedEvents)=>{
  const byId=new Map(list(persistedEvents).map(event=>[event.id,event]));
  for(const event of list(appliedEvents)){
    const expected=resolutionOps(event);
    if(!expected.length)continue;
    const actual=resolutionOps(byId.get(event.id));
    const signature=op=>JSON.stringify([op.polityKey,JSON.parse(op.argsJson)]);
    const remaining=actual.map(signature);
    for(const op of expected){
      const index=remaining.indexOf(signature(op));
      if(index<0)throw new Error("Applied election resolution lost its canonical source event: "+event.id);
      remaining.splice(index,1);
    }
  }
};
