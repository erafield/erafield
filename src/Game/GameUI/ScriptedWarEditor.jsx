// Coalition authoring uses stable polity IDs. Display names can change independently.
import React, { useId, useState, useEffect, useRef } from "react";
import { SCRIPTED_WAR_LIMIT, scriptedWarRivalries, scriptedWarSides } from "../../../server/scriptedImpacts.js";
import { removeWarSide, scriptedEventPickerLabel } from "./scriptedEventAuthoring.js";

const fold = value => String(value).normalize("NFD").replace(/\p{M}/gu,"").toLowerCase();

function CountrySearch({ label, options, selected, onAdd }) {
  const id = useId();
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const name = query.trim();
  const needle = fold(name);
  const matches = options.filter(item => !selected.has(item.id)
    && (fold(item.label).includes(needle) || fold(item.id).includes(needle)));
  const exact = options.some(item => fold(item.id) === needle || fold(item.label) === needle)
    || [...selected].some(key => fold(key) === needle);
  const choices = matches.slice(0, 8);
  // A new polity can be founded on this same event. Keep that deliberate
  // option separate from matches, without saving partially typed searches.
  if (name && !exact) choices.push({ id:name, label:name, custom:true });
  const position = Math.min(active, Math.max(0, choices.length-1));
  const menu = useRef(null);
  useEffect(()=>{
    const option = menu.current?.children[position];
    if (option) option.scrollIntoView({block:"nearest"});
  }, [open,position]);
  const add = item => {
    if (!item) return;
    onAdd(item.id);
    setQuery("");
    setActive(0);
    setOpen(false);
  };
  return <div className="se-country" onBlur={e=>{ if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false); }}>
    <input role="combobox" aria-label={label} aria-controls={id} aria-expanded={open}
      aria-activedescendant={open && choices.length ? id+"-"+position : undefined}
      aria-autocomplete="list" placeholder="Find a country or ID" autoComplete="off" maxLength={160}
      value={query} onFocus={()=>setOpen(true)} onClick={()=>setOpen(true)}
      onChange={e=>{setQuery(e.target.value); setActive(0); setOpen(true);}}
      onKeyDown={e=>{
        if (e.nativeEvent.isComposing) return;
        if (e.key==="Escape" && open) { e.preventDefault(); e.stopPropagation(); setOpen(false); }
        if (e.key==="ArrowDown" || e.key==="ArrowUp") {
          e.preventDefault(); setOpen(true);
          setActive(open && choices.length ? (position+(e.key==="ArrowUp"?-1:1)+choices.length)%choices.length : 0);
        }
        if (e.key==="Enter") { e.preventDefault(); if(open) add(choices[position]); else setOpen(true); }
      }}/>
    {open && <div role="listbox" ref={menu} id={id} aria-label={label} className="se-options">
      {choices.map((item, index)=><button type="button" role="option" aria-selected={index===position}
        key={item.id} id={id+"-"+index} tabIndex={-1}
        onMouseDown={e=>e.preventDefault()} onClick={()=>add(item)}>
        <span data-no-translate>{item.label}</span>
        {item.custom ? <small>Use exact ID</small> : item.label!==item.id && <small data-no-translate>{item.id}</small>}
      </button>)}
      {!choices.length && <small>{exact ? "Already selected" : "No available countries"}</small>}
    </div>}
  </div>;
}

export default function ScriptedWarEditor({row, options, onChange}) {
  const sides = scriptedWarSides(row).map(side=>side.filter(Boolean));
  const selected = new Set(sides.flat());
  const rivalries = scriptedWarRivalries(row);
  const two = sides.length === 2;
  const title = i => two ? (i ? "Defending side" : "Declaring side") : "Side " + (i+1);
  const leaders = sides.map((side,i)=>side[0] ? scriptedEventPickerLabel(side[0],options) : title(i));
  const name = i => leaders.indexOf(leaders[i]) !== leaders.lastIndexOf(leaders[i])
    ? leaders[i] + " (" + sides[i][0] + ")" : leaders[i];
  const update = (sides, pairs = rivalries) => onChange({sides,rivalries:pairs});
  const changeSide = (i,members) => update(sides.map((side,j)=>i===j ? members : side));
  const pairs = sides.flatMap((_,i)=>sides.slice(i+1).map((_,offset)=>[i,i+offset+1]));
  const chosen = new Map(rivalries.map((pair,i)=>[[...pair].sort((a,b)=>a-b).join("-"), i]));
  return <section className="se-war">
    <label>War name (optional)
      <input aria-label="War name (optional)" maxLength={160} placeholder="War name" value={row.warTitle || ""}
        onChange={e=>onChange({warTitle:e.target.value})}/>
    </label>
    <div className="se-row">
      <div><strong>Participants</strong>
        <div className="se-help">Countries on the same side fight together. Add a side for an independent faction.</div>
      </div>
      <button type="button" className="se-button" disabled={sides.length>=SCRIPTED_WAR_LIMIT || selected.size>=SCRIPTED_WAR_LIMIT}
        onClick={()=>update([...sides,[]])}>+ Add side</button>
    </div>
    <div className="se-sides">
      {sides.map((side,i)=><div className="se-side" key={i}>
        <header><strong>{title(i)}</strong><small>{side.length}</small>
          {!two && <button type="button" className="se-remove" aria-label={"Remove "+title(i)}
            onClick={()=>onChange(removeWarSide(sides,rivalries,i))}>Remove</button>}
        </header>
        {side.length>0 && <ul>
          {side.map((id,j)=>{
            const label=scriptedEventPickerLabel(id,options);
            return <li key={id+"-"+j}>
              <span><strong data-no-translate>{label}</strong>
                <small>{j ? "Ally" : "Lead"}{!options.some(o=>o.id===id) ? " - Custom ID" : label!==id && <span data-no-translate> - {id}</span>}</small>
              </span>
              <button type="button" aria-label={"Remove "+label} title={"Remove "+label}
                onClick={()=>changeSide(i,side.filter((_,k)=>k!==j))}>&times;</button>
            </li>;
          })}
        </ul>}
        {selected.size < SCRIPTED_WAR_LIMIT && <CountrySearch
          label={(side.length ? "Add ally" : "Add country")+" - "+title(i)}
          options={options} selected={selected} onAdd={id=>changeSide(i,[...side,id])}/>}
      </div>)}
    </div>
    {(!two || !chosen.has("0-1")) && <fieldset className="se-rivalries">
      <legend>Rivalries <small>{rivalries.length} / {pairs.length}</small></legend>
      <div className="se-help">Only checked pairs fight. Sharing an enemy does not make two sides allies.</div>
      <div>{pairs.map(([i,j])=>{
        const key = i+"-"+j;
        const index = chosen.get(key);
        return <label key={key}>
          <input type="checkbox" checked={index!==undefined} disabled={index===undefined && rivalries.length>=SCRIPTED_WAR_LIMIT}
            onChange={e=>update(sides, e.target.checked ? [...rivalries,[i,j]] : rivalries.filter((_,n)=>n!==index))}/>
          <span data-no-translate>{name(i)} <small>vs</small> {name(j)}</span>
        </label>;
      })}</div>
    </fieldset>}
  </section>;
}
