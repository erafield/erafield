/*! erafield - shared scenario controls for political rules. AGPL-3.0-or-later. */
import React from "react";
import PoliticalAuthorityEditor from "./PoliticalAuthorityEditor.jsx";
import { electionEditorActor } from "./countryEditorPolitical.js";
import ElectionOptionsEditor from "./ElectionOptionsEditor.jsx";
import { POLITICAL_SYSTEM_TYPES } from "../../runtime/politicalActors.js";
import { POLITICAL_TEMPLATES, politicalFlagRule, politicalFlagUrl, politicalRulesError } from "../../runtime/politicalConstitution.js";
import { bundledFlagUrl } from "../../runtime/countryFlags.js";
import PolityFlagPicker from "./PolityFlagPicker.jsx";
import { uiString } from "../../runtime/translator.js";
import {
  authoringInputStyle as input, authoringOptionStyle as option, authoringLabelStyle as label,
  authoringButtonStyle as button,
} from "./scenarioAuthoringStyles.js";

const grid = { display: "grid", gap: "0.65rem", gridTemplateColumns: "repeat(auto-fit,minmax(min(100%,13rem),1fr))" };
const stack = { display: "grid", minWidth: 0, gap: "0.75rem" };
const band = { ...stack, border: 0, borderTop: "1px solid var(--oh-grey-border)", padding: "0.8rem 0 0", margin: 0 };
const legislature = { unknown: "Unspecified", elected: "Elected", appointed: "Appointed", none: "No legislature" };
const offices = { headOfState: "Head of state", headOfGovernment: "Head of government" };
const contests = { legislative: "Legislature", "head-of-state": "Head of state", "head-of-government": "Head of government" };
const scopes = { national: "National", regional: "Regional", local: "Local" };
const routes = { unknown: "Unspecified", election: "Election", hereditary: "Hereditary succession",
  designation: "Designated successor", council: "Council decision", appointment: "Appointment" };
const allocations = { "": "Choose a method", "largest-remainder": "Largest remainder", dhondt: "D'Hondt", "sainte-lague": "Sainte-Lague" };
const systems = { "": "Unspecified", pr: "Proportional representation", fptp: "Single-member districts", "district-runoff": "Two-round districts",
  mixed: "Mixed system", indirect: "Electoral college", plurality: "Plurality", runoff: "Two rounds" };
const group = (name, control) => <label style={{...label,display:"grid",alignContent:"start",gap:5,minWidth:0}}>
  <span>{uiString(name)}</span>{control}
</label>;
const select = (name,value,choices,onChange,raw=false) => group(name,
  <select value={value ?? ""} style={input} onChange={event=>onChange(event.target.value)}>
    {Object.entries(choices).map(([id,title])=><option key={id} style={option} value={id} data-no-translate={raw && id ? true : undefined}>
      {raw && id ? title : uiString(title)}
    </option>)}
  </select>);
const entry = (name,value,onChange,props={}) => group(name,
  <input value={value ?? ""} style={input} onChange={event=>onChange(event.target.value)} {...props}/>);
const number = (name,value,onChange,min=1,step=1) => entry(name,value,
  raw=>onChange(raw === "" ? undefined : Number(raw)),{type:"number",min,step});
const lines = (name,value,onChange) => group(name,
  <textarea rows={3} value={Array.isArray(value)?value.join("\n"):""} style={{...input,resize:"vertical"}}
    onChange={event=>onChange(event.target.value ? event.target.value.split("\n") : [])}/>);
const list = rows => Array.isArray(rows) ? rows : [];
const controls = { grid, stack, band, button, select, entry, number, lines };

function VotingRules({kind,rules,change}) {
  const values = kind === "legislative" ? ["", "pr","fptp","district-runoff","mixed"] : ["","plurality","runoff","indirect"];
  const update = patch => change({...rules,...patch});
  const system = rules?.system;
  if (!Object.hasOwn(contests,kind) && !system) return <small>Choose the office in the election schedule to set voting rules.</small>;
  return <div style={grid}>
    {select("Voting system",system,Object.fromEntries(values.map(id=>[id,systems[id]])),id=>change(id ? {system:id} : null))}
    {["pr","mixed"].includes(system) && <>
      {select("Seat allocation",rules.method,allocations,method=>update({method}))}
      {number("Threshold (%)",rules.thresholdPercent,thresholdPercent=>update({thresholdPercent}),0,0.01)}
    </>}
    {system === "mixed" && <>
      {select("District and list seats",rules.mixedMode,{"":"Choose a method",parallel:"Parallel",compensatory:"Compensatory"},mixedMode=>update({mixedMode}))}
      {number("District seats",rules.districtCount,districtCount=>update({districtCount}))}
    </>}
    {system === "indirect" && <>
      {select("Decision rule",rules.method,{"":"Choose a method",majority:"Majority",plurality:"Plurality"},method=>update({method}))}
      {number("Number of electors",rules.electorCount,electorCount=>update({electorCount}))}
    </>}
  </div>;
}

