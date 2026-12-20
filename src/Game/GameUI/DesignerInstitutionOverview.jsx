/*! erafield | World Designer institution overview. AGPL-3.0-or-later. */
import React,{useMemo} from "react";
import {PoliticsFlag} from "./DesignerPoliticsPrimitives.jsx";
import {Country} from "./DesignerSampleBallot.jsx";
import {ruleNames,ruleText,procedureNames} from "./institutionVotingGuide.js";
import {upsertScenarioInstitution} from "../../runtime/institutionAuthoring.js";
import {profileVote,lacksAdmissionRule} from "./institutionProfileSummary.js";
import {InstitutionDetail,CharterFields} from "./DesignerInstitutionGovernance.jsx";

function Fact({label,children}) {
  return <div className="ef-ip-fact"><span>{label}</span><strong>{children}</strong></div>;
}

function Seats({needed,count}){
  // Arrange one dot per vote on concentric arcs, even for small councils.
  const rings=Math.min(8,Math.max(1,Math.round(Math.sqrt(count/4))));
  const radii=Array.from({length:rings},(_,i)=>rings===1?101:55+i*58/(rings-1));
  const sum=radii.reduce((a,b)=>a+b,0);
  let seats=0,used=0;
  const dots=radii.flatMap((r,row)=>{
    used+=r;
    const n=Math.round(count*used/sum)-seats;
    seats+=n;
    return Array.from({length:n},(_,i)=>{
      const angle=Math.PI*(i+.5)/n;
      return {angle,row,x:126-r*Math.cos(angle),y:121-r*Math.sin(angle)};
    });
  }).sort((a,b)=>a.angle-b.angle || a.row-b.row);
  const size=Math.min(7,23/rings,Math.PI*sum/count*.38);
  return <svg className="ef-ip-seats" viewBox="0 0 252 137" aria-hidden="true">
    {dots.map(({x,y},i)=><circle key={i} cx={x} cy={y} r={size} fill={i<needed?"var(--oh-ui-accent)":"var(--oh-grey-border-strong)"}/>)}
    <text x="126" y="112" fontSize="24" fontWeight="800">{needed}</text>
    <text x="126" y="129" fontSize="11">Yes votes</text>
  </svg>;
}

function VotePreview({vote,rule,error,reviewVote}){
  if (!vote) return <section className="oh-pwp-card"><h3>How a proposal passes</h3>
    <p>{error || (rule.type==="unspecified" ? ruleText(rule) : "No eligible voters for this rule.")}</p>
    <button type="button" onClick={()=>reviewVote("")}>Review voting rules</button></section>;
  const {rows,needed,attendance,holders,weighted,total}=vote;
  const count=rows.length;
  return <>
    <section className="oh-pwp-card">
      <h3>How a proposal passes</h3>
      {needed!==null ? <>
        <p>If all {count} eligible countries vote Yes or No</p>
        {count<=300&&<Seats needed={needed} count={count}/>}
        <Fact label="Yes votes needed">{needed} of {count}</Fact>
      </> : <p>{ruleText(rule)} {weighted?"The result depends on which countries support the proposal.":"Even full support cannot pass this rule."}</p>}
      {holders.length>0&&<small>{rule.negativeVoteIsVeto?"Every veto holder must vote Yes in this example.":"A veto can block a proposal with enough support."}</small>}
      <Fact label="Minimum attendance">{attendance} / {count}</Fact>
      <div className="ef-ip-bar"><i style={{width:attendance/count*100+"%"}}/></div>
      <small>Abstaining still counts as attending.</small>
    </section>
    <section className="oh-pwp-card">
      <h3>Voting power</h3>
      {weighted?<Fact label="Total voting points">{Number(total.toPrecision(10))}</Fact>:<Fact label="Each voting member">1 vote</Fact>}
      <Fact label="Veto holders">{holders.length||"None"}</Fact>
      {holders.length>0&&<p data-no-translate>{holders.map(row=>row.polity).join(", ")}</p>}
      {weighted&&<button type="button" onClick={()=>reviewVote("")}>Test a weighted vote</button>}
    </section>
  </>;
}

