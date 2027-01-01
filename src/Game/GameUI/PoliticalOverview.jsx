/*! Open Historia — Country political overview / party landscape */
// The Political World of a country (runtime/politicalActors.js), as the Stats
// pane's Politics view shows it. Its parties and government carry what the
// Politics tab once kept apart: native names, the ten ideologies, roles, seats,
// the legislature and the next election ("add the new politics thing into the
// political world and just make it an enhancement of that", the owner,
// 2026-11-03). A country whose parties lack them can have them filled in on
// the player's asking (onCompile: Game/AI/gameplay.js assessPoliticalLandscape).
import React, { useEffect, useMemo, useState, useRef, useId, useSyncExternalStore } from "react";
import { readEventsState, readGameData, viewAsSeen } from "../../runtime/gameState.js";
import { UNSEEN_EVENTS_CHANGED, unseenEvents } from "../../runtime/unseenEvents.js";
import { dashboardProfile, executiveOfficeNames, rankedParties, revealedDashboard } from "./politicalWorldDashboard.js";
import AtlasIcon from "./AtlasIcon.jsx";
import PoliticalWorldDashboard from "./PoliticalWorldDashboard.jsx";
import { createPortal } from "react-dom";
import { useBackToClose } from "../../runtime/backToClose.js";
import { countryParliament, countrySupportSegments } from "./countryParliament.js";
import { buildExecutiveOfficePresentation, buildGovernmentPartyPresentation, buildPoliticalLandscapeViews } from "../../runtime/politicalPresentation.js";
import { formatGameDateReadable } from "../../runtime/gameDates.js";
import { cabinetSummary, chamberArc } from "./politicalDossier.js";
import { Emblem } from "./PoliticalArtwork.jsx";
import { PARTY_ROLE_LABELS, findIdeology } from "../../runtime/politics.js";
import { partiesCompiled } from "../../runtime/politicalLandscapeFold.js";
import { uiString } from "../../runtime/translator.js";

const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const list = (value) => (Array.isArray(value) ? value.map(clean).filter(Boolean) : (clean(value) ? [clean(value)] : []));

const sectionLabel = {
  color: "var(--oh-ui-accent, #aac8dc)",
  fontSize: "0.65rem",
  fontWeight: 850,
  letterSpacing: "0.1em",
  textTransform: "uppercase",
};

const card = {
  background: "rgba(255,255,255,0.042)",
  border: "1px solid rgba(255,255,255,0.08)",
  borderRadius: "12px",
};

const officeholderName = (value) => {
  if (typeof value === "string") return clean(value);
  if (!value || typeof value !== "object" || Array.isArray(value)) return "";
  return clean(value.name || value.id);
};