function ElectionWindow({row,index,update,remove}) {
  return <fieldset style={band}>
    <legend>{uiString("Additional contest")} {index+1}</legend>
    <div style={grid}>
      {select("Scope",row.scope || "national",scopes,scope=>update({scope}))}
      {select("Office",row.kind,contests,kind=>update({kind,rules:undefined}))}
      {entry("Contest name",row.contestId,contestId=>update({contestId:contestId || undefined}),{maxLength:120})}
      {entry("Earliest date",row.earliestDate,earliestDate=>update({earliestDate}),{placeholder:"YYYY-MM-DD"})}
      {entry("Latest date",row.latestDate,latestDate=>update({latestDate}),{placeholder:"YYYY-MM-DD"})}
    </div>
    <VotingRules kind={row.kind} rules={row.rules} change={rules=>update({rules:rules || undefined})}/>
    <button type="button" style={{...button,justifySelf:"start"}} onClick={remove}>Remove contest</button>
  </fieldset>;
}

function RuleFlag({rule,owner,rows,flagFor,onChange}) {
  const [open,setOpen] = React.useState(false);
  const url = politicalFlagUrl(rule);
  const pick = imageUrl => {
    const next = imageUrl === null ? undefined : politicalFlagRule(rule.systemType,imageUrl);
    if (next === null) return false;
    onChange(next);
  };
  return <div style={{...stack,gap:5,alignContent:"start"}}>
    <span style={{...label,marginBottom:0}}>Replacement flag</span>
    <button type="button" aria-haspopup="dialog" style={{...button,minHeight:"2.45rem"}} onClick={()=>setOpen(true)}>
      {url && <img alt="" src={bundledFlagUrl(url)} style={{width:"2rem",height:"1.3rem",objectFit:"contain"}}/>}
      {url ? uiString("Change flag") : uiString("Choose a flag")}
    </button>
    {open && <PolityFlagPicker ownerCode={owner} currentFlag={url} canRemove={!!url}
      mapFlags={Object.fromEntries(rows.map(row=>[row.label,flagFor(row.polityKey)]))}
      onPick={pick} onClose={()=>setOpen(false)}/>}
  </div>;
}

