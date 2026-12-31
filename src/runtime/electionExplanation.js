/*! erafield - public election explanations. AGPL-3.0-or-later. */
import {compareGameDates, isCanonicalGameDate} from "./gameDates.js";
import {isPublicPoliticalEvidence as visible} from "./politicalConsequences.js";
import {uiString} from "./translator.js";

const rows = value => Array.isArray(value) ? value : [];
const pct = value => Number.isFinite(value) && value>=0 && value<=100;
const count = value => Number.isSafeInteger(value) && value>=0;

// Never render the raw simulation reason, author notes, a prompt, or an
// unrecognized method/source from an imported save. Only typed fields survive.
function method(name) {
  switch (name) {
    case "opening chamber estimate": return uiString("No electoral law was specified. The game estimated seats separately from the popular vote using the starting chamber.");
    case "proportional seat estimate": return uiString("No electoral law was specified. Seats were estimated proportionally.");
    case "proportional ballot": return uiString("The national vote was converted to seats under the scenario’s proportional rules.");
    case "district plurality": return uiString("Each constituency elected the candidate with the most votes.");
    case "mixed district and list ballot": return uiString("Constituency returns and the national list were counted separately under the scenario’s mixed system.");
    case "two-candidate presidential final": return uiString("No presidential rules were specified. The two leading eligible candidates contested the final.");
    case "elector ballot": return uiString("The scenario’s electoral college rules decided the result.");
    case "executive ballot": return uiString("The scenario’s executive election rules decided the result.");
    default: return "";
  }
}

function description(key) {
  switch (key) {
    case "established-advantage": return uiString("established electoral advantage");
    case "opposition-fragmentation": return uiString("fragmented opposition");
    case "broad-alliance": return uiString("broad alliance");
    case "weak-organisation": return uiString("weak party organisation");
    case "strong-candidate": return uiString("strong candidate");
    case "weak-candidate": return uiString("weak candidate");
    case "incumbent-fatigue": return uiString("voter fatigue with the government");
    case "efficient-geography": return uiString("support concentrated in competitive districts");
    case "dispersed-support": return uiString("support spread across districts");
    default: return "";
  }
}

// Only describe the evidence saved at certification. Today's support and any
// model text supplied with a subsequent turn are irrelevant to this count.
function evidence(x,names,date) {
  if (!visible(x) || !isCanonicalGameDate(x.asOf) || compareGameDates(x.asOf,date)>0) return [];
  const lines=[];
  if (x.basis==="polls") {
    for (const p of rows(x.polls).slice(0,24)) {
      if (!visible(p) || !names.get(p.partyId) || !pct(p.percent) || !isCanonicalGameDate(p.date)
          || compareGameDates(p.date,x.asOf)>0) continue;
      lines.push(uiString("{{date}} · {{party}} polled at {{support}}% in the campaign.",
        {date:p.date,party:names.get(p.partyId),support:p.percent}));
    }
    if (lines.length) lines.unshift(uiString("Confirmed public polling took priority. No AI adjustment was applied."));
    return lines;
  }
  if (!["scenario","historical"].includes(x.basis) || !["medium","high"].includes(x.confidence)) return [];
  for (const change of rows(x.changes).slice(0,8)) {
    if (!visible(change) || !names.get(change.partyId) || ![1.5,3,6].includes(Math.abs(change.percent))) continue;
    const reasons=rows(change.conditions).map(description);
    if (!reasons.length || reasons.length>2 || reasons.some(r=>!r)) continue;
    lines.push(uiString("{{party}} · {{factors}} ({{change}}% to vote weight)",{
      party:names.get(change.partyId),factors:reasons.join(", "),change:change.percent>0 ? "+"+change.percent : change.percent,
    }));
  }
  if (lines.length) lines.unshift(x.basis==="historical"
    ? uiString("The AI estimated the historical context before voting. Each party’s weight could change by up to 6%.")
    : uiString("The AI assessed the scenario before voting. Each party’s weight could change by up to 6%."));
  return lines;
}