const stableHue = (value) => {
  let hash = 2166136261;
  for (const char of clean(value)) {
    hash ^= char.charCodeAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return Math.abs(hash >>> 0) % 360;
};

const partyColor = (party) => {
  const authored = clean(party?.color);
  if (/^#[0-9a-f]{3,8}$/i.test(authored) || /^rgb(a)?\(/i.test(authored) || /^hsl(a)?\(/i.test(authored)) return authored;
  if (party?.isOther) return "rgba(148,163,184,0.72)";
  return `hsl(${stableHue(party?.id || party?.name)} 68% 58%)`;
};

const formatSupport = (value) => {
  if (value === null || value === undefined || value === "") return "—";
  const number = Number(value);
  if (!Number.isFinite(number)) return "—";
  return Number.isInteger(number) ? `${number}%` : `${number.toFixed(1)}%`;
};

const parliamentLabels = { government:"Governing coalition", opposition:"Opposition", unaligned:"Other parties", independent:"Independent seats", vacant:"Vacant seats", unspecified:"Unspecified representation" };
const groupColor = group => group.party ? partyColor(group.party) : group.key === "vacant" ? "var(--oh-ui-bg,#151923)" : group.key === "independent" ? "var(--oh-ui-muted,#a0a9b5)" : "var(--oh-grey-border-strong,#555a68)";
const groupName = group => group.party?.name || parliamentLabels[group.key];
const majorityLabel = value => value === "majority" ? "Seat majority" : value === "below" ? "Below seat majority" : "Parliamentary majority undetermined";

// Alignment is presentation, not party identity. Keep both summary and role labels consistent.
const GOVERNMENT_TONE = "var(--oh-ui-accent,#8acde6)";
const OPPOSITION_TONE = "var(--oh-ui-muted,#a0a9b5)";
const balanceColor = group => group.key === "government" ? GOVERNMENT_TONE : group.key === "opposition" ? OPPOSITION_TONE : groupColor(group);
const LegislativeStrip = ({ chamber, detailed=false }) => (
  <div className="oh-country-seat-track" aria-label="Legislative seats">
    {(detailed||!chamber.electoral?chamber.groups:chamber.balance).map(group => <span key={group.key} data-kind={group.alignment} title={groupName(group)+": "+group.seats} style={{flex:group.seats,backgroundColor:detailed||!chamber.electoral?groupColor(group):balanceColor(group)}}/>)}
    {chamber.majority !== null && <i title={uiString("Majority: {{count}} seats",{count:chamber.majority})} style={{left:(chamber.majority/chamber.capacity*100)+"%"}}/>}
  </div>
);

const ParliamentDetail = ({ chamber, legislature, onClose }) => {
  const ref = useRef(null);
  const titleId = useId();
  const [selected, setSelected] = useState("");
  const [hovered, setHovered] = useState("");
  const close = () => { if(ref.current?.open)ref.current.close();onClose(); };
  useBackToClose(true,close);
  useEffect(()=>{const dialog=ref.current;dialog.showModal();return()=>{if(dialog.open)dialog.close();};},[]);
  const active = hovered || selected;
  const activeGroup = chamber.groups.find(group=>group.key===active);
  const selectedGroup = chamber.groups.find(group=>group.key===selected);
  const dotGroup = dot => dot.partyIndex!==null ? chamber.groups[dot.partyIndex] : chamber.groups.find(g=>g.key===(dot.seatKind||"unspecified"));
  const toggle = key => setSelected(value=>value===key?"":key);
  const radius = Math.min(4.5, 50/Math.sqrt(chamber.capacity));
  return createPortal(<dialog ref={ref} className="oh-country-parliament-dialog" aria-labelledby={titleId} onCancel={e=>{e.preventDefault();e.stopPropagation();close();}} onKeyDown={e=>e.stopPropagation()} onClick={e=>e.stopPropagation()} onPointerDown={e=>e.stopPropagation()}>
    <header className="oh-country-parliament-heading"><div><div className="oh-country-politics-kicker">Legislature</div><h2 id={titleId}>{legislature || uiString("Parliament")}</h2><p>{uiString("{{count}} seats",{count:chamber.capacity})}</p></div><button autoFocus type="button" className="oh-country-politics-button" onClick={close} aria-label={uiString("Close")}>Close</button></header>
    <div className="oh-country-parliament-scroll">
      <div className="oh-country-parliament-summary">
        {chamber.electoral && <><div><small>Governing coalition</small><strong data-no-translate>{chamber.coalitionSeats==null?"\u2014":(chamber.coalitionPartial?"\u2265 ":"")+chamber.coalitionSeats}</strong></div><div><small>Opposition</small><strong data-no-translate>{chamber.oppositionPartial?(chamber.opposition>0?"\u2265 "+chamber.opposition:"\u2014"):chamber.opposition}</strong></div><div><small>Majority threshold</small><strong data-no-translate>{chamber.majority}</strong></div></>}
        {!chamber.electoral && <div><small>Legislative seats</small><strong data-no-translate>{chamber.capacity}</strong></div>}
      </div>
      {chamber.dots ? <svg className="oh-country-hemicycle" role="img" aria-label={uiString("Parliamentary seating diagram")} viewBox="0 0 320 166">
        {chamber.dots.map((dot,index)=>{const group=dotGroup(dot);return <circle key={index} cx={dot.x} cy={dot.y} r={radius} fill={groupColor(group)} stroke={group.key==="vacant"||group.key==="unspecified"?"var(--oh-ui-muted,#a0a9b5)":"none"} strokeWidth=".55" opacity={active&&active!==group.key?0.25:1} onClick={()=>toggle(group.key)} onMouseEnter={()=>setHovered(group.key)} onMouseLeave={()=>setHovered("")}><title>{groupName(group)}</title></circle>;})}
        <text x="160" y="146" textAnchor="middle" fill="var(--oh-ui-text,#fff)" fontSize="18" fontWeight="800" data-no-translate>{activeGroup?.seats??chamber.capacity}</text>
        <text x="160" y="159" textAnchor="middle" fill="var(--oh-ui-muted,#aaa)" fontSize="8">{uiString("Seats")}</text>
      </svg> : <LegislativeStrip chamber={chamber} detailed/>}
      {chamber.electoral && <div className="oh-country-majority-note" data-majority={chamber.majorityStatus}>{majorityLabel(chamber.majorityStatus)}</div>}
      <div className="oh-country-parliament-table">
        <div className="oh-country-parliament-row oh-country-parliament-table-head"><span>Political group</span><span>Seats</span></div>
        {chamber.groups.map(group=><button type="button" key={group.key} aria-pressed={selected===group.key} onClick={()=>toggle(group.key)} onMouseEnter={()=>setHovered(group.key)} onMouseLeave={()=>setHovered("")} className="oh-country-parliament-row"><span><i style={{backgroundColor:groupColor(group)}} data-kind={group.alignment}/><span><strong>{groupName(group)}</strong>{group.party && chamber.electoral && <small style={{color:group.alignment==="government"?GOVERNMENT_TONE:group.alignment==="opposition"?OPPOSITION_TONE:undefined}}>{parliamentLabels[group.alignment]}</small>}</span></span><strong data-no-translate>{group.seats}</strong></button>)}
      </div>
      {selectedGroup?.party && <div className="oh-country-parliament-party-detail"><h3 data-no-translate>{selectedGroup.party.name}</h3><PartyMore party={selectedGroup.party}/></div>}
    </div>
  </dialog>,document.body);
};

// Use the very same reconciled seats in the small chamber and the full dialog.
function ChamberGraphic({ chamber, open }) {
  const [picked, setPicked] = useState("");
  const [hovered, setHovered] = useState("");
  const active = chamber.groups.find(group => group.key === (hovered || picked));
  const dots=useMemo(()=>chamberArc(chamber),[chamber]);
  const radius=Math.min(5.3,88/Math.sqrt(chamber.capacity));
  const unknown=chamber.groups.length===1 && chamber.groups[0].key==="unspecified";
  const lists=[
    [uiString("Governing coalition"), chamber.groups.filter(g=>g.alignment==="government")],
    [chamber.coalitionSeats==null?uiString("Seats"):uiString("Other seats"),chamber.groups.filter(g=>g.alignment!=="government")],
  ];
  return <div className="ef-pw-chamber">
    <div className="ef-pw-arc">
      {dots.length ? <button type="button" onClick={open} aria-label={uiString("Explore every seat")}>
        <svg viewBox="0 0 420 224" aria-hidden="true">
          {dots.map(({x,y,group},index)=>{
            const outline=group.key==="vacant"||group.key==="unspecified";
            return <circle key={index} cx={x} cy={y} r={outline?radius*.88:radius}
              fill={outline?"none":groupColor(group)} stroke={outline?"#6a8aa0":"none"} strokeWidth="1.25"
              opacity={active && active!==group ? .19 : 1}><title>{groupName(group)}</title></circle>;
          })}
          <text x="210" y="177" textAnchor="middle" fill="var(--pw-ink)" fontSize="40" fontWeight="600"
            fontFamily="Crimson Text,serif" data-no-translate>{active?.seats??chamber.capacity}</text>
          <text x="210" y="203" textAnchor="middle" fill="var(--pw-dim)" letterSpacing="2" fontSize="11">Seats</text>
        </svg>
      </button> : <LegislativeStrip chamber={chamber} detailed/>}
    </div>
    {unknown ? <div className="ef-pw-unassigned">
      <p>Party seat counts are unavailable.</p>
      {chamber.majority && <><h3>Forming a government</h3>
        <p>{uiString("A coalition needs {{count}} seats to hold a majority.",{count:chamber.majority})}</p></>}
    </div> : <div className="ef-pw-key">{lists.map(([heading,groups],index)=>groups.length>0&&<section key={heading}>
      <div className="ef-pw-flex"><strong>{heading}</strong><b>{uiString("{{count}} seats",{count:groups.reduce((n,g)=>n+g.seats,0)})}</b></div>
      {groups.map(group=><button type="button" key={group.key} aria-pressed={picked===group.key}
        onMouseEnter={()=>setHovered(group.key)} onMouseLeave={()=>setHovered("")}
        onFocus={()=>setHovered(group.key)} onBlur={()=>setHovered("")}
        onClick={()=>setPicked(current=>current===group.key ? "" : group.key)}>
        <i style={{backgroundColor:groupColor(group)}}/><span>{groupName(group)}</span><strong>{group.seats}</strong>
      </button>)}
      {index===0 && chamber.coalitionPartial && <small>{uiString("Only recorded affiliations are shown.")}</small>}
    </section>)}</div>}
  </div>;
}

const LegislatureOverview = ({ profile }) => {
  const chamber = useMemo(()=>countryParliament(profile),[profile]);
  const [open,setOpen]=useState(false);
  const legislature=clean(profile?.government?.legislature);
  if(!legislature && !chamber.capacity)return null;
  return <section className="oh-country-legislature">
    <div className="ef-pw-roster-title">
      <h2>{legislature || uiString("Parliament")}</h2>
      {chamber.valid && chamber.majority && <small>{uiString("{{count}} for a majority",{count:chamber.majority})}</small>}
    </div>
    <div className="oh-country-legislature-body">
      {chamber.valid ? <>
        <ChamberGraphic chamber={chamber} open={()=>setOpen(true)}/>
        <button type="button" className="oh-country-politics-button" onClick={()=>setOpen(true)}>View parliament <span aria-hidden="true">{"›"}</span></button>
        {open&&<ParliamentDetail chamber={chamber} legislature={legislature} onClose={()=>setOpen(false)}/>}
      </>:<p>Parliamentary composition unavailable.</p>}
    </div>
  </section>;
};

const PopularSupportBar = ({ entries, selectedId, hoveredId, onSelect, onHover }) => {
  const segments = countrySupportSegments(entries);
  if(!segments)return <div className="oh-country-support-unavailable">Support estimates are inconsistent.</div>;
  const active = segments.find(p=>p.id===(hoveredId||selectedId));
  return <div className="oh-country-support-chart">
    <div className="oh-country-support-heading"><span>Popular support</span>{active&&<strong data-no-translate>{active.shortName||active.name} {"\u00b7"} {formatSupport(active.support)}</strong>}</div>
    <div className="oh-country-support-track" role="group" aria-label="Political party support">
      {segments.map(party=><button type="button" key={party.id} aria-label={party.name+", "+formatSupport(party.support)} aria-pressed={selectedId===party.id} title={party.name+": "+formatSupport(party.support)} onMouseEnter={()=>onHover(party.id)} onMouseLeave={()=>onHover("")} onClick={()=>onSelect(party.id)} style={{flex:"0 0 "+party.chartPercent+"%",backgroundColor:partyColor(party)}}/>)}
    </div>
  </div>;
};

const Badge = ({ children, tone = "rgba(255,255,255,0.06)", border = "var(--oh-grey-border)", color = "var(--oh-grey-text)" }) => (
  <span style={{ background: tone, border: `1px solid ${border}`, borderRadius: "999px", color, fontSize: "0.58rem", fontWeight: 750, padding: "0.12rem 0.38rem" }}>
    {children}
  </span>
);

const DetailList = ({ title, values }) => {
  const items = list(values);
  if (!items.length) return null;
  return (
    <div style={{ marginTop: "0.65rem" }}>
      <div style={{ ...sectionLabel, fontSize: "0.56rem" }}>{title}</div>
      <div style={{ display: "flex", flexDirection: "column", gap: "0.28rem", marginTop: "0.32rem" }}>
        {items.map((item) => (
          <div key={item} style={{ color: "rgba(255,255,255,0.68)", fontSize: "0.68rem", lineHeight: 1.4 }}>• {item}</div>
        ))}
      </div>
    </div>
  );
};

// Government and opposition share their balance-strip tones; other statuses retain their meaning.
const ROLE_TONES = {
  governing: GOVERNMENT_TONE,
  coalition: GOVERNMENT_TONE,
  opposition: OPPOSITION_TONE,
  extraParliamentary: "#94a3b8",
  underground: "#9aa1ab",
  exile: "#9aa1ab",
  banned: "#f87171",
};
// Its role: governing references take precedence; absent affiliation is not opposition.
const roleOf = (party) => (party?.ruling ? "governing" : party?.coalition ? "coalition" : PARTY_ROLE_LABELS[party?.role] ? party.role : "");

// What a party row opens onto: what the row does not already say (its description, the words of its outlook, its
// priorities and foreign policy), from the Political World.
const PartyMore = ({ party }) => {
  if (party.isOther) {
    return (
      <div style={{ padding: "0 0.65rem 0.6rem" }}>
        {party.members?.length > 0 && (
          <div style={{ display: "flex", flexDirection: "column", gap: "0.38rem" }}>
            {party.members.map((member) => (
              <div key={member.id} style={{ alignItems: "center", display: "flex", gap: "0.45rem", justifyContent: "space-between" }}>
                <span style={{ color: "rgba(255,255,255,0.7)", fontSize: "0.68rem" }}>{member.name}</span>
                <span style={{ color: "rgba(255,255,255,0.48)", fontSize: "0.65rem", fontWeight: 800 }}>{formatSupport(member.support)}</span>
              </div>
            ))}
          </div>
        )}
        {party.unlistedSupport > 0.05 && (
          <div style={{ color: "rgba(255,255,255,0.4)", fontSize: "0.62rem", lineHeight: 1.42, marginTop: "0.58rem" }}>
            {formatSupport(party.unlistedSupport)} is not individually represented in the current public political profile.
          </div>
        )}
      </div>
    );
  }
  const family = findIdeology(party.ideologyFamily);
  // (The ten ideologies' own name and the subideology stand for the free text where it only repeats them.)
  const ideologyText = list(party.ideology).join(", ") || clean(party.subideology) || family?.name || "";
  const politicalPosition = clean(party.politicalPosition) || (family && ideologyText.toLowerCase() !== family.name.toLowerCase() ? family.name : "");
  const leader = officeholderName(party.leader);
  const hasDetail = ideologyText || politicalPosition || leader || party.founded || party.publicDescription || party.goals?.length || party.publicPriorities?.length || party.publicForeignPolicy?.length;
  return (
    <div className="ef-pw-party-detail">
      {(ideologyText||politicalPosition||leader||party.founded)&&<div className="oh-country-party-extra">
        {(ideologyText||politicalPosition)&&<div data-no-translate>{[ideologyText,politicalPosition].filter(Boolean).join(" \u00b7 ")}</div>}
        {leader&&<div>Leader: <span data-no-translate>{leader}</span></div>}
        {clean(party.founded)&&<div>Founded {party.founded}</div>}
      </div>}
      {party.publicDescription && <div style={{ color: "rgba(255,255,255,0.62)", fontSize: "0.67rem", lineHeight: 1.46 }}>{party.publicDescription}</div>}
      <DetailList title="Public priorities" values={party.publicPriorities?.length ? party.publicPriorities : party.goals} />
      <DetailList title="Foreign-policy outlook" values={party.publicForeignPolicy} />
      {!hasDetail && (
        <div style={{ color: "rgba(255,255,255,0.38)", fontSize: "0.64rem", lineHeight: 1.42 }}>
          No additional public party information is currently available.
        </div>
      )}
    </div>
  );
};

// Compact political roster; expanded details retain ideology, leadership, founding and public outlook.
const PartyRow = ({ party, open, onToggle, onHover = () => {} }) => {
  const leader=officeholderName(party.leader).split(";")[0];
  const role=roleOf(party);
  const seats = Number.isFinite(party.seats) ? party.seats : null;
  const detail = useId();
  return <div className="oh-country-party-row" data-expanded={open} style={{"--party-tone":partyColor(party)}}>
    <button type="button" aria-expanded={open} aria-controls={open ? detail : undefined} onClick={onToggle}
      onMouseEnter={()=>onHover(party.id)} onMouseLeave={()=>onHover("")}>
      <span className="ef-pw-party-desc">
        <strong data-no-translate={party.isOther ? undefined : true}>
          {party.isOther ? uiString("Other political support") : party.name}
        </strong>
        <span className="oh-country-party-subline">
          <span data-no-translate>{leader || party.shortName || party.nameNative}</span>
        </span>
      </span>
      <span className="oh-country-party-values">
        <span className="ef-pw-support" data-no-translate>{Number.isFinite(party.support)&&<i><b style={{width:party.support+"%"}}/></i>}{formatSupport(party.support)}</span>
        <span data-no-translate>{party.isOther?"":seats??"—"}</span>
      </span>
    </button>
    {open && <div id={detail} className="ef-pw-platform">
      {role&&<strong style={{color:ROLE_TONES[role]}}>{PARTY_ROLE_LABELS[role]}</strong>}
      {!role&&party.ideology&&<strong>{list(party.ideology).join(", ")}</strong>}
      {(party.publicPriorities?.[0]||party.publicDescription)&&<p>{party.publicPriorities?.[0]||party.publicDescription}</p>}
      <details><summary>Party profile</summary>
        {[party.nameNative,party.shortName,party.shortNameNative].some(Boolean)&&<p data-no-translate>{[...new Set([party.nameNative,party.shortName,party.shortNameNative].filter(Boolean))].join(" · ")}</p>}
        <PartyMore party={party}/>
      </details>
    </div>}
  </div>;
};

const PowerBlocDetail = ({ bloc, onClose }) => {
  if (!bloc) return null;
  const ideology = list(bloc.ideology);
  const hasDetail = bloc.leader || bloc.kind || bloc.status || ideology.length || bloc.publicDescription || bloc.goals?.length || bloc.publicPriorities?.length || bloc.publicForeignPolicy?.length;
  return (
    <div style={{ ...card, marginTop: "0.7rem", padding: "0.76rem 0.8rem" }}>
      <div style={{ alignItems: "flex-start", display: "flex", gap: "0.55rem", justifyContent: "space-between" }}>
        <div style={{ minWidth: 0 }}>
          <div style={{ alignItems: "center", display: "flex", flexWrap: "wrap", gap: "0.3rem" }}>
            <span style={{ color: "rgba(255,255,255,0.95)", fontSize: "0.8rem", fontWeight: 850 }}>{bloc.name}</span>
            {bloc.kind && <Badge>{bloc.kind}</Badge>}
            {bloc.status && <Badge tone="rgba(245,158,11,0.12)" border="rgba(245,158,11,0.25)" color="#fde68a">{bloc.status}</Badge>}
          </div>
          <div style={{ color: "rgba(255,255,255,0.5)", fontSize: "0.66rem", fontWeight: 800, marginTop: "0.15rem" }}>
            {bloc.displayValue || "Influence not quantified"}{bloc.displayValue ? " influence" : ""}
            {bloc.influenceApproximate && <span style={{ color: "rgba(253,230,138,0.62)", fontSize: "0.56rem", marginLeft: "0.35rem", textTransform: "uppercase" }}>Approximate</span>}
          </div>
        </div>
        <button type="button" onClick={onClose} aria-label="Close power bloc details" style={{ background: "none", border: 0, color: "rgba(255,255,255,0.42)", cursor: "pointer", fontSize: "0.9rem", padding: 0 }}>×</button>
      </div>

      {bloc.publicDescription && <div style={{ color: "rgba(255,255,255,0.62)", fontSize: "0.67rem", lineHeight: 1.46, marginTop: "0.55rem" }}>{bloc.publicDescription}</div>}
      {bloc.leader && (
        <div style={{ display: "grid", gap: "0.2rem", gridTemplateColumns: "5.6rem minmax(0,1fr)", marginTop: "0.58rem" }}>
          <span style={{ color: "rgba(255,255,255,0.38)", fontSize: "0.62rem", fontWeight: 750 }}>Leading figure</span>
          <span style={{ color: "rgba(255,255,255,0.76)", fontSize: "0.66rem", fontWeight: 700 }}>{bloc.leader}</span>
        </div>
      )}
      {ideology.length > 0 && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: "0.28rem", marginTop: "0.58rem" }}>
          {ideology.map((item) => <Badge key={item}>{item}</Badge>)}
        </div>
      )}
      <DetailList title="Public priorities" values={bloc.publicPriorities?.length ? bloc.publicPriorities : bloc.goals} />
      <DetailList title="Foreign-policy outlook" values={bloc.publicForeignPolicy} />
      {!hasDetail && (
        <div style={{ color: "rgba(255,255,255,0.38)", fontSize: "0.64rem", lineHeight: 1.42, marginTop: "0.58rem" }}>
          No additional public information about this power bloc is currently available.
        </div>
      )}
    </div>
  );
};

