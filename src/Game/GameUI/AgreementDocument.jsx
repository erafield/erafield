/*! erafield | Diplomatic correspondence. AGPL-3.0-or-later. */
import React, { useEffect, useState } from "react";
import { JSON_URLS, readJson } from "../../runtime/assets.js";
import { postingLimit } from "../../runtime/foreignForces.js";
import { AGREEMENT_EFFECT_LISTS } from "../../runtime/agreementEffects.js";
import { deploymentProgress, territoryShapes } from "./agreementProgress.js";
import "./agreements.css";

export function TerritoryPreview({regions}) {
  const [open,setOpen] = useState(false);
  const [preview,show] = useState();
  const key = JSON.stringify(regions);
  const url = JSON_URLS.regionsGeojson;
  const paths = preview?.key===key && preview.url===url ? preview.paths : undefined;
  useEffect(()=>{
    if (!open) return;
    let live = true;
    readJson(url,{defaultValue:null,clone:false}).then(data=>{
      if (live) show({url,key,paths:territoryShapes(data?.features,JSON.parse(key))});
    }).catch(()=>{if (live) show({url,key,paths:null});});
    return ()=>{live=false;};
  },[open,key,url]);
  if (!regions.length) return null;
  return <details onToggle={e=>setOpen(e.currentTarget.open)}>
    <summary>View affected regions · {new Set(regions).size}</summary>
    {open && (paths ? <svg viewBox="0 0 320 140" role="img" aria-label="Affected regions" width="100%" height="140">
      {paths.map((d,i)=><path key={i} d={d} fillRule="evenodd" fill="#498782" stroke="#f2d89e" strokeWidth=".8"/>)}
    </svg> : <small>{paths === null ? "No unambiguous outline available for these regions." : "Reading map…"}</small>)}
  </details>;
}

function Progress({world,record,viewer,date,kind}) {
  const volunteer = kind === "volunteers";
  const {assigned,deployed,ceiling,units,waiting} = deploymentProgress(world,record,date,kind);
  const ours = record.parties[0] === viewer;
  return <section className="ef-deployment">
    <strong>{volunteer ? "Volunteers" : "Stationed troops"} · {deployed} deployed</strong>
    {ceiling > 0 && <span>{assigned} of {ceiling} assigned across agreements</span>}
    {units.map(u=><div key={u.id}><span data-no-translate>{u.name}</span>
      <span>{u.state}{u.ready && <> · Ready {u.ready}</>}{u.arrival && <> · Arrives {u.arrival}</>}</span></div>)}
    {!ceiling ? <small>Deployment no longer authorized.</small> : assigned < ceiling &&
      <small>{ours ? "Assign troops in War Room orders." : waiting ? "Signed · Awaiting dispatch" :
        assigned ? "Partly filled · No further orders recorded." : "Unfilled · No dispatch recorded."}</small>}
  </section>;
}

export function MilitaryTerms({terms,parties,world,date}) {
  if (!terms || !parties?.length) return null;
  const [sender,host] = parties;
  const war = terms.warId && world?.wars?.find(w=>w.id===terms.warId);
  const limit = terms.volunteers && world && date && postingLimit(world,sender,date);
  return <dl className="ef-agreement-facts">
    {terms.volunteers > 0 && <>
      <dt>Forces</dt><dd>Up to {terms.volunteers} volunteer {terms.volunteers===1?"division":"divisions"}
        {limit > 0 && <small>Up to {(terms.volunteers*limit).toLocaleString("en-US")} personnel</small>}</dd>
      <dt>Conflict</dt><dd>{war?.title || (war ? [war.sideA?.[0],war.sideB?.[0]].filter(Boolean).join(" / ") : "Designated war")}</dd>
    </>}
    {terms.posting > 0 && <><dt>Stationing</dt><dd>Up to {terms.posting} formations in {host}</dd></>}
    {!!(terms.volunteers || terms.posting) && <><dt>Command</dt><dd>{sender} retains command.
      {terms.volunteers > 0 && <small>Sending volunteers does not enter the war.</small>}</dd></>}
    {terms.guarantee && <><dt>Trigger</dt><dd>{sender} automatically joins if {host} is attacked.</dd></>}
    {terms.transit && <><dt>Transit</dt><dd>Permitted for deployments</dd></>}
    {terms.air && <><dt>Air bases</dt><dd>{terms.strikes ? "Strike missions permitted" : "Defence only"}</dd></>}
    {terms.naval && <><dt>Naval bases</dt><dd>Access permitted</dd></>}
    {terms.passage && <><dt>Shipping</dt><dd>{sender} protects shipping for {host}.</dd></>}
    {terms.liftBlockade && <><dt>Blockade</dt><dd>{sender} suspends its blockade of {host}.</dd></>}
  </dl>;
}

export function AgreementDocument({record,viewer,world,date,Flag,state,category,peace,active=false,children,actions}) {
  const grant = record.effects?.defence;
  const parties = record.parties?.length ? record.parties : [record.from,record.to];
  const effects = AGREEMENT_EFFECT_LISTS.flatMap(k=>record.effects?.[k] ?? []);
  const areas = effects.filter(e=>e.type==="area").map(e=>e.region);
  const payment = effects.some(e=>e.type==="payment");
  const heading = peace ? (record.terms?.ceasefire ? "Ceasefire" : "Terms of peace") :
    grant?.volunteers > 0 ? "Volunteer deployment" : grant?.guarantee ? "Defence guarantee" :
    grant?.posting ? "Troop stationing" : record.title || category;
  const roles = grant?.guarantee ? ["Guarantor","Protected party"] :
    grant?.volunteers || grant?.posting ? ["Sender","Host"] :
    grant ? ["Sender","Beneficiary"] : peace ? ["Proposer","Recipient"] : [];
  const stamp = record.startedDate || record.date;
  return <article className="ef-agreement">
    <header><span>{peace ? "Peace negotiations" : grant ? "Military agreement" :
      areas.length ? "Territorial agreement" : payment ? "Economic agreement" : category}</span>
      {stamp && <time dateTime={stamp}>{stamp}</time>}</header>
    <h3>{heading}</h3>
    <div className="ef-agreement-parties">
      {parties.map((country,i)=><React.Fragment key={country}>
        {i>0 && <span aria-hidden="true">{roles.length ? "→" : "·"}</span>}
        <div>{Flag && <Flag country={country}/>}<div><strong data-no-translate>{country}</strong>
          <small>{roles[i] || "Party"}{country===viewer && " · You"}</small></div></div>
      </React.Fragment>)}
    </div>
    {children}
    {areas.length>0 && <TerritoryPreview regions={areas}/>}
    {payment && <small>Payments affect public debt and are subject to economic limits.</small>}
    {!peace && (record.terms || record.proposal || (record.title && heading!==record.title)) &&
      <details open={record.status==="open" && !grant}>
        <summary>Full wording</summary>
        {record.title && heading!==record.title && <strong data-no-translate>{record.title}</strong>}
        {record.proposal && record.proposal !== record.terms && <p data-no-translate>{record.proposal}</p>}
        {record.terms && <p data-no-translate>{record.terms}</p>}
      </details>}
    {active && record.status==="active" && world && ["volunteers","posting"].map(kind=>grant?.[kind]>0 &&
      <Progress key={kind} kind={kind} world={world} date={date} record={record} viewer={viewer}/>)}
    <footer><span data-active={active && record.status==="active"}>{state}</span>{actions}</footer>
  </article>;
}
