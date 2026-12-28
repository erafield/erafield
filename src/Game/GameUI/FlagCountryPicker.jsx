import {bundledFlagUrl} from "../../runtime/countryFlags.js";
import React,{useState} from "react";
import {countries,countryKey,label} from "./flagCountries.js";

export function Options({values,empty}){
  return <>{empty&&<option value="">{empty}</option>}{values.map(value=>
    <option key={value} value={value}>{label(value)}</option>)}</>;
}

export default function FlagCountryPicker({selected,onChange,limit=1}){
  const [query,search]=useState(""),[focus,show]=useState(false);
  const name=query.trim(),needle=name.toLowerCase();
  const matches=countries.filter(c=>!selected.some(x=>x.key===c.key)&&
    [c.name,...c.aliases,c.image].some(s=>s?.toLowerCase().includes(needle)));
  const add=country=>{onChange([...selected,country]);search("");show(false);};
  return <div className="fs-country" onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget))show(false);}}>
    <div>{limit>1?"Countries or polities":"Country or polity"}</div>
    {selected.map(c=><button type="button" className="fs-chip" key={c.key} onClick={()=>onChange(selected.filter(x=>x.key!==c.key))}>
      {c.name} ×</button>)}
    {selected.length<limit&&<>
      <input type="search" aria-label="Find a country" placeholder="Name or alias" maxLength={80}
        value={query} onFocus={()=>show(true)} onChange={e=>{search(e.target.value);show(true);}}
        onKeyDown={e=>{
          if(e.key==="Escape")show(false);
          if(e.key==="Enter"){e.preventDefault();if(matches.length&&name)add(matches[0]);}
        }}/>
      {focus&&<div className="fs-country-results">
        {matches.map(c=><button type="button" key={c.key} onClick={()=>add(c)}>
          {c.image&&<img src={bundledFlagUrl("https://flagcdn.com/"+c.image+".svg")} loading="lazy" alt=""/>}{c.name}
        </button>)}
        {name&&!selected.some(x=>x.name.toLowerCase()===needle)&&["fictional","historic"].map(kind=>
          <button type="button" key={kind} onClick={()=>add({key:countryKey(kind,name),name})}>
            {label(kind)} · {name}</button>)}
      </div>}
    </>}
  </div>;
}