const PowerBlocLedger = ({ entries, selectedId, onSelect, onHover }) => (
  <div className="oh-country-bloc-ledger" role="list" aria-label="Recorded political influence">
    {entries.map((bloc) => {
      const quantified = Number.isFinite(bloc.influence);
      return (
        <div key={bloc.id} className="oh-country-bloc-entry" role="listitem" data-expanded={selectedId === bloc.id ? "true" : undefined}>
          <button
            type="button"
            className="oh-country-bloc-button"
            aria-expanded={selectedId === bloc.id}
            onClick={() => onSelect(bloc.id)}
            onMouseEnter={() => onHover(bloc.id)}
            onMouseLeave={() => onHover("")}
          >
            <div className="oh-country-bloc-heading">
              <span data-no-translate className="oh-country-bloc-name">{bloc.name}</span>
              <span data-no-translate className="oh-country-bloc-value">{bloc.displayValue || "Not quantified"}</span>
            </div>
            {quantified ? (
              <div className="oh-country-bloc-track" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={bloc.influence} aria-label={`${bloc.name}: ${bloc.displayValue} influence`}>
                <div className="oh-country-bloc-fill" style={{ backgroundColor: partyColor(bloc), width: `${bloc.influence}%` }} />
              </div>
            ) : (
              <div className="oh-country-bloc-qualitative">
                {bloc.influenceLabel ? "Qualitative influence assessment" : "No numeric influence recorded"}
              </div>
            )}
            {(bloc.kind || bloc.leader || bloc.status) && (
              <div className="oh-country-bloc-meta">
                {bloc.kind && <span data-no-translate>{bloc.kind.replaceAll("_", " ")}</span>}
                {bloc.leader && <span data-no-translate>{bloc.leader}</span>}
                {bloc.status && <span data-no-translate>{bloc.status}</span>}
              </div>
            )}
            {bloc.influenceApproximate && <div className="oh-country-bloc-approximate">Approximate</div>}
          </button>
          {selectedId === bloc.id && <PowerBlocDetail bloc={bloc} onClose={() => onSelect(bloc.id)} />}
        </div>
      );
    })}
  </div>
);

