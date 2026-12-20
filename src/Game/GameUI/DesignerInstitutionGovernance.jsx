/*! Starting charter authoring. No runtime governance mutations or persistence here. */
import React,{useMemo,useRef,useState} from "react";
import {createPortal} from "react-dom";
import SampleBallot,{Country,ballotTitle} from "./DesignerSampleBallot.jsx";
import {DossierField,ListEntries} from "./DesignerPoliticalControls.jsx";
import {INSTITUTION_VOTING_RULE_TYPES,INSTITUTION_MEMBER_STATUSES,INSTITUTION_MEMBER_ROLES,normalizeInstitutionVotingRule} from "../../runtime/institutions.js";
import {INSTITUTION_AUTHORABLE_LIFECYCLE_MODES,institutionProposalRuleKey} from "../../runtime/institutionCharterAuthoring.js";
import {upsertScenarioInstitution} from "../../runtime/institutionAuthoring.js";
import {sampleBallot} from "./institutionSampleBallot.js";
import {ruleNames,ruleText,procedureNames} from "./institutionVotingGuide.js";

const human=value=>String(value??"").replace(/[-_]/g," ").replace(/^./,c=>c.toUpperCase());
const statuses=INSTITUTION_MEMBER_STATUSES.filter(v=>v!=="suspended");
const policies={accession:"Joining",withdrawal:"Leaving",expulsion:"Removing a member",dissolution:"Dissolving the institution"};
const scopes={accession:"Admitting a member",withdrawal:"Approving a withdrawal",expulsion:"Expelling a member",dissolution:"Dissolution",suspension:"Suspending a member",reinstate:"Reinstating a member","charter-amendment":"Charter amendments",resolution:"Resolutions",agreement:"Agreements",program:"Programs",treaty:"Treaties","important-question":"Important questions"};
const fallback="@fallback";
function Card({title,description,action,children}){
  return <section className="oh-pwp-card oh-institution-law-card"><header><div><h3>{title}</h3>{description&&<p>{description}</p>}</div>{action}</header>{children}</section>;
}

function Entries({label,description,value,onChange,editing,limit,placeholder}){
  return <div className="oh-pwp-stack"><strong>{label}</strong>{description&&editing&&<small>{description}</small>}<ListEntries label={label} placeholder={placeholder} value={value.join("\n")} onChange={v=>onChange(v.split(/\r?\n/))} editing={editing} limit={limit} bounded/></div>;
}

function Choices({label,values,choices,onChange,required=false}){
  return <div className="oh-pwp-stack" role="group" aria-label={label}><strong>{label}</strong>
    <div className="oh-institution-law-choices">{choices.map(v=>
      <label key={v}><input type="checkbox" checked={values.includes(v)}
        disabled={required&&values.length===1&&values.includes(v)}
        onChange={e=>onChange(e.target.checked?[...values,v]:values.filter(x=>x!==v))}/>{human(v)}</label>)}</div>
  </div>;
}

function Amount({label,value,onChange,points=false}){
  const shown=Number.isFinite(value)?(points?value:Number((100*value).toFixed(8))):"";
  return <label className="ef-iv-number"><input type="number" aria-label={label}
    min={points?Number.MIN_VALUE:0} max={points?1000000:100} step="any"
    value={shown} onChange={e=>onChange(e.target.value===""?null:e.target.valueAsNumber/(points?1:100))}/>
    {points?"pts":"%"}</label>;
}

function Weights({rule,patch,rows,flags}){
  const weights=rule.weightsByPolity;
  const keys=Object.keys(weights);
  const known=new Map(keys.map(k=>[k.toLocaleLowerCase(),k]));
  const names=[...new Set([...rows.map(row=>known.get(row.polity.toLocaleLowerCase())||row.polity),...keys])];
  return <details className="oh-institution-law-details">
    <summary>Adjust voting weights · {keys.length} custom</summary>
    <p>Each country starts with one point. More points give its vote more influence. Attendance still counts countries.</p>
    {names.map(key=><div key={key} className="ef-iv-flex ef-iv-weight">
      <Country {...flags} polity={key}/>
      <Amount points label={"Voting weight: "+key} value={Object.hasOwn(weights,key)?weights[key]:1}
        onChange={weight=>patch({weightsByPolity:{...weights,[key]:weight}})}/>
      {Object.hasOwn(weights,key)&&<button type="button" aria-label={"Reset weight for "+key}
        onClick={()=>patch({weightsByPolity:Object.fromEntries(Object.entries(weights).filter(([k])=>k!==key))})}>Reset</button>}
    </div>)}
  </details>;
}