function Roster({members,vote,flags,manage}){
  const voters=vote?.rows??[];
  const eligible=new Set(voters.map(v=>v.polity.toLocaleLowerCase()));
  const others=members.filter(m=>!eligible.has(m.polity.toLocaleLowerCase()));
  const groups=[...new Set(others.map(m=>m.status))];
  return <section className="oh-pwp-card">
    <header><h3>Membership</h3><button type="button" onClick={manage}>Manage</button></header>
    <div className="ef-ip-numbers">
      <div><small>On roster</small><b>{members.length}</b></div>
      <div><small>Voting members</small><b>{voters.length}</b></div>
      {others.length>0&&<div><small>{groups.length===1&&groups[0]==="candidate"?"Candidates":groups.length===1&&groups[0]==="suspended"?"Suspended":"Without vote"}</small><b>{others.length}</b></div>}
    </div>
    {!!members.length&&<div className="ef-ip-bar ef-ip-members"><i style={{width:voters.length/members.length*100+"%"}}/></div>}
    {!!voters.length&&<><small>Voting members</small><div className="ef-ip-flags">
      {voters.slice(0,9).map(({polity})=>{
        const option=flags.resolvePolityOption(polity),name=option?.label||polity;
        return <span key={polity} role="img" aria-label={name} title={name}><PoliticsFlag url={option&&flags.flagFor(option.polityKey)}/></span>;
      })}
      {voters.length>9&&<button type="button" onClick={manage}>+{voters.length-9}</button>}
    </div></>}
    {others.length>0&&<><small>Without a vote</small><div className="ef-ip-flags">
      {others.slice(0,4).map(m=><div key={m.polity}><Country {...flags} polity={m.polity}/><small>{m.status.replace(/^./,c=>c.toUpperCase())}</small></div>)}
      {others.length>4&&<button type="button" onClick={manage}>+{others.length-4}</button>}
    </div><small>These countries do not count towards attendance.</small></>}
  </section>;
}

export default function DesignerInstitutionOverview({draft,world,detailPanel,edit,Logo,previewUrl,reviewVote,setSection,resolvePolityOption,flagFor,children}){
  const {institution,error}=useMemo(()=>upsertScenarioInstitution(world,draft),[world,draft]);
  const vote=useMemo(()=>institution?profileVote(institution):null,[institution]);
  const {lifecycle:life,votingRule:rule}=institution?.charter??draft.charter;
  const ordinary=()=>reviewVote("");
  const abstentions=rule.type==="unanimity"?"Block approval":rule.type==="consensus"?"Allowed":rule.abstentionPolicy==="count-against"?"Count against":"Excluded from support";
  return <div className="ef-ip-overview oh-pwp-stack">
    {children}
    <CharterFields draft={draft} edit={edit} part="identity"/>
    <div className="ef-ip-cards">
      {institution?<Roster members={institution.members} vote={vote} flags={{resolvePolityOption,flagFor}} manage={()=>setSection("members")}/>:
        <section className="oh-pwp-card"><h3>Membership</h3><p>{error||"Complete the institution details to preview the roster."}</p><button type="button" onClick={()=>setSection("members")}>Manage members</button></section>}
      <section className="oh-pwp-card">
        <header><h3>Ordinary proposals</h3><button type="button" onClick={ordinary}>Edit</button></header>
        <strong className="ef-ip-rule">{rule.type==="qualified-majority"?"Qualified majority":ruleNames[rule.type]}</strong>
        <p>{ruleText(rule)}</p>
        {vote&&<>
          <Fact label="Minimum attendance">{vote.attendance} of {vote.rows.length}</Fact>
          <Fact label="Abstentions">{abstentions}</Fact>
          <Fact label="Veto holders">{vote.holders.length||"None"}</Fact>
        </>}
        <button type="button" onClick={ordinary}>Test a vote →</button>
      </section>
    </div>
    <section className="oh-pwp-card">
      <header><h3>Membership rules</h3><button type="button" onClick={()=>setSection("membership")}>Edit</button></header>
      <div className="ef-ip-laws">
        {[["accession","Joining"],["withdrawal","Leaving"],["expulsion","Expulsion"],["dissolution","Dissolution"]].map(([key,label])=>
          <div key={key}><small>{label}</small><strong>{procedureNames[life[key].mode]||life[key].mode}</strong></div>)}
      </div>
    </section>
    <CharterFields draft={draft} edit={edit} part="notes"/>
    <InstitutionDetail target={detailPanel}><div className="oh-pwp-stack ef-ip-preview">
      {detailPanel&&<section className="oh-pwp-card"><div className="oh-institution-logo-focus">
        <Logo draft={draft} previewUrl={previewUrl} size="3.1rem"/>
        <div><h3 data-no-translate>{draft.name||"New institution"}</h3><small>{draft.kind.replace(/_/g," ").replace(/^./,c=>c.toUpperCase())}</small></div>
      </div></section>}
      {institution&&lacksAdmissionRule(institution.charter)&&<section className="oh-pwp-card ef-ip-warning">
        <h3>No admission rule set</h3><p>Joining requires approval. Set a voting rule or a fallback for membership decisions. Charter notes alone cannot decide a vote.</p>
        <button type="button" onClick={()=>reviewVote("accession")}>Review admission rules →</button>
      </section>}
      <VotePreview {...{vote,rule,error,reviewVote}}/>
    </div></InstitutionDetail>
  </div>;
}