// Decorative engraving for the country page. No country or regime is inferred from it.
function Office({icon,label,children,absent=false}){
  return <div className="ef-pw-office" data-absent={absent}>
    <span className="ef-pw-medal"><Emblem name={icon}/></span>
    <div><small>{label}</small><strong data-no-translate={!absent||undefined}>{children}</strong></div>
  </div>;
}

const GovernmentOverview = ({ profile, fallbackGovernment, fallbackLeader, view, chamber }) => {
  const government = profile?.government || {};
  const form = clean(government.form || profile?.politicalSystem?.label || fallbackGovernment).split(";")[0];
  const {headOfState,headOfGovernment,leader} = executiveOfficeNames(
    buildExecutiveOfficePresentation(profile,fallbackLeader),view.offices);
  const parties = buildGovernmentPartyPresentation(profile);
  const [title,summary]=cabinetSummary(chamber,profile,view);
  const caption=(office,alternative)=>clean(office?.title).split(";")[0]||alternative;
  const speaker=profile?.leader?.title && officeholderName(profile.leader);
  const superseded = view.offices.some(office=>office.slot && office.slot===profile?.leader?.office);
  const separate=!!speaker && !superseded && ![headOfGovernment,headOfState,leader].includes(speaker);
  const vacant=!headOfState && view.stateVacant;
  const unconfirmed=!headOfState && !vacant && (profile?.politicalSystem?.type==="semi_presidential_republic" ||
    view.offices.some(office=>office.slot==="headOfState"));
  const premier=!headOfGovernment && view.offices.find(office=>office.slot==="headOfGovernment");
  return <section className="ef-pw-government">
    <header className="ef-pw-lead">
      <small>{form || uiString("Government")}</small>
      <h2>{title}</h2>
      {summary && <p>{summary}</p>}
    </header>
    {headOfState&&<Office icon="star" label={caption(government.headOfState,uiString("Head of state"))}>{headOfState}</Office>}
    {(vacant||unconfirmed)&&<Office icon="star" label={uiString("Head of state")} absent>
      {vacant?uiString("Vacant"):uiString("No confirmed officeholder")}
    </Office>}
    {headOfGovernment&&<Office icon="brief" label={caption(government.headOfGovernment,uiString("Head of government"))}>{headOfGovernment}</Office>}
    {premier&&<Office icon="brief" label={uiString("Head of government")} absent>
      {premier.status==="vacant"?uiString("Vacant"):uiString("No confirmed officeholder")}
    </Office>}
    {leader&&<Office icon="person" label={caption(profile?.leader,uiString("Leader"))}>{leader}</Office>}
    {separate&&<Office icon="parliament" label={caption(profile.leader,uiString("Leader"))}>{speaker}</Office>}
    {!headOfState&&!headOfGovernment&&!leader&&!vacant&&!unconfirmed&&!premier&&<p>No officeholders have been recorded.</p>}
    {parties.names.length>0&&<Office icon="parties" label={parties.names.length>1?uiString("Governing coalition"):uiString("Governing party")}>
      {parties.names.join(" · ")}
    </Office>}
  </section>;
};