function Veto({rule,patch,rows,flags}){
  const [selected,select]=useState(null);
  const {vetoPolities:countries,vetoRoles:roles}=rule;
  const mode=selected??(countries.length?roles.length?"both":"countries":roles.length?"roles":"none");
  const change=v=>{
    select(v);
    if((countries.length && ["roles","none"].includes(v))||(roles.length && ["countries","none"].includes(v)))
      patch({vetoPolities:["both","countries"].includes(v)?countries:[],vetoRoles:["both","roles"].includes(v)?roles:[]});
  };
  const names=rows.map(row=>row.polity).filter(p=>!countries.some(c=>c.toLocaleLowerCase()===p.toLocaleLowerCase()));
  return <Card title="Who can veto a proposal?" description="A veto stops a proposal even when it has enough support.">
    <div className="ef-iv-modes">{Object.entries({none:"Nobody",countries:"Countries",roles:"Roles",both:"Both"}).map(([v,title])=>
      <button key={v} type="button" aria-pressed={mode===v} onClick={()=>change(v)}>{title}</button>)}</div>
    {["countries","both"].includes(mode)&&<div className="ef-iv-tags">
      {countries.map(p=><button type="button" key={p} aria-label={"Remove veto for "+p}
        onClick={()=>patch({vetoPolities:countries.filter(v=>v!==p)})}><Country {...flags} polity={p}/> ×</button>)}
      <select aria-label="Grant veto" disabled={!names.length||countries.length>=64} value=""
        onChange={e=>{if(e.target.value)patch({vetoPolities:[...countries,e.target.value]})}}>
        <option value="">{countries.length>=64?"64 country limit":names.length?"+ Add country":"No more eligible countries"}</option>
        {names.map(p=><option data-no-translate key={p} value={p}>{flags.resolvePolityOption(p)?.label||p}</option>)}
      </select>
    </div>}
    {["roles","both"].includes(mode)&&<Choices label="Every eligible country with one of these roles gets a veto" values={roles}
      choices={INSTITUTION_MEMBER_ROLES} onChange={vetoRoles=>patch({vetoRoles})}/>}
    {mode!=="none"&&<>
      {!rows.some(row=>row.veto)&&<p role="status">No eligible country currently holds this right.</p>}
      <strong>What happens when a veto holder votes No?</strong>
      {[false,true].map(auto=><label key={String(auto)} className="ef-iv-option" data-active={rule.negativeVoteIsVeto===auto}>
        <input type="radio" name="institution-veto-mode" checked={rule.negativeVoteIsVeto===auto}
          onChange={()=>patch({negativeVoteIsVeto:auto})}/>
        <span><b>{auto?"No automatically counts as a veto":"No counts as an ordinary vote"}</b>
          <small>{auto?"A No blocks the proposal even if everyone else votes Yes.":"To use this right, the country must choose Veto."}</small></span>
      </label>)}
      {["consensus","unanimity"].includes(rule.type)&&<p>Under this rule a single No already defeats the proposal.</p>}
    </>}
  </Card>;
}

export function InstitutionDetail({target,children}){
  return target?createPortal(children,target):children;
}

