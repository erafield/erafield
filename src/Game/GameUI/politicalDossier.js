/*! erafield | Read-only text and graphics for the country panel. AGPL-3.0-or-later */
import { compareGameDates, diffGameDays, formatGameDateReadable, isCanonicalGameDate } from "../../runtime/gameDates.js";
import { uiString } from "../../runtime/translator.js";
import { visiblePoliticalObservation } from "../../runtime/politicalVisibility.js";

const clean=value=>typeof value==="string"?value.trim():"";
const known=value=>Number.isSafeInteger(value)&&value>=0;
const dateText=value=>isCanonicalGameDate(value)?formatGameDateReadable(value,"D MMMM YYYY"):clean(value);
export const politicalDate=dateText;

// Scenarios may supply a season or an annotated date. It is display text,
// never a new calendar deadline or an inferred election method.
export function calendarHeadline(view,date){
  const row=view.contests.find(item=>item.status!=="certified");
  const runoff=row?.partial?.runoffDate;
  const source=view.contests.length ? "" : clean(view.schedule);
  if(!row&&!source)return null;
  // The public projection supplies electionScheduleLabel text. Split the
  // status from its explanation for display only. Never infer a contest.
  const status=source.match(/^(Next election date unknown|Suspended|No election scheduled by the constitution): (.+)$/s);
  if(status){
    const unknown=status[1]==="Next election date unknown";
    const note=unknown && status[2]==="The next election date is not established." ? "" : status[2];
    return {title:uiString("Next election"),when:unknown?uiString("No exact date yet"):status[1],days:null,note};
  }
  const annotated=source.match(/^(\S+) \(([^()]+)\)$/);
  const parts=source.split("..");
  const first=runoff || row?.earliestDate || annotated?.[1] || parts[0];
  const last=runoff || row?.latestDate || parts[1] || first;
  const exact=first===last && isCanonicalGameDate(first);
  const days=exact && isCanonicalGameDate(date) ? diffGameDays(date,first) : null;
  const annotation=annotated?.[2];
  const title=runoff ? uiString("Runoff") : (annotation && annotation[0].toUpperCase()+annotation.slice(1)) ||
    (row?.kind==="legislative"?uiString("Legislative election"):row?.kind==="head-of-state"?uiString("Head of state election"):
      row?.kind==="head-of-government"?uiString("Head of government election"):uiString("Next election"));
  return {row,title,days,when:[dateText(first),first!==last&&dateText(last)].filter(Boolean).join(" - ")};
}

export function cabinetSummary(chamber, profile, view) {
  const title=clean(profile?.government?.headOfGovernment?.title);
  const caretaker=view.formation?.status==="caretaker" || /\b(caretaker|acting prime minister)\b/i.test(title);
  const {coalitionSeats:seats,majority}=chamber;
  const margin=chamber.valid&&known(seats)&&known(majority)?seats-majority:null;
  if(caretaker)return [uiString("A caretaker government"),uiString("An acting government is in office while the next cabinet takes shape.")];
  if(["open","talks","failed"].includes(view.formation?.status))
    return [uiString("Forming a government"),view.formation.summary||uiString("A new cabinet has yet to be agreed.")];
  if(margin!=null && margin>=0){
    const headline=margin===0 ? uiString("An exact majority") : margin<=Math.max(1,Math.floor(chamber.capacity*.02)) ?
      uiString("A narrow majority") : uiString("A parliamentary majority");
    const detail=margin===0 ? uiString("The government holds exactly the seats needed for a majority.") :
      margin===1 ? uiString("The governing parties hold one seat above the majority mark.") :
      uiString("The government holds {{count}} seats above the majority mark.",{count:margin});
    return [headline,detail];
  }
  if(chamber.majorityStatus==="below" && margin!=null)
    return [uiString("A minority government"),uiString("The government needs {{count}} more seats for a majority.",{count:-margin})];
  return [clean(profile?.government?.coalitionName)||uiString("In office"),""];
}

// Keep supplied totals, including unknown mandates, and limit work on huge
// chambers. Each dot refers to the same group as the full legislature dialog.
export function chamberArc(chamber) {
  if(!chamber.valid || !chamber.dots?.length || chamber.dots.length!==chamber.capacity)return [];
  const n=chamber.capacity, rings=Math.max(1,Math.round(Math.sqrt(n/3.8)));
  const radii=Array.from({length:rings},(_,i)=>rings===1?138:83+120*i/(rings-1));
  const sum=radii.reduce((a,b)=>a+b,0), points=[];
  let weight=0;
  radii.forEach(r=>{
    weight+=r;
    const count=Math.round(weight*n/sum)-points.length;
    for(let i=0;i<count;i++){
      const a=count===1?Math.PI/2:Math.PI*(i+.22)/(count-.56);
      points.push({a,x:210-r*Math.cos(a),y:209-r*Math.sin(a)});
    }
  });
  points.sort((a,b)=>a.a-b.a);
  const byKey=new Map(chamber.groups.map(item=>[item.key,item]));
  return points.map(({x,y},i)=>{
    const dot=chamber.dots[i];
    return {x,y,group:dot.partyIndex!=null ? chamber.groups[dot.partyIndex] : byKey.get(dot.seatKind||"unspecified")};
  });
}

// Never assign a world event to a country by searching prose or aliases.
export function archiveForCountry(world,key,date){
  if(!key||!isCanonicalGameDate(date)||!Array.isArray(world?.prehistory?.events)||
    !visiblePoliticalObservation(world.prehistory,date))return [];
  return world.prehistory.events.filter(event=>visiblePoliticalObservation(event,date)&&isCanonicalGameDate(event.date)&&
    (event.polityKey===key || (Array.isArray(event.polityKeys)&&event.polityKeys.includes(key))) &&
    (event.kind==="politics"||(Array.isArray(event.tags)&&event.tags.includes("Politics"))) && clean(event.title))
    .sort((a,b)=>compareGameDates(b.date,a.date)).slice(0,40)
    .map(event=>({date:event.date,subject:clean(event.title),detail:clean(event.description),kind:"archive",status:"confirmed"}));
}