// Fill in a country's parties (their seats, roles and ideologies, the legislature and the next election), or read
// them afresh: one AI request, on the player's asking (onCompile).
// `once`: a shared game, where parties filled in stand for everyone, as a stat sheet does: there is nothing to read
// again.
const PartiesCompile = ({ profile, onCompile, compiling = false, error = "", once = false }) => {
  if (typeof onCompile !== "function") return null;
  const detailed = partiesCompiled(profile);
  if (detailed && once) return null;
  return (
    <div className="oh-country-politics-secondary" style={{ ...card, marginTop: "0.65rem", padding: "0.6rem 0.78rem" }}>
      {compiling && <div style={{ color: "rgba(255,255,255,0.5)", fontSize: "0.68rem" }}>Compiling the government and parties…</div>}
      {!compiling && !detailed && (
        <div style={{ color: "rgba(255,255,255,0.5)", fontSize: "0.68rem", lineHeight: 1.4 }}>
          Use one AI request to fill in party seats, roles and ideologies.
        </div>
      )}
      {!compiling && (
        <button
          type="button"
          className="oh-tap-row"
          onClick={onCompile}
          style={{ background: "none", border: "none", color: "#93c5fd", cursor: "pointer", fontSize: "0.72rem", fontWeight: 700, marginTop: detailed ? 0 : "0.4rem", padding: 0 }}
        >{detailed ? "Refresh government and parties with AI" : "Generate parties with AI"}</button>
      )}
      {error && !compiling && <div role="alert" style={{ color: "#fca5a5", fontSize: "0.68rem", marginTop: "0.35rem" }}>{error}</div>}
    </div>
  );
};

