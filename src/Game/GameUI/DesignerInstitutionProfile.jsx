/*! Designer-only institution dossier. Native authoring draft and writes belong to InstitutionAuthoringPanel. */
import {formatGameDateReadable} from "../../runtime/gameDates.js";
import React,{useState} from "react";
import {PoliticsFlag,PoliticsSections} from "./DesignerPoliticsPrimitives.jsx";
import {DossierField,show} from "./DesignerPoliticalControls.jsx";
import {INSTITUTION_KINDS,INSTITUTION_STATUSES,INSTITUTION_MEMBER_STATUSES,INSTITUTION_MEMBER_ROLES} from "../../runtime/institutions.js";
import {institutionEligibleVoters,institutionVetoHolder} from "../../runtime/institutionalGovernance.js";
import DesignerInstitutionGovernance,{InstitutionDetail} from "./DesignerInstitutionGovernance.jsx";
import DesignerInstitutionOverview from "./DesignerInstitutionOverview.jsx";
import {BUILTIN_INSTITUTION_LOGOS} from "../../runtime/institutionLogos.js";
import {PolityMultiPicker} from "./InstitutionsWorkspace.jsx";
import "./designerPoliticalProfile.css";
import "./designerInstitutionProfile.css";

const human=value=>String(value??"").replace(/_/g," ").replace(/\b\w/g,c=>c.toUpperCase());
const profileSections = [["identity","Profile"],["visual","Visual identity"],["advanced","Advanced details"]];
const memberSections = [["members","Members"],["history","History"]];
const sectionGroups = {identity:profileSections, members:memberSections};

export function institutionTab(section) {
  return Object.keys(sectionGroups).find(key=>sectionGroups[key].some(([id])=>id===section)) || section;
}

