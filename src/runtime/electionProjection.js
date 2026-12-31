/*! erafield - estimating an opening chamber without a specified electoral law. AGPL-3.0-or-later. */
import {compareGameDates, diffGameDays, isCanonicalGameDate} from "./gameDates.js";
import {isPublicPoliticalEvidence as visible} from "./politicalConsequences.js";

const count = n => Number.isSafeInteger(n) && n >= 0;
const sum = rows => rows.reduce((total,row) => total + row.weight,0);
// Smoothstep gives little influence to sparse coverage or a nearly expired
// baseline. At either end a few missing seats or a day have little effect.
const fade = x => x*x*(3-2*x);

function alreadyVoted(world,row) {
  return Array.isArray(world.politicalRecords) && world.politicalRecords.some(record =>
    record?.kind==="election" && record.polityKey===row.polityKey && record.status==="confirmed" &&
    record.result?.kind==="legislative" && record.result?.scope==="national" && visible(record) &&
    isCanonicalGameDate(record.date) && compareGameDates(record.date,row.latestDate)<=0);
}

// A generated starting chamber can tell us that votes and seats were not
// proportional. Use it for the first seat estimate only. A subsequent poll,
// an authored share or an actual electoral law takes precedence.
export function openingChamber(world,actor,row,parties,model) {
  const opening=actor.generationProvenance?.byPath?.government;
  if (!row.primary || row.rules ||
      opening?.source!=="generated" || !visible(opening)) return null;
  const days=diffGameDays(opening.scenarioDate,row.latestDate);
  if (days==null || days<0 || days>=365 || alreadyVoted(world,row)) return null;
  const g=actor.government;
  const capacity=g.legislatureSeats-(g.legislatureIndependentSeats ?? 0)-(g.legislatureVacancies ?? 0);
  if (!count(capacity) || !capacity) return null;

  const known=new Map(), fixed=new Set();
  let recorded=0,represented=0;
  for (const p of parties) {
    const s=p.support;
    if (p.seats!=null && !count(p.seats)) return null;
    // Keep an explicit share or a poll at its full measured weight. A
    // change in one party must not switch off the others' representation.
    if (p.role==="banned" || (s!=null && (!visible(s) || s.stale || s.basis!=="generated-estimate" ||
        (s.date!=null && (!isCanonicalGameDate(s.date) || compareGameDates(s.date,row.latestDate)>0)) ||
        !Number.isFinite(s.percent) || s.percent<=0 || s.percent>100))) fixed.add(p.id);
    recorded+=p.seats ?? 0;
    if (fixed.has(p.id)) continue;
    if (p.seats && !s) {
      fixed.add(p.id);
      continue;
    }
    // Older saves do not have a pre-response reading. The current public
    // estimate is then our best baseline, without an invented swing.
    const original=s?.openingPercent;
    const base=Number.isFinite(original) && original>=0 && original<=100 &&
      s.date && compareGameDates(s.date,opening.scenarioDate)>0 ? original : s?.percent;
    if (p.seats) represented++;
    known.set(p.id,{seats:p.seats,base,current:s?.percent});
  }
  if (recorded>capacity || represented<2) return null;

  // Unknown is different from zero. The unreported parties share the
  // *remaining* representation in proportion to their current strengths.
  // Never award them their full vote share on top of a near-complete roster.
  const flexible=model.weighted.filter(item=>!fixed.has(item.id));
  const unreported=flexible.reduce((total,{id,weight})=>{
    const item=known.get(id);
    return item.seats==null ? total+(item.base ?? weight) : total;
  },0);
  const remaining=capacity-recorded;
  // Where no eligible recipient exists, the gap is uncertainty in the
  // record, not another party. Coverage below discounts that partial prior.
  const prior=model.weighted.map(({id,weight})=>{
    if (fixed.has(id)) return {id,weight:0};
    const item=known.get(id);
    // Shift by changes in support points, never by the ratio of two
    // observations. Going from 0.1% to 1.1% must not multiply seats by 11.
    // Apply the bounded approval adjustment only once.
    const seats=item.seats ?? (unreported ? remaining*(item.base ?? weight)/unreported : 0);
    const change=item.current ? capacity*(item.current-item.base)/100 : 0;
    const adjustment=item.current ? weight/item.current : 1;
    return {id,weight:Math.max(0,seats+change)*adjustment};
  });
  const total=sum(prior), strength=sum(flexible);
  if (!(total>0) || !Number.isFinite(total) || !(strength>0)) return null;
  const blend=fade(1-days/365)*fade(recorded/capacity);
  return {
    weights:model.weighted.map(({id,weight},i)=>({id,
      weight:fixed.has(id) ? weight : (1-blend)*weight + blend*strength*(prior[i].weight/total)})),
    details:{date:opening.scenarioDate,seats:recorded,capacity,percent:Math.round(1000*blend)/10,
      ...(remaining && unreported && {unreported:remaining})},
  };
}