export function electionExplanationLines(result,names,date) {
  const x = result?.explanation;
  if (!result?.simulated || !visible(result) || !visible(x) || !isCanonicalGameDate(date)) return [];
  const lines=[];
  if (count(x.previousSize) && count(result.legislatureSeats) && x.previousSize!==result.legislatureSeats)
    lines.push(uiString("The outgoing chamber had {{old}} seats. This election filled a new chamber of {{next}} seats.",
      {old:x.previousSize,next:result.legislatureSeats}));
  if (x.mode==="simulated") {
    if (x.method==="unopposed slate" && result.unopposed)
      return [uiString("The scenario supplied one unopposed nominee per seat. No votes or party shares were inferred.")];
    if (x.method==="candidate estimates") {
      lines.push(uiString("This ballot used relative candidate strengths from the scenario. Party and faction influence did not count as votes."));
      if (x.candidateApproval===true) lines.push(uiString("Government approval affected the incumbent’s support."));
      return lines;
    }
    if(x.method==="two-round districts" && result.system==="district-runoff"){
      lines.push(result.estimatedDistricts
        ? uiString("Constituencies were estimated from national support and prior seats. Their local vote patterns are simulated.")
        : uiString("The count used previous district votes adjusted for changes in national support."));
      lines.push(uiString("An absolute majority wins a district immediately. The top two advance everywhere else. Vote shares use first-round votes only."));
      if(count(result.runoffCount) && result.runoffCount>0 && isCanonicalGameDate(result.runoffDate)){
        lines.push(uiString("District runoffs scheduled for {{date}} in {{count}} constituencies.",{date:result.runoffDate,count:result.runoffCount}));
        if(result.useRunoffAllies)lines.push(uiString("Without explicit transfers, the model assigns half of an eliminated party's support to a sole coalition or ideological ally."));
        if(result.status==="confirmed" && count(result.reversals) && result.reversals<=result.runoffCount)
          lines.push(uiString("In {{count}} districts, the first-round runner-up won the runoff.",{count:result.reversals}));
      }
      return lines;
    }
    const rule=method(x.method);
    if (!rule) return [];
    lines.push(rule);
    const chamber=x.openingChamber;
    if (x.method==="opening chamber estimate" && visible(chamber) && isCanonicalGameDate(chamber.date)
        && compareGameDates(chamber.date,date)<=0 && count(chamber.seats) && count(chamber.capacity)
        && chamber.seats<=chamber.capacity && pct(chamber.percent)) {
      lines.push(uiString("For parties with estimated support, the seat projection gave {{weight}}% weight to their distribution of {{seats}} seats on {{date}}. This influence fades over the first year.",
        {weight:chamber.percent,seats:chamber.seats,date:chamber.date}));
      if (count(chamber.unreported) && chamber.unreported && chamber.unreported===chamber.capacity-chamber.seats)
        lines.push(uiString("The starting records left {{seats}} seats unassigned. The estimate shared those seats among parties without a recorded count, in proportion to their support."));
      if (x.assessment?.basis==="polls" && visible(x.assessment))
        lines.push(uiString("The projection applies only to estimated support. It leaves measured poll shares unchanged."));
    }
    lines.push(uiString("The count uses available support. Prior seats can fill gaps. Approval can affect governing parties."));
    if (pct(x.openingApproval)) lines.push(uiString("Changes in approval are measured from the starting rating of {{value}}%.",{value:x.openingApproval}));
    if (x.method==="opening chamber estimate" && x.assessment?.changes?.length)
      lines.push(uiString("The AI adjustment affected the national vote estimate only. Seats used the campaign data and starting chamber."));
    const reasons=evidence(x.assessment,names,date);
    if (reasons.length) lines.push(...reasons);
    else if (x.randomSwing===false) lines.push(uiString("The count used campaign data alone. No random swing or AI adjustment was applied."));
    else lines.push(uiString("This simulation included a repeatable swing in party support."));
    for (const p of rows(x.parties).slice(0,12)) {
      if (!visible(p) || !names.get(p.partyId) || !Number.isFinite(p.swing) || Math.abs(p.swing)>4) continue;
      const parts=[];
      if (pct(p.support)) parts.push(uiString("support {{value}}%",{value:p.support}));
      if (count(p.seats)) parts.push(uiString("prior seats {{value}}",{value:p.seats}));
      if (pct(p.approval)) parts.push(uiString("government approval {{value}}%",{value:p.approval}));
      if (count(p.campaigns) && p.campaigns) parts.push(uiString("campaign activities {{value}}",{value:p.campaigns}));
      if (x.randomSwing!==false) parts.push(uiString("weight swing {{value}}%",{value:p.swing>0 ? "+"+p.swing : p.swing}));
      lines.push(uiString("{{party}} · {{details}}",{party:names.get(p.partyId),details:parts.join(", ")}));
    }
    return lines;
  }
  // Preserve old receipts without looking up an event, country or past election.
  if (!["dynamic","historical"].includes(x.mode) || !isCanonicalGameDate(x.date) ||
      compareGameDates(x.date,date)>0 || !count(x.changeCount)) return [];
  lines.push(uiString("This result was recorded by an earlier election model. Its original count is preserved."));
  return lines;
}
