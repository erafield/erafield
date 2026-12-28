/*! erafield | World Designer. Practice votes have no access to the authoring transaction. AGPL-3.0-or-later. */
import React from "react";
import { PoliticsFlag } from "./DesignerPoliticsPrimitives.jsx";
import { decisionText, ruleText, vetoText, percent } from "./institutionVotingGuide.js";

export function Country({polity,resolvePolityOption,flagFor}){
  const option=resolvePolityOption(polity);
  return <span className="ef-iv-country" data-no-translate>
    {option && <PoliticsFlag url={flagFor(option.polityKey)}/>}
    <strong>{option?.label || polity}</strong>
  </span>;
}

export function ballotTitle(t){
  if (!t) return "No vote available";
  if (t.status==="vetoed") return "Motion vetoed";
  if (!t.quorumMet) return "Too few voters";
  return t.status==="passed" ? "Motion passes" : "Motion fails";
}

export default function SampleBallot({result,rule,error,flagFor,resolvePolityOption,onVote,reset,returnToRules}){
  if(!result) return <p role="status">{error || (rule.type==="unspecified"
    ? "Choose a decision rule to test a vote." : "No members can vote. Check the eligible statuses and the member list.")}</p>;
  const {rows,tally:t,weighted,total}=result;
  const ordinary=rows.filter(row=>row.veto && row.choice==="no" && !rule.negativeVoteIsVeto);
  return <>
    <header><h3>Test a vote</h3><button type="button" onClick={reset}>All Yes</button></header>
    <p>These votes are for practice. They never change the charter.</p>
    <div className="ef-iv-result" role="status" data-result={t.status}>
      <h3>{ballotTitle(t)}</h3>
      <div className="ef-iv-bar" aria-hidden="true">{rows.map(row=>
        <span key={row.polity} data-vote={row.choice} style={{flex:row.weight}}/>)}</div>
      <span>{decisionText(rule,t)}</span>
      {t.status!=="vetoed" && t.quorumMet && !["consensus","unanimity"].includes(rule.type) && <span>{ruleText(rule)}</span>}
      {ordinary.length>0 && <div className="ef-iv-reason">
        <b data-no-translate>{ordinary.map(row=>resolvePolityOption(row.polity)?.label || row.polity).join(", ")}</b> voted No. {vetoText(rule)}
      </div>}
    </div>
    <div className="ef-iv-flex"><span>{t.participating} of {t.eligible} present</span><span>{t.quorumRequired} needed</span></div>
    <div className="ef-iv-roll">{rows.slice().sort((a,b)=>Number(b.veto)-Number(a.veto)).map(row=>
      <div className="ef-iv-voter" key={row.polity}>
        <div><Country polity={row.polity} {...{flagFor,resolvePolityOption}}/>{row.veto && <small>Veto holder</small>}</div>
        {weighted && <small data-no-translate>× {row.weight}<br/>{percent(row.weight/total)}</small>}
        <select aria-label={"Example vote: "+row.polity} data-choice={row.choice} value={row.choice}
          onChange={event=>onVote(row.polity,event.target.value)}>
          <option value="yes">Yes</option><option value="no">No</option>
          <option value="abstain">Abstain</option><option value="absent">Absent</option>
          {row.veto && <option value="veto">Veto</option>}
        </select>
      </div>)}</div>
    <button className="ef-iv-jump" type="button" onClick={returnToRules}>↑ Back to voting rules</button>
  </>;
}
