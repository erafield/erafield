/*! erafield - scenario-specific rules for offices and political groups. AGPL-3.0-or-later. */
import React from "react";
import { uiString } from "../../runtime/translator.js";
import { isParliamentarySystem } from "../../runtime/politicalActors.js";
import { officeDraftError, officeRuleError, officePowers, officeSlotLabels, officeCandidates, newOfficeRule, ruleChoices, amendRule, scopedFact } from "./politicalAuthorityUI.js";
import { politicalAutonomyRulesError } from "../../runtime/politicalAutonomy.js";

const { triggers, modes, deadlines, loss, independence, powers } = ruleChoices;
const items = value => Array.isArray(value) ? value : [];
const choice = (choices,key) => Object.hasOwn(choices,key) ? uiString(choices[key]) : uiString("Unspecified");
const action = { display:"flex", gap:"0.5rem", flexWrap:"wrap", alignItems:"center" };
const summary = { cursor:"pointer", fontWeight:700 };
const check = (text, checked, onChange) => <label style={{...action,flexWrap:"nowrap"}}>
  <input type="checkbox" style={{flex:"0 0 1rem",width:"1rem",height:"1rem",margin:0}} checked={Boolean(checked)} onChange={event=>onChange(event.target.checked)}/>
  {uiString(text)}
</label>;

function DomesticRules({draft, edit, editing, controls}) {
  const { grid, band, select, number } = controls;
  const rules = draft.autonomyRules ?? {};
  const update = (key,value) => {
    const next = { ...rules, [key]:value };
    if (value === "" || value == null) delete next[key];
    edit("autonomyRules", Object.keys(next).length ? next : null);
  };
  if (!draft.autonomyRules && (!editing || ["none","appointed"].includes(draft.constitution?.legislature) ||
    !isParliamentarySystem({type:draft.politicalSystemType}))) return null;
  const error = draft.autonomyRules && politicalAutonomyRulesError(draft.autonomyRules);
  return <details style={band}>
    <summary style={summary}>{uiString("Negotiations and confidence")}</summary>
    {editing ? <div style={grid}>
      {number("Days to answer an offer",rules.bargainingDays,value=>update("bargainingDays",value))}
      {select("When to test confidence",rules.confidenceTrigger,deadlines,value=>update("confidenceTrigger",value))}
      {number("Days until a vote",rules.confidenceDays,value=>update("confidenceDays",value),0)}
      {select("After confidence is lost",rules.loss,loss,value=>update("loss",value))}
      {select("Independent seats without instructions",rules.independents,independence,value=>update("independents",value))}
    </div> : <div style={grid}>
      {rules.bargainingDays != null && <span>{uiString("Days to answer an offer")} · {rules.bargainingDays}</span>}
      {rules.confidenceTrigger && <span>{uiString("When to test confidence")} · {choice(deadlines,rules.confidenceTrigger)}</span>}
      {rules.confidenceDays != null && <span>{uiString("Days until a vote")} · {rules.confidenceDays}</span>}
      {rules.loss && <span>{uiString("After confidence is lost")} · {choice(loss,rules.loss)}</span>}
      {rules.independents && <span>{uiString("Independent seats without instructions")} · {choice(independence,rules.independents)}</span>}
    </div>}
    {error && <small role="status">{uiString(error)}</small>}
  </details>;
}

function SlotPicker({name, value, slots, change, controls}) {
  const { entry, select } = controls;
  const custom = !slots.has(value);
  return <>
    {select(name,custom ? "" : value,{"":"Other office",...Object.fromEntries(slots)},change,true)}
    {custom && entry("Office key",value,change)}
  </>;
}