// A long list shows its first rows and a toggle for the rest, so a badge
// counting fourteen never sits over ten rows with no way to the others.
const moreToggleStyle = {
  alignSelf: "flex-start",
  background: "transparent",
  border: 0,
  color: "rgba(255,255,255,0.55)",
  cursor: "pointer",
  fontSize: "0.6rem",
  fontWeight: 760,
  marginTop: "0.1rem",
  padding: "0.15rem 0",
};

const INSTITUTIONS_SHOWN = 3;
const FINDINGS_SHOWN = 4;

const InstitutionPortfolio = ({ rows = [] }) => {
  const [showAll, setShowAll] = useState(false);
  const items = Array.isArray(rows) ? rows : [];
  if (!items.length) return null;
  const lifecycleLabel = (entry) => {
    const current = entry?.member;
    if (current) return `${current.status || "member"}${current.role && current.role !== "member" ? ` / ${current.role}` : ""}`;
    const last = [...(entry?.history || [])].reverse().find(Boolean);
    if (!last) return "historical";
    if (["left", "withdrawn", "expelled"].includes(last.action)) return `former member · ${last.action}`;
    return last.action || "historical";
  };
  return (
    <details className="ef-pw-law">
      <summary><Emblem name="government"/>{uiString("Institutions")} · {items.length}<Emblem name="down"/></summary>
      <section className="oh-country-institution-ledger">
      <h3>Memberships and institutional history</h3>
      <div className="oh-country-institution-list">
        {(showAll ? items : items.slice(0, INSTITUTIONS_SHOWN)).map((entry) => {
          const institution = entry?.institution || {};
          const pending = (entry?.cases || []).filter((item) => ["pending", "negotiating", "pending-approval"].includes(String(item?.status || "").toLowerCase()));
          const recent = [...(entry?.history || [])].reverse()[0];
          return (
            <div key={institution.id || institution.name} className="oh-country-institution-row" data-active={entry?.member ? "true" : "false"}>
              <span className="oh-country-institution-dot" aria-hidden="true" />
              <div className="oh-country-institution-main">
                <div className="oh-country-institution-name">{institution.name || institution.id}</div>
                <div className="oh-country-institution-meta">
                  {[entry?.member?.sinceDate ? `since ${(formatGameDateReadable(entry.member.sinceDate) || entry.member.sinceDate)}` : "", pending.length ? `${pending.length} pending lifecycle matter${pending.length === 1 ? "" : "s"}` : "", recent?.date && !entry?.member ? `last change ${(formatGameDateReadable(recent.date) || recent.date)}` : ""].filter(Boolean).join(" · ") || (institution.kind || "institution")}
                </div>
                {pending.slice(0, 2).map((item) => (
                  <div key={item.id} className="oh-country-institution-pending">• {item.kind} · {item.status}{item.requestedStatus ? ` · ${item.requestedStatus}` : ""}</div>
                ))}
              </div>
              <span className="oh-country-institution-status">{lifecycleLabel(entry)}</span>
            </div>
          );
        })}
      </div>
      {items.length > INSTITUTIONS_SHOWN && (
        <button onClick={() => setShowAll((open) => !open)} className="oh-country-institution-more" type="button">
          {showAll ? "Show fewer" : `Show all (${items.length})`}
        </button>
      )}
      </section>
    </details>
  );
};