export default function PoliticalRulesEditor({draft,edit,editing=true,owner,rows=[],flagFor}) {
  const law = draft.constitution ?? { office:"headOfState",succession:"unknown",legislature:"unknown",institutions:[],authoritySources:[] };
  const change = patch => edit("constitution",{...law,...patch});
  const windows = list(draft.electionCalendar);
  const confidence = draft.confidenceRules;
  const primary = draft.nextElectionSchedule?.kind || draft.nextElectionKind;
  const selected = POLITICAL_TEMPLATES.find(row=>row.template===law.template);
  const authorities = [...list(draft.parties),...list(draft.powerBlocs)].filter(row=>row.id && !row.residual);
  const authority = authorities.find(row=>row.id===law.appointingActorId);
  const build = id => {
    const template = POLITICAL_TEMPLATES.find(row=>row.template===id);
    if (!template) return change({template:undefined});
    edit("constitution",{...template.constitution,...(law.flagRule ? {flagRule:law.flagRule} : {})});
    edit("politicalSystemType",template.type);
    edit("politicalRepresentation",template.representation);
    edit("governmentForm",uiString(template.label));
  };
  if (!editing) return <div style={stack}>
    <div style={grid}>
      <div><small>Legislature</small><p>{uiString(legislature[law.legislature] || "Unspecified")}</p></div>
      <div><small>{uiString(offices[law.office] || "Office")}</small><p>{uiString(routes[law.succession] || "Unspecified")}</p></div>
      <div><small>Voting system</small><p>{uiString(systems[draft.electionRules?.system] || "Unspecified")}</p></div>
    </div>
    {authority && <p data-no-translate>{authority.name}</p>}
    {law.heir && <p data-no-translate>{law.heir.name}</p>}
    {list(law.institutions).length > 0 && <div><small>Institutions</small><p data-no-translate>{law.institutions.join(" · ")}</p></div>}
    {list(law.authoritySources).length > 0 && <div><small>Sources of authority</small><p data-no-translate>{law.authoritySources.join(" · ")}</p></div>}
    {!draft._reviewLocked && <PoliticalAuthorityEditor {...{draft,edit,editing,controls}}/>}
    {windows.map((row,index)=><div key={index} style={band}>
      <strong>{uiString(scopes[row.scope || "national"])} · {uiString(contests[row.kind])}</strong>
      <span data-no-translate>{row.contestId} {row.earliestDate} – {row.latestDate}</span>
    </div>)}
  </div>;
  const actor = electionEditorActor(draft);
  const error = politicalRulesError(actor);
  return <div style={{...stack,marginTop:"0.6rem",fontSize:"0.8rem",lineHeight:1.45}}>
    {select("Starting configuration",selected?.template,{"":"Custom",...Object.fromEntries(POLITICAL_TEMPLATES.map(row=>[row.template,row.label]))},build)}
    <small>Choosing a configuration replaces the system, institutions and succession rule. Existing election dates stay in place.</small>
    <div style={grid}>
      {lines("Institutions",law.institutions,institutions=>change({institutions}))}
      {lines("Sources of authority",law.authoritySources,authoritySources=>change({authoritySources}))}
    </div>
    <small>Enter one name per line.</small>
    <div style={grid}>
      {select("Legislature",law.legislature,legislature,value=>change({legislature:value}))}
      {select("Office",law.office,offices,office=>change({office}))}
      {select("Succession",law.succession,routes,succession=>change({succession,heir:undefined,appointingActorId:undefined}))}
      {["hereditary","designation"].includes(law.succession) &&
        entry("Named successor",law.heir?.name,name=>change({heir:name?{name}:undefined}))}
      {["council","appointment"].includes(law.succession) &&
        select("Appointing body",law.appointingActorId,{"":"Choose a party or power bloc",
          ...Object.fromEntries(authorities.map(row=>[row.id,row.name || row.id]))},appointingActorId=>change({appointingActorId}),true)}
    </div>
    {(law.legislature !== "none" || confidence) && <div style={grid}>
      {select("Confidence vote",confidence?.method,{"":"Unspecified",absolute:"Majority of members",simple:"Majority of votes cast"},
        method=>edit("confidenceRules",method?{...confidence,method}:null))}
      {confidence && number("Quorum",confidence.quorum,quorum=>edit("confidenceRules",{...confidence,quorum}))}
    </div>}
    {!draft._reviewLocked && <PoliticalAuthorityEditor {...{draft,edit,editing,controls}}/>}
    <div style={band}>
      <strong>Primary election</strong>
      <VotingRules kind={primary} rules={draft.electionRules} change={value=>edit("electionRules",value)}/>
    </div>
    {windows.map((row,index)=><ElectionWindow key={index} {...{row,index}}
      update={patch=>edit("electionCalendar",windows.map((item,i)=>i===index?{...item,...patch,id:undefined}:item))}
      remove={()=>edit("electionCalendar",windows.filter((_,i)=>i!==index))}/>)}
    <button type="button" style={{...button,justifySelf:"start"}} disabled={windows.length>=64}
      onClick={()=>edit("electionCalendar",[...windows,{kind:"legislative",scope:"national",earliestDate:"",latestDate:""}])}>Add election window</button>
    {!draft._reviewLocked && <ElectionOptionsEditor {...{actor,edit}}/>}
    <div style={{...band,...grid}}>
      {select("Change flag under",law.flagRule?.systemType,{"":"No automatic flag change",
        ...Object.fromEntries(POLITICAL_SYSTEM_TYPES.map(type=>[type,type.replaceAll("_"," ")]))},
        systemType=>change({flagRule:systemType?{...law.flagRule,systemType}:undefined}))}
      {law.flagRule && <RuleFlag key={owner} rule={law.flagRule} {...{owner,rows,flagFor}}
        onChange={flagRule=>change({flagRule})}/>}
    </div>
    {error && <small role="status">{uiString(error)}</small>}
  </div>;
}