function SuccessorChain({rule, update, slots, people, controls}) {
  const { grid, stack, select, entry, number, button } = controls;
  const chain = items(rule.chain);
  const replace = (index,candidate) => update({chain:chain.map((node,i)=>i === index ? candidate : node)});
  const swap = (index,other) => {
    const next = chain.slice();
    [next[index],next[other]] = [next[other],next[index]];
    update({chain:next});
  };
  return <div style={stack}>
    <strong>{uiString("Order of succession")}</strong>
    <small>{uiString("An office passes the duty to its eligible holder. A named person keeps their place even if they leave office.")}</small>
    {chain.map((node,i)=>{
      const candidate = node || {};
      const reference = candidate.slot != null ? "slot" : candidate.officeId != null ? "officeId" : "personId";
      const set = patch => {
        const next = {...candidate,...patch};
        for (const key of Object.keys(patch)) if (patch[key] === undefined) delete next[key];
        replace(i,next);
      };
      const changeType = kind => {
        if (kind === reference) return;
        const next = {...candidate};
        delete next[reference];
        next[kind] = kind === "slot" ? (rule.slot === "headOfGovernment" ? "headOfState" : "headOfGovernment") : "";
        replace(i,next);
      };
      return <div key={i} style={stack}>
        <strong>{uiString("Candidate {{number}}",{number:i+1})}</strong>
        <div style={grid}>
          {select("Select by",reference,{slot:"Office",personId:"Person",officeId:"Office identifier"},changeType)}
          {reference === "slot" ? <SlotPicker name="Successor’s office" value={candidate.slot} slots={slots}
            change={slot=>set({slot})} controls={controls}/> : reference === "officeId" ?
            entry("Office identifier",candidate.officeId,officeId=>set({officeId})) : <>
            {select("Person",people.has(candidate.personId) ? candidate.personId : "",
              {"":"Other person",...Object.fromEntries(people)},personId=>set({personId}),true)}
            {!people.has(candidate.personId) && entry("Person identifier",candidate.personId,personId=>set({personId}))}
          </>}
          {number("Rank",candidate.rank,rank=>set({rank}),0)}
        </div>
        <div style={action}>
          {i>0 && <button type="button" style={button} onClick={()=>swap(i,i-1)}>{uiString("Move up")}</button>}
          {i+1<chain.length && <button type="button" style={button} onClick={()=>swap(i,i+1)}>{uiString("Move down")}</button>}
          <button type="button" style={button} onClick={()=>update({chain:chain.filter((_,index)=>index!==i)})}>
            {uiString("Remove candidate")}
          </button>
        </div>
      </div>;
    })}
    <div style={action}>
      <button type="button" style={button} disabled={chain.length>=256}
        onClick={()=>update({chain:[...chain,{slot:rule.slot === "headOfGovernment" ? "headOfState" : "headOfGovernment"}]})}>
        {uiString("Add candidate")}
      </button>
    </div>
  </div>;
}

function Identities({draft, edit, slots, names, controls}) {
  const { select, entry, stack, grid, band, button } = controls;
  const links = draft.officePersonIds || {};
  const people = items(draft.officePeople);
  const definitions = draft.officeDefinitions || {};
  const offices = new Map(slots);
  for (const rule of items(draft.officeRules)) {
    if (typeof rule?.slot==="string" && rule.slot && !offices.has(rule.slot)) offices.set(rule.slot,rule.slot);
  }
  const collective = (slot,active) => {
    const next = {...definitions};
    const spec = {...definitions[slot]};
    if (active) spec.collective=true;
    else delete spec.collective;
    if (Object.keys(spec).length) next[slot]=spec;
    else delete next[slot];
    edit("officeDefinitions",Object.keys(next).length ? next : null);
  };
  const declared = Object.fromEntries(people.filter(p=>p?.id && p.name).map(p=>[p.id,p.name+" · "+p.id]));
  const link = (slot,id) => {
    const next = {...links,[slot]:id};
    if (!id) delete next[slot];
    edit("officePersonIds",Object.keys(next).length ? next : null);
  };
  const error = officeDraftError("officePersonIds",links) || officeDraftError("officePeople",people);
  const update = (index,patch) => edit("officePeople",people.map((person,i)=>i===index ? {...person,...patch} : person));
  return <details style={band}>
    <summary style={summary}>{uiString("People and shared offices")}</summary>
    <div style={stack}>
      <small>{uiString("Use the same person identifier only for a verified identity. A death then affects every linked office, even in another country.")}</small>
      <div style={grid}>
        {[...offices].map(([slot,title])=>{
          const name = names.get(slot);
          const previous = draft._officeReferences?.[slot];
          return <div key={slot}>
            <strong data-no-translate>{title}{name && <> · {name}</>}</strong>
            {name || (links[slot] && !Object.hasOwn(declared,links[slot])) ?
              entry("Shared person identifier",links[slot],value=>link(slot,value),
                {placeholder: previous?.name === name ? previous?.id : uiString("Separate identity")}) :
              select("Opening holder",links[slot],{"":"Unspecified",...declared},value=>link(slot,value),true)}
            {check("Collective office",definitions[slot]?.collective,active=>collective(slot,active))}
          </div>;
        })}
      </div>
      {people.map((person,i)=><div key={i} style={band}>
        <div style={grid}>
          {entry("Candidate name",person?.name,name=>update(i,{name}))}
          {entry("Person identifier",person?.id,id=>update(i,{id}))}
          {entry("Birth date",person?.birthDate,birthDate=>update(i,{birthDate:birthDate || undefined}),{placeholder:"YYYY-MM-DD"})}
        </div>
        <div style={action}>
          <button type="button" style={button} onClick={()=>edit("officePeople",people.filter((_,index)=>index!==i))}>
            {uiString("Remove person")}
          </button>
        </div>
      </div>)}
      <div style={action}>
        <button type="button" style={button}
          onClick={()=>edit("officePeople",[...people,{id:"person-" + globalThis.crypto.randomUUID(),name:""}])}>
          {uiString("Add person")}
        </button>
      </div>
      {error && <small role="status">{uiString(error)}</small>}
    </div>
  </details>;
}