const IntelligenceAssessment = ({ intelligence }) => {
  const [showAllFindings, setShowAllFindings] = useState(false);
  if (!intelligence) return null;
  const allFindings = Array.isArray(intelligence.findings) ? intelligence.findings : [];
  const findings = showAllFindings ? allFindings : allFindings.slice(0, FINDINGS_SHOWN);
  return (
    <div className="oh-country-politics-secondary" style={{ ...card, background: "rgba(255,255,255,0.025)", borderColor: "var(--oh-grey-border)", marginTop: "0.85rem", padding: "0.72rem 0.78rem" }}>
      <div style={{ alignItems: "center", display: "flex", gap: "0.35rem", justifyContent: "space-between" }}>
        <div style={{ ...sectionLabel, color: "var(--oh-grey-text)" }}><Emblem name="shield"/> Intelligence assessment</div>
        {intelligence.confidence && <Badge>{intelligence.confidence} confidence</Badge>}
      </div>
      {intelligence.summary && <div style={{ color: "rgba(255,255,255,0.72)", fontSize: "0.69rem", lineHeight: 1.48, marginTop: "0.48rem" }}>{intelligence.summary}</div>}
      {findings.length > 0 && (
        <div style={{ display: "flex", flexDirection: "column", gap: "0.46rem", marginTop: "0.58rem" }}>
          {findings.map((finding, index) => (
            <div key={`${finding.topic || "finding"}-${index}`} style={{ borderLeft: "2px solid rgba(255,255,255,0.22)", paddingLeft: "0.55rem" }}>
              {finding.topic && <div style={{ color: "var(--oh-grey-muted)", fontSize: "0.58rem", fontWeight: 800 }}>{finding.topic}</div>}
              <div style={{ color: "rgba(255,255,255,0.6)", fontSize: "0.65rem", lineHeight: 1.43, marginTop: finding.topic ? "0.12rem" : 0 }}>{finding.text}</div>
            </div>
          ))}
          {allFindings.length > FINDINGS_SHOWN && (
            <button onClick={() => setShowAllFindings((open) => !open)} style={moreToggleStyle} type="button">
              {showAllFindings ? "Show fewer" : `Show all findings (${allFindings.length})`}
            </button>
          )}
        </div>
      )}
      {(intelligence.source || intelligence.gatheredAt || intelligence.stale) && (
        <div style={{ color: intelligence.stale ? "#fbbf24" : "rgba(255,255,255,0.34)", fontSize: "0.57rem", lineHeight: 1.38, marginTop: "0.58rem" }}>
          {[intelligence.source, intelligence.gatheredAt ? `Report ${intelligence.gatheredAt}` : "", intelligence.stale ? "Stale" : ""].filter(Boolean).join(" · ")}
        </div>
      )}
    </div>
  );
};

const subscribeToReveal = notify => {
  window.addEventListener(UNSEEN_EVENTS_CHANGED,notify);
  return ()=>window.removeEventListener(UNSEEN_EVENTS_CHANGED,notify);
};

export default function PoliticalOverview(props) {
  const {world,date,profile,identity,viewerPolity} = props;
  const key = profile?.polityKey || props.polityKey || profile?.name;
  const hidden = useSyncExternalStore(subscribeToReveal,
    ()=>JSON.stringify([...unseenEvents.unseenFor(world)]),()=> "[]");
  const [projection,setProjection] = useState(null);
  useEffect(()=>{
    if (hidden === "[]") return;
    let active = true;
    const publish = seen => {
      if (active) setProjection({world,date,hidden,seen});
    };
    Promise.all([readEventsState({strict:true}), readGameData({strict:true})]).then(([events,game])=>
      viewAsSeen({world,events,game},{unseen:new Set(JSON.parse(hidden))})
    ).then(seen=>publish({world:seen.world,game:seen.game,revealIncomplete:seen.revealIncomplete}))
      .catch(()=>publish(null));
    return ()=>{active=false;};
  },[world,date,hidden]);

  // A turn can contain several transfers on the same day. The currently
  // revealed event IDs, not just the date, determine which holders are known.
  // Never reuse a result for a different turn, even during an async refresh.
  const partial = hidden !== "[]";
  const visible = partial ? revealedDashboard(projection,world,date,hidden) : {world,date};
  const {world:visibleWorld,date:visibleDate} = visible;
  // Stats is keyed to the completed turn. The player's country can still
  // have a different name at the last card they have actually seen.
  const viewer = visible.viewerPolity || viewerPolity;
  const target = partial && identity?.isPlayer && viewer ? viewer : key;
  const current = useMemo(()=>visibleWorld ? dashboardProfile(visibleWorld,target,visibleDate,partial ? null : profile)
    : partial ? null : profile,[visibleWorld,target,visibleDate,partial,profile]);

  // Stats supplies its end-of-turn title before it has loaded the world
  // needed to determine which events, including renames, remain hidden.
  if (!world && identity) return <p role="status">{uiString("Loading...")}</p>;
  if (partial) {
    if (visible.loading) return <p role="status">{uiString("Loading...")}</p>;
    if (!visibleWorld || !visibleDate) return <p role="status">{uiString("Read the Events panel before planning your next turn.")}</p>;
    // Stats, intelligence and institution summaries can already describe
    // the end of the turn. Only show information available in the prefix.
    return <PoliticalContents key={target} world={visibleWorld} date={visibleDate} profile={current}
      polityKey={target} viewerPolity={viewer} identity={{name:target===key?identity?.name:target,
        code:target===key?identity?.code:target,isPlayer:identity?.isPlayer}}/>;
  }
  if (!current && world?.politicalActors?.byPolity?.[key]) return <p role="status">{uiString("Not available")}</p>;
  return <PoliticalContents key={key} {...props} profile={current}/>;
}