function Voting({detailPanel,draft,edit,world,resolvePolityOption,flagFor,scope,setScope}){
  const charter=draft.charter, rules=charter.proposalRules, life=charter.lifecycle;
  const special=Object.hasOwn(rules,scope);
  const base=special?rules[scope]:charter.votingRule;
  const usesFallback=Object.hasOwn(policies,scope)&&base.type==="unspecified";
  const rule=scope===fallback||usesFallback?life.approvalRule:base;
  const [newType,setNewType]=useState("");
  const key=institutionProposalRuleKey(newType);
  const allowed=key&&!Object.hasOwn(rules,key)&&!["constructor","prototype","__proto__"].includes(key);
  const change=patch=>edit("charter",{...charter,...patch});
  const patch=values=>{
    const next={...rule,...values};
    if(scope===fallback)change({lifecycle:{...life,approvalRule:next}});
    else if(scope)change({proposalRules:{...rules,[scope]:next}});
    else change({votingRule:next});
  };
  const remove=()=>{
    change({proposalRules:Object.fromEntries(Object.entries(rules).filter(([k])=>k!==scope))});
    setScope("");
  };
  const [practice,setPractice]=useState(new Map());
  const choices=practice.get(scope)??new Map();
  const vote=map=>setPractice(new Map(practice).set(scope,map));
  const {institution,error}=useMemo(()=>upsertScenarioInstitution(world,draft),[world,draft]);
  const canonical=institution?.charter;
  const active=canonical && (scope===fallback||usesFallback?canonical.lifecycle.approvalRule:special?canonical.proposalRules[scope]:canonical.votingRule);
  const result=active?sampleBallot({...institution,charter:{...canonical,votingRule:active}},choices):null;
  const rows=result?.rows??[], t=result?.tally, flags={resolvePolityOption,flagFor};
  const form=useRef(null),ballot=useRef(null);
  const practicePanel=(
    <aside ref={ballot} className="oh-pwp-card ef-iv-live">
      <SampleBallot {...{...flags,result,error,rule}} reset={()=>vote(new Map())}
        onVote={(polity,choice)=>vote(new Map(choices).set(polity,choice))}
        returnToRules={()=>form.current.scrollIntoView({block:"start"})}/>
    </aside>
  );
  return <div className={detailPanel?"ef-iv-docked":"ef-iv-split"}>
    <div className="oh-pwp-stack" ref={form}>
      {!detailPanel&&<button type="button" className="ef-iv-jump" onClick={()=>ballot.current.scrollIntoView({block:"start"})}>{ballotTitle(t)} · Test a vote ↓</button>}
      <label className="ef-iv-scope">Voting on
        <select aria-label="Voting on" value={scope} onChange={e=>setScope(e.target.value)}>
          <option value="">Ordinary proposals</option>
          {[...new Set([...Object.keys(scopes),...Object.keys(rules)])].map(k=>
            <option key={k} value={k}>{Object.hasOwn(scopes,k)?scopes[k]:human(k)}{Object.hasOwn(rules,k)?" · special rule":""}</option>)}
          <option value={fallback}>Membership approval fallback</option>
        </select>
      </label>
      {scope===fallback?<p>Used when a membership decision requires approval but has no usable voting rule.</p>:scope&&<>
        {life[scope]?.mode && life[scope].mode!=="approval" && <p>This procedure currently requires no vote.</p>}
        <p>{usesFallback?"This procedure uses the membership fallback. Editing creates a rule for this procedure only.":special?"This vote has its own rules.":"Uses ordinary rules. Editing creates an exception for this vote only."}</p>
        {special&&<button type="button" onClick={remove}>Use ordinary rules</button>}
      </>}
      <Card title="How does a proposal pass?">
        <div className="ef-iv-flex">
          <select aria-label="Decision rule" value={rule.type} onChange={e=>{
            const type=e.target.value, defaults=normalizeInstitutionVotingRule({type});
            patch(rule.type==="unspecified"?{type,quorum:defaults.quorum,threshold:defaults.threshold}:{type});
          }}>{INSTITUTION_VOTING_RULE_TYPES.map(type=><option key={type} value={type}>{ruleNames[type]||human(type)}</option>)}</select>
          {["simple-majority","qualified-majority","weighted"].includes(rule.type)&&
            <Amount label="Voting threshold" value={rule.threshold} onChange={threshold=>patch({threshold})}/>}
        </div>
        <p>{ruleText(rule)}</p>
        {rule.type!=="unspecified"&&<>
          <div className="ef-iv-flex"><div><strong>Minimum attendance</strong>
            <p>{t && <>{t.quorumRequired} of {t.eligible} must take part. </>}Abstentions count.</p></div>
            <Amount label="Minimum attendance" value={rule.quorum} onChange={quorum=>patch({quorum})}/></div>
          {rule.type==="weighted"&&<Weights {...{rule,patch,rows,flags}}/>}
        </>}
      </Card>
      {rule.type!=="unspecified"&&<>
        <Veto key={scope} {...{rule,patch,rows,flags}}/>
        <Card title="Voting rights">
          <details><summary>Who votes and how abstentions count</summary>
            <p>Suspended members cannot vote. Choose at least one status.</p>
            <Choices label="Eligible voters" required values={rule.eligibleStatuses} choices={statuses} onChange={eligibleStatuses=>patch({eligibleStatuses})}/>
            {!["unanimity","consensus"].includes(rule.type)&&<DossierField label="Abstentions" kind="select" allowEmpty={false}
              options={[["exclude","Leave them out of counted votes"],["count-against","Count them against the proposal"]]}
              value={rule.abstentionPolicy} onChange={abstentionPolicy=>patch({abstentionPolicy})}/>}
          </details>
        </Card>
      </>}
      <details className="oh-institution-law-details"><summary>Custom proposal types</summary>
        <DossierField label="Proposal type" value={newType} onChange={setNewType}/>
        <button type="button" disabled={!allowed} onClick={()=>{
          if(!allowed)return;
          change({proposalRules:{...rules,[key]:structuredClone(charter.votingRule)}});
          setScope(key);setNewType("");form.current.scrollIntoView({block:"start"});
        }}>Add rule</button>
      </details>
    </div>
    <InstitutionDetail target={detailPanel}>{practicePanel}</InstitutionDetail>
  </div>;
}
export function CharterFields({draft,edit,part}){
  const [editing,setEditing]=useState(false);
  const charter=draft.charter,life=charter.lifecycle;
  const set=patch=>edit("charter",{...charter,...patch});
  const setLife=patch=>set({lifecycle:{...life,...patch}});
  const setIdentity=patch=>setLife({identity:{...life.identity,...patch}});
  const about=life.identity;
  const isNotes=part==="notes";
  const toggle=<button type="button" aria-expanded={editing} onClick={()=>setEditing(v=>!v)}>{editing?"Done":"Edit"}</button>;
  if(isNotes)return <Card title="Charter notes" action={toggle}>
    {editing?<><small>These public notes do not override the voting rules.</small><DossierField label="What do members promise?" maxLength={1200} kind="prose" value={charter.note} onChange={v=>set({note:v})} editing/></>:<p data-no-translate={!!charter.note||undefined}>{charter.note||"No charter notes yet."}</p>}
  </Card>;
  return <Card title="Political identity" action={toggle}>
    {editing?<>
      <p>Delegates consider these details when discussing membership. They can make exceptions as your world changes.</p>
      <DossierField label="What brings members together?" kind="prose" maxLength={500} description="What political values or goals unite the members?" placeholder="For example, a democratic alliance built on collective defence." value={life.identity.politicalCharacter} onChange={v=>setIdentity({politicalCharacter:v})} editing/><div className="oh-pwp-pair"><Entries label="Which regions does it serve?" description="Add one region per entry. Countries outside these regions may be better suited to observer status." placeholder="For example, Europe" value={life.identity.geographicScope} onChange={v=>setIdentity({geographicScope:v})} editing limit={24}/><Entries label="What threats does it face?" description="Name a threat or use the exact country name to flag a potential conflict when it applies. Leave blank if none." placeholder="For example, Russian Federation" value={life.identity.primaryThreatModel} onChange={v=>setIdentity({primaryThreatModel:v})} editing limit={24}/></div>
      <Entries label="Purpose" description="For example, collective defence or regional trade." value={life.purpose} onChange={v=>setLife({purpose:v})} editing limit={16}/>
    </>:<>
      <p data-no-translate={!!about.politicalCharacter||undefined}>{about.politicalCharacter||"No political character specified."}</p>
      {life.purpose.some(Boolean)&&<p data-no-translate>{life.purpose.filter(Boolean).join(" · ")}</p>}
      <div className="ef-ip-values">
        <div><small>Geographic scope</small><strong data-no-translate={about.geographicScope.some(Boolean)||undefined}>{about.geographicScope.filter(Boolean).join(", ")||"Not specified"}</strong></div>
        <div><small>Primary threats</small><strong data-no-translate={about.primaryThreatModel.some(Boolean)||undefined}>{about.primaryThreatModel.filter(Boolean).join(" · ")||"None listed"}</strong></div>
      </div>
    </>}
  </Card>;
}