function OfficeSchedule({draft,edit,slots,people,controls}) {
  const { entry, select, grid, band, stack, button } = controls;
  const facts = items(draft.officeSchedule);
  const error = officeDraftError("officeSchedule",draft.officeSchedule,draft);
  const change = (index,patch) => edit("officeSchedule",facts.map((item,i)=>{
    if (i!==index) return item;
    const fact = {...item,...patch};
    if (!scopedFact(fact.kind)) delete fact.slot;
    return fact;
  }));
  return <details style={band}>
    <summary style={summary}>{uiString("Scheduled facts")} · {facts.length}</summary>
    <div style={stack}>
      <small>{uiString("These events take effect on their dates. The rules in force then determine the consequences.")}</small>
      {facts.map((row,index)=>{
        const fact = row || {};
        return <fieldset key={fact.id || index} style={band}>
          <legend>{uiString("Fact {{number}}",{number:index+1})}</legend>
          <div style={grid}>
            {entry("Date",fact.date,date=>change(index,{date}),{placeholder:"YYYY-MM-DD"})}
            {select("Fact",fact.kind,ruleChoices.facts,kind=>change(index,{kind}))}
            {select("Person",fact.personId,{"":"Choose a person",...Object.fromEntries(people)},personId=>change(index,{personId}),true)}
            {scopedFact(fact.kind) && <SlotPicker name="Office" value={fact.slot} slots={slots}
              change={slot=>change(index,{slot})} controls={controls}/>}
          </div>
          <div style={action}>
            <button type="button" style={button} onClick={()=>edit("officeSchedule",facts.filter((_,i)=>i!==index))}>
              {uiString("Remove fact")}
            </button>
          </div>
        </fieldset>;
      })}
      <div style={action}>
        <button type="button" style={button}
          onClick={()=>edit("officeSchedule",[...facts,{id:"fact-" + globalThis.crypto.randomUUID(),date:"",kind:"",personId:""}])}>
          {uiString("Schedule a fact")}
        </button>
      </div>
      {error && <small role="status">{uiString(error)}</small>}
    </div>
  </details>;
}