function PoliticalContents({ identity, world, polityKey: targetKey, viewerPolity, date, children, profile, fallbackGovernment = "", fallbackLeader = "", intelligence = null, institutions = [], onCompile = null, compiling = false, compileError = "", compileOnce = false }) {
  const views = useMemo(() => buildPoliticalLandscapeViews(profile), [profile]);
  const polityKey = clean(profile?.polityKey || targetKey || profile?.name);
  const [viewChoice, setViewChoice] = useState({ polityKey: "", value: "" });
  const activeView = views.canSwitch && viewChoice.polityKey === polityKey && views[viewChoice.value]
    ? viewChoice.value : views.defaultView;
  const landscape = views[activeView] || null;
  const [selectedId, setSelectedId] = useState(null);
  const [hoveredId, setHoveredId] = useState("");
  const chooseView = (value) => {
    if (value === activeView || !views[value]) return;
    setViewChoice({ polityKey, value });
    setSelectedId("");
    setHoveredId("");
  };

  const chamber=useMemo(()=>countryParliament(profile),[profile]);
  const [sort,setSort] = useState("support");
  const [search,setSearch] = useState({key:"",term:""});
  const canSearch = landscape?.entries.length > 8 && activeView === "parties";
  const partyCount=landscape?.entries.filter(p=>!p.isOther||p.members?.length).length;
  const term = canSearch && search.key === polityKey ? search.term : "";
  const roster = useMemo(() => rankedParties(landscape?.entries ?? [],sort,term).filter(p=>!p.isOther||p.members?.length), [landscape,sort,term]);
  const selected=selectedId??roster[0]?.id;
  const goals = list(profile?.goals).slice(0, 5);

  const actors = <>
      {landscape?.entries.length > 0 && (
        <section className="oh-country-landscape">
          <div className="ef-pw-roster-title">
            <h2>{activeView==="parties" ? uiString("Political parties") : uiString("Power blocs")}</h2>
            {activeView==="parties"&&<small>{partyCount===1?uiString("1 party"):uiString("{{count}} parties",{count:partyCount})}</small>}
          </div>

          {activeView === "parties" && landscape.slices.length > 0 && (
            <details className="oh-country-landscape-overview"><summary>Support breakdown</summary>
              <PopularSupportBar entries={landscape.entries} selectedId={selectedId} hoveredId={hoveredId} onHover={setHoveredId} onSelect={id=>{setSearch({key:polityKey,term:""});setSelectedId(current=>current===id?"":id);}}/>
            </details>
          )}

          {activeView === "blocs" && <PowerBlocLedger
            entries={landscape.entries}
            selectedId={selectedId}
            onSelect={(id) => setSelectedId((current) => current === id ? "" : id)}
            onHover={setHoveredId}
          />}

          {views.canSwitch && (
            <div className="oh-country-landscape-switch" role="group" aria-label="Political structure view">
              <button type="button" aria-pressed={activeView === "parties"} onClick={() => chooseView("parties")}>Political parties</button>
              <button type="button" aria-pressed={activeView === "blocs"} onClick={() => chooseView("blocs")}>Power blocs</button>
            </div>
          )}

          {activeView === "parties" && (
            <div className="oh-country-landscape-party-list">
              {canSearch && <label className="ef-pw-search">
                <AtlasIcon name="search"/>
                <input type="search" value={term} aria-label={uiString("Find a party")} placeholder={uiString("Find a party")}
                  onChange={event=>setSearch({key:polityKey,term:event.target.value})}/>
              </label>}
              <div className="oh-country-party-table-heading">
                <span>Party and leader</span>
                {["support","seats"].map(by=><button type="button" key={by} onClick={()=>setSort(by)} aria-pressed={by===sort}>
                  {by==="seats" ? uiString("Seats") : uiString("Support")}
                  {by===sort && <AtlasIcon name="down"/>}
                </button>)}
              </div>
              {!roster.length && <p role="status">{uiString("No matching parties.")}</p>}
              {roster.map((party) => (
                <PartyRow
                  key={party.id}
                  party={party}
                  open={party.id === selected}
                  onToggle={() => setSelectedId(selected === party.id ? "" : party.id)}
                  onHover={setHoveredId}
                />
              ))}
              {landscape.isApproximate && <p>Public support figures are estimates.</p>}
            </div>
          )}

        </section>
      )}
  </>;
  const priorities = goals.length>0&&<details className="ef-pw-law ef-pw-priorities">
    <summary><Emblem name="scroll"/>{uiString("National priorities")}<Emblem name="down"/></summary>
    {goals.map((goal,i)=><p key={i}>{goal}</p>)}
  </details>;
  return (
    <PoliticalWorldDashboard key={polityKey} world={world} profile={profile} polityKey={polityKey}
      identity={identity} chamber={chamber} date={date} viewerPolity={viewerPolity} actors={actors} priorities={priorities}
      government={view=><GovernmentOverview profile={profile} chamber={chamber} view={view} fallbackGovernment={fallbackGovernment} fallbackLeader={fallbackLeader} />}
      parliament={<LegislatureOverview key={polityKey} profile={profile}/>}
      compile={<PartiesCompile profile={profile} onCompile={onCompile} compiling={compiling} error={compileError} once={compileOnce} />}
      institutions={<InstitutionPortfolio rows={institutions} />}
      intelligence={<IntelligenceAssessment intelligence={intelligence} />}>
      {children}
    </PoliticalWorldDashboard>
  );
}