function Membership({detailPanel,draft,edit,reviewVote}){
  const charter=draft.charter,life=charter.lifecycle;
  const [key,select]=useState("accession");
  const rule=life[key],modes=INSTITUTION_AUTHORABLE_LIFECYCLE_MODES[key];
  const set=patch=>edit("charter",{...charter,lifecycle:{...life,...patch}});
  const update=patch=>set({[key]:{...rule,...patch}});
  const examples={
    accession:"Applicants should settle border disputes before joining.",
    withdrawal:"Members should agree on outstanding payments before leaving.",
    expulsion:"Try mediation before removing a member.",
    dissolution:"Agree on how to divide joint assets.",
  };
  const labels={accession:"What should delegates consider when a country applies?",withdrawal:"What should delegates consider when a member leaves?",expulsion:"When should a member be removed?",dissolution:"When should the institution close?"};
  return <div className={detailPanel?"ef-iv-docked":"ef-iv-split"}>
    <div className="oh-pwp-stack">
      <Card title="How can membership change?">
        <div className="ef-iv-modes">{Object.entries(policies).map(([v,label])=>
          <button type="button" key={v} aria-pressed={key===v} onClick={()=>select(v)}>{label}</button>)}</div>
        <DossierField label="Procedure the game enforces" kind="select" value={rule.mode}
          options={modes.map(mode=>[mode,procedureNames[mode]])} allowEmpty={false} onChange={mode=>update({mode})}/>
        {!modes.includes(rule.mode)&&<small>Previously authored mode retained. Select a supported procedure to change it.</small>}
        {key==="accession"&&rule.mode!=="not-permitted"&&<Choices required label="Which statuses can a country apply for?"
          values={rule.allowedStatuses} choices={statuses} onChange={allowedStatuses=>update({allowedStatuses})}/>}
        {key==="withdrawal"&&rule.mode==="notice"&&<DossierField label="Notice period (days)" kind="integer" max={3650}
          value={rule.noticeDays} onChange={v=>update({noticeDays:v===""?null:Number(v)})}/>}
        {rule.mode==="approval"&&<button type="button" onClick={()=>reviewVote(key)}>Review the vote required →</button>}
      </Card>
      <Card title="AI guidance" description="Delegates consider this public guidance. The game still enforces the procedure above.">
        <DossierField key={key} label={labels[key]} kind="prose" maxLength={800}
          placeholder={examples[key]} value={rule.note} onChange={note=>update({note})}/>
        <DossierField label="Guidance for all membership decisions" kind="prose" maxLength={1200}
          description="Add individual countries' exceptions under Members."
          placeholder="For example, members should resolve disputes through mediation." value={life.note} onChange={note=>set({note})}/>
      </Card>
      <Card title="Founding requirements" description="A provisional institution needs this many members to become active.">
        <DossierField label="Minimum founding members" kind="integer" max={64} value={life.minimumFoundingMembers}
          onChange={v=>set({minimumFoundingMembers:v===""?null:Number(v)})}/>
        <button type="button" onClick={()=>reviewVote(fallback)}>Edit membership approval fallback →</button>
      </Card>
    </div>
    <InstitutionDetail target={detailPanel}><aside className="oh-pwp-card ef-iv-live"><h3>As written in the charter</h3>
      {Object.entries(policies).map(([k,label])=><div className="ef-iv-flex ef-iv-weight" key={k}>
        <strong>{label}</strong><span>{procedureNames[life[k].mode]||human(life[k].mode)}{life[k].mode==="notice"?" · "+life[k].noticeDays+" days":""}</span>
      </div>)}
      {life.note&&<p data-no-translate>{life.note}</p>}
      {rule.note&&<><strong>{policies[key]} · guidance</strong><p data-no-translate>{rule.note}</p></>}
    </aside></InstitutionDetail>
  </div>;
}


export default function DesignerInstitutionGovernance(props){

  if(props.section==="voting")return <Voting {...props}/>;
  if(props.section==="membership")return <Membership {...props}/>;
  return null;
}