function OfficeRule({rule, definitions, update, remove, slots, people, controls}) {
  const { entry, grid, stack, band, select, number, lines, button } = controls;
  const temporary = ["acting","regent"].includes(rule.mode);
  const transfer = temporary || rule.mode === "automatic";
  const council = rule.mode === "council" || rule.onExhausted === "council";
  const election = rule.mode === "election" || rule.onExhausted === "election";
  const error = officeRuleError([rule],definitions);
  const powerOptions = officePowers(rule.slot,definitions);
  const powerList = items(rule.powers);
  return <fieldset style={band}>
    <legend>{slots.get(rule.slot) || String(rule.slot || "")} · {choice(triggers,rule.trigger)}</legend>
    {rule.source==="generated" && <div style={stack}>
      <small>{uiString("Generated provision")}{typeof rule.uncertainty==="string" && <> · {rule.uncertainty}</>}</small>
      {check("Use this provision",rule.accepted,accepted=>update({accepted}))}
    </div>}
    <div style={grid}>
      <SlotPicker name="Office" value={rule.slot} slots={slots} change={slot=>update({slot})} controls={controls}/>
      {select("Trigger",rule.trigger,triggers,trigger=>update({trigger}))}
      {select("Outcome",rule.mode,modes,mode=>update({mode}))}
      {entry("Effective from",rule.from,from=>update({from}),{placeholder:"YYYY-MM-DD"})}
      {entry("Ends before",rule.until,until=>update({until}),{placeholder:"YYYY-MM-DD"})}
      {number("Priority",rule.priority,priority=>update({priority}),Number.MIN_SAFE_INTEGER)}
    </div>
    {transfer && <>
      <SuccessorChain {...{rule,update,slots,people,controls}}/>
      <details>
        <summary style={summary}>{uiString("Eligibility and fallback")}</summary>
        <div style={grid}>
          {number("Minimum age",rule.minAge,minAge=>update({minAge}),0)}
          {number("Maximum terms",rule.maxTerms,maxTerms=>update({maxTerms}))}
          {lines("Excluded person identifiers",rule.excludedIds,excludedIds=>update({excludedIds}))}
          {lines("Incompatible office keys",rule.incompatibleSlots,incompatibleSlots=>update({incompatibleSlots}))}
          {select("If no candidate qualifies",rule.onExhausted,{"":"Unspecified",council:"Council decision",election:"Election",vacant:"Leave vacant"},
            onExhausted=>update({onExhausted}))}
          {check("Require consent",rule.requiresConsent,requiresConsent=>update({requiresConsent}))}
        </div>
      </details>
    </>}
    {temporary && <>
      <strong>{uiString("Delegated powers")}</strong>
      <div style={grid}>
        {[...new Set([...powerOptions,...powerList])].map(power=><div key={power}>
          {check(Object.hasOwn(powers,power) ? powers[power] : power,powerList.includes(power),enabled=>update({
            powers:enabled ? [...powerList,power] : powerList.filter(value=>value!==power),
          }))}
        </div>)}
      </div>
    </>}
    <div style={grid}>
      {(council || rule.trigger==="appointment" || rule.trigger==="delegation" || rule.authorityId) &&
        entry("Deciding authority identifier",rule.authorityId,authorityId=>update({authorityId}))}
      {council && <>
        {lines("Voting member identifiers",rule.memberIds,memberIds=>update({memberIds}))}
        {number("Quorum",rule.quorum,quorum=>update({quorum}))}
        {number("Votes required",rule.threshold,threshold=>update({threshold}))}
      </>}
      {temporary && number("Temporary mandate in days",rule.durationDays,durationDays=>update({durationDays}))}
      {rule.mode==="automatic" && number("Term in days",rule.durationDays,durationDays=>update({durationDays}))}
      {(temporary || election || council) && number(council ? "Days to convene the council" : "Days to hold an election",rule.electionDays,electionDays=>update({electionDays}))}
      {temporary && number("Days until review",rule.reviewDays,reviewDays=>update({reviewDays}))}
    </div>
    {error && <small role="status">{uiString(error)}</small>}
    <div style={action}><button type="button" style={button} onClick={remove}>{uiString("Remove office rule")}</button></div>
  </fieldset>;
}

export default function PoliticalAuthorityEditor({draft,edit,editing,controls}) {
  const { band, stack, button } = controls;
  const slots = officeSlotLabels(draft);
  const {names, people} = officeCandidates(draft,slots);
  const rules = items(draft.officeRules);
  return <>
    {editing ? <div style={band}>
      <strong>{uiString("Office rules")}</strong>
      <small>{uiString("Set separate rules for each office and event. Leave dates blank for an open interval.")}</small>
      <Identities {...{draft,edit,slots,names,controls}}/>
      {Object.hasOwn(draft,"officeSchedule") && <OfficeSchedule {...{draft,edit,slots,people,controls}}/>}
      {rules.map((rule,i)=><OfficeRule key={rule?.id || i} rule={rule ?? {}} definitions={draft.officeDefinitions} {...{slots,people,controls}}
        update={patch=>edit("officeRules",rules.map((row,index)=>index===i ? amendRule(row || {},patch) : row))}
        remove={()=>edit("officeRules",rules.filter((_,index)=>index!==i))}/>)}
      <div style={action}>
        <button type="button" style={button} onClick={()=>edit("officeRules",[...rules,newOfficeRule()])}>
          {uiString("Add office rule")}
        </button>
      </div>
    </div> : rules.length>0 && <div style={stack}>
      {rules.map((rule,i)=>rule && <div key={i} style={band}>
        <strong>{slots.get(rule.slot) || String(rule.slot || "")} · {choice(triggers,rule.trigger)}</strong>
        <span>{choice(modes,rule.mode)}{rule.source==="generated" && !rule.accepted && <> · {uiString("Awaiting review")}</>}</span>
        {rule.from && <small>{uiString("Effective from")} · {rule.from}</small>}
        {rule.until && <small>{uiString("Ends before")} · {rule.until}</small>}
      </div>)}
    </div>}
    <DomesticRules {...{draft,edit,editing,controls}}/>
  </>;
}