function Card({title,action,children}){
  return <section className="oh-pwp-card"><header><h3>{title}</h3>{action}</header>{children}</section>;
}
function foundedLabel(value){return formatGameDateReadable(value)||show(value);}
function Identity({draft,edit}){
  const editing=true;
  return <Card title="About the institution">
    <div className="oh-institution-name"><DossierField label="Name" value={draft.name} onChange={v=>edit("name",v)} editing={editing}/><DossierField label="Short name" value={draft.shortName} onChange={v=>edit("shortName",v)} editing={editing}/></div>
    <DossierField label="Type" value={draft.kind} display={human(draft.kind)} kind="select" options={INSTITUTION_KINDS.map(k=>[k,human(k)])} allowEmpty={false} onChange={v=>edit("kind",v)} editing={editing}/>
    <DossierField label="Institution status" kind="select" value={draft.status} options={INSTITUTION_STATUSES.map(k=>[k,human(k)])} allowEmpty={false} onChange={v=>edit("status",v)} editing={editing}/>
    {draft.status==="provisional"&&<small>Provisional institutions activate when their founding membership requirement is met.</small>}
    <div className="oh-pwp-pair"><DossierField label="Founded" value={draft.foundedDate} kind="date" onChange={v=>edit("foundedDate",v)} editing={editing}/><DossierField label="Dissolved" value={draft.dissolvedDate} kind="date" onChange={v=>edit("dissolvedDate",v)} editing={editing}/></div>
    {editing&&<small>Leave blank if active</small>}
  </Card>;
}
function Members({detailPanel,draft,edit,memberNames,pickable,unmatched,resolvePolityOption,flagFor,addMember,removeMember,selectedInstitution}){
  const [query,setQuery]=useState("");
  const editing=true;
  const [selected,setSelected]=useState("");
  const keyOf=name=>String(resolvePolityOption(name)?.polityKey||name).toLocaleLowerCase();
  const knownMembers=new Map((selectedInstitution?.members??[]).map(member=>[keyOf(member.polity),member]));
  const edits=new Map((draft.memberEdits??[]).map(member=>[keyOf(member.polity),member]));
  const rows=memberNames.map(name=>({name,option:unmatched.has(name)?null:resolvePolityOption(name),member:{status:"member",role:"member",sinceDate:"",note:"",...knownMembers.get(keyOf(name)),...edits.get(keyOf(name))},flagged:unmatched.has(name)}));
  const active=rows.find(row=>keyOf(row.name)===selected)??rows[0];
  const institute={members:rows.map(row=>({...row.member,polity:keyOf(row.name)}))};
  const rule=draft.charter.votingRule;
  const canVote=active&&rule.type!=="unspecified"&&institutionEligibleVoters(institute,rule).includes(keyOf(active.name));
  const canVeto=canVote&&institutionVetoHolder(institute,rule,keyOf(active.name));
  const editMember=(name,patch)=>{const key=keyOf(name);edit("memberEdits",[...(draft.memberEdits??[]).filter(row=>keyOf(row.polity)!==key),{...edits.get(key),...patch,polity:resolvePolityOption(name)?.polityKey||name}]);};
  const shown=rows.filter(({name,option})=>[name,option?.label].some(value=>String(value??"").toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())));
  return <div className={detailPanel?"ef-iv-docked":"ef-iv-split"}><Card title="Member countries" action={<strong>{memberNames.length}</strong>}>
    <p>Select a country to edit its role, status and membership conditions.</p>
    {editing&&<PolityMultiPicker allowUnlisted label="Type a polity name" multiple={false} onChange={addMember} polities={pickable} value=""/>}
    <input aria-label="Search members" placeholder="Search members" value={query} onChange={e=>setQuery(e.target.value)}/>
    <div className="oh-institution-members" data-institution-member-directory="true">{shown.map(({name,option,member,flagged})=>{const label=option?.label||name;return <div key={name.toLocaleLowerCase()} data-institution-member={name} data-unmatched={flagged||undefined}>
      {flagged?<span aria-hidden="true">&#9888;</span>:<PoliticsFlag url={option?flagFor(option.polityKey):null}/>}
      <button type="button" className="oh-institution-member-select" aria-expanded={active?.name===name} onClick={()=>setSelected(keyOf(name))}><strong data-no-translate>{option?.label||name}</strong>{flagged&&<small>Not a polity in this scenario</small>}<small data-no-translate>{[...new Set([member.role,member.status].filter(Boolean).map(human))].join(" / ")}</small></button>
      {editing&&<button type="button" aria-label={`Remove ${label}`} onClick={()=>removeMember(name)}>Remove</button>}
    </div>;})}</div>
    {!memberNames.length&&<p>No starting members added.</p>}
    {unmatched.size>0&&<div role="status" data-institution-unmatched-members="true" className="oh-institution-warning">{unmatched.size===1?`${[...unmatched][0]} is not a polity in this scenario. Check the spelling: it is kept as written and may count toward quorum depending on its status and the voting rule.`:`${unmatched.size} members, marked ⚠, are not polities in this scenario. Check the spelling: they are kept as written and may count toward quorum depending on their statuses and the voting rule.`}</div>}
    {editing&&<details><summary>Advanced bulk edit member list</summary><textarea aria-label="One polity name per line" placeholder="One polity name per line" rows={6} value={draft.membersText} onChange={e=>edit("membersText",e.target.value)}/></details>}
  </Card>
    <InstitutionDetail target={detailPanel}>{active?<section className="oh-pwp-card ef-iv-live" data-institution-member-editor="true"><div className="oh-institution-actions"><strong data-no-translate>{active.option?.label||active.name}</strong></div><div className="oh-pwp-pair"><DossierField label="Membership status" kind="select" value={active.member.status} options={INSTITUTION_MEMBER_STATUSES.map(k=>[k,human(k)])} onChange={v=>editMember(active.name,{status:v})} editing={editing} allowEmpty={false}/><DossierField label="Member role" kind="select" value={active.member.role} options={INSTITUTION_MEMBER_ROLES.map(k=>[k,human(k)])} onChange={v=>editMember(active.name,{role:v})} editing={editing} allowEmpty={false}/></div><p className="ef-iv-right" role="status">{canVeto?"Can vote and use a veto on ordinary proposals.":canVote?"Can vote on ordinary proposals. No veto.":"Cannot vote on ordinary proposals."}</p><DossierField label="Member since" kind="date" value={active.member.sinceDate} onChange={v=>editMember(active.name,{sinceDate:v})} editing={editing}/>
      <DossierField label="Membership conditions" kind="prose" maxLength={600}
        description="Public terms for this member. The AI considers them in council discussions. Set voting rights in Voting."
        placeholder="For example, this member keeps its own currency."
        value={active.member.conditions??""} onChange={v=>editMember(active.name,{conditions:v})} editing={editing}/>
      {active.member.note&&active.member.note!=="Generated exact-date institutional membership baseline."&&
        <DossierField label="Previous membership note" kind="prose" value={active.member.note} editing={false}
          description="Kept for reference. Copy only the terms you want to make public into Membership conditions."/>}</section>:<p>Add a member to begin.</p>}</InstitutionDetail>
  </div>;
}
function Visual({draft,Logo,previewUrl,setLogo,fileRef,uploadLogo}){
  return <div className="oh-pwp-stack"><Card title="Visual identity"><div className="oh-institution-logo-focus"><Logo draft={draft} previewUrl={previewUrl} size="7rem"/><div><h2 data-no-translate>{draft.name||"New institution"}</h2><p data-no-translate>{draft.shortName}</p><div className="oh-institution-actions"><button type="button" onClick={()=>fileRef.current?.click()}>Upload small logo</button><button type="button" onClick={()=>setLogo({badgeKey:"",logoUrl:"",logoAsset:false})}>Clear logo</button><input accept=".gif,.jpeg,.jpg,.png,.webp" onChange={uploadLogo} ref={fileRef} type="file" hidden/></div></div></div>
  <DossierField label="Custom logo URL or asset path" value={draft.logoUrl} onChange={logoUrl=>setLogo({badgeKey:"",logoUrl,logoAsset:false})}/><p>PNG, JPEG, WebP and GIF uploads up to 256 KB can travel with the scenario. Use an asset path or URL for SVG or larger artwork.</p></Card>
  <Card title="Historical emblem"><div className="oh-institution-emblems">{Object.keys(BUILTIN_INSTITUTION_LOGOS).map(badgeKey=><button type="button" key={badgeKey} aria-pressed={!draft.logoUrl&&!draft.logoAsset&&draft.badgeKey===badgeKey} onClick={()=>setLogo({badgeKey,logoUrl:"",logoAsset:false})}><Logo draft={{badgeKey,shortName:badgeKey}} size="3.1rem"/><span data-no-translate>{badgeKey.toUpperCase()}</span></button>)}</div></Card></div>;
}
export default function DesignerInstitutionProfile(props){
  const {draft,edit,section,setSection,blocked,Logo,previewUrl,selectedIsNew,displayName,selectedInstitution}=props;
  const [editing,setEditing]=useState(selectedIsNew);
  const region=draft.charter.lifecycle.identity.geographicScope.filter(Boolean).join(", ");
  const [scope,setScope]=useState("");
  const reviewVote=key=>{setScope(key);setSection("voting");};
  const sections = sectionGroups[institutionTab(section)];
  return <div className="oh-pwp oh-institution-profile" data-designer-institution-profile="true">
    <div className="oh-pwp-hero">
      <div className="oh-pwp-hero-main">
        <Logo draft={draft} previewUrl={previewUrl} size="3.6rem"/>
        <div><small>Institution profile</small><h1 data-no-translate>{displayName}</h1>
          <p data-no-translate>{[human(draft.kind),draft.shortName].filter(Boolean).join(" · ")}</p>
        </div>
        <span className="oh-pwp-state" data-status={draft.status}>{selectedIsNew?"New draft":human(draft.status)}</span>
        {section==="identity"&&<button type="button" aria-expanded={editing} disabled={blocked} onClick={()=>setEditing(v=>!v)}>{editing?"Done":"Edit"}</button>}
      </div>
      <dl className="oh-pwp-facts">
        <div><dt>Founded</dt><dd data-no-translate={!!draft.foundedDate||undefined}>{foundedLabel(draft.foundedDate)}</dd></div>
        {region&&<div><dt>Region</dt><dd data-no-translate>{region}</dd></div>}
        {draft.dissolvedDate&&<div><dt>Dissolved</dt><dd data-no-translate>{foundedLabel(draft.dissolvedDate)}</dd></div>}
      </dl>
    </div>
  {sections && <PoliticsSections sections={sections} value={section} onChange={setSection} disabled={blocked}/>}
  <fieldset className="oh-pwp-body" disabled={blocked} key={draft.id||"new"}>
    {section==="history"&&<Card title="Membership history">
      {selectedInstitution?.membershipHistory?.length ? selectedInstitution.membershipHistory.map(entry=>
        <div className="ef-ia-history" key={entry.id}><time>{entry.date}</time><strong data-no-translate>{entry.polity || displayName}</strong>
          <span>{human(entry.action)}</span>{entry.reason&&<p data-no-translate>{entry.reason}</p>}</div>)
        : <p>No membership changes recorded.</p>}
    </Card>}
    {section==="identity"&&<DesignerInstitutionOverview {...props} reviewVote={reviewVote}>
      {editing&&<Identity {...props}/>}
    </DesignerInstitutionOverview>}
    {["voting","membership"].includes(section)&&<DesignerInstitutionGovernance {...props} {...{scope,setScope,reviewVote}}/>}
    {section==="members"&&<Members {...props}/>}
    {section==="visual"&&<Visual {...props}/>}
    {section==="advanced"&&<Card title="Advanced details"><DossierField label="Aliases" value={draft.aliasesText} onChange={v=>edit("aliasesText",v)}/><small>Comma-separated alternate names</small><DossierField label="Author note" value={draft.note} kind="prose" onChange={v=>edit("note",v)}/>{draft.id&&<div>Canonical id: <code data-no-translate>{draft.id}</code></div>}</Card>}
  </fieldset></div>;
}
