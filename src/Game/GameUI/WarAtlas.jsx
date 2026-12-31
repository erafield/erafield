import React, { useEffect, useRef, useState } from "react";
import { listenRouteDetail } from "../Map/warRouteKeys.js";
import WarAtlasContact from "./WarAtlasContact.jsx";
import globe from "../../../branding/Logo-V3/erafield_globe_transparent_2048.svg";
import { getWarRoom, mayLeaveWarRoom, setWarRoom, showBattlefield, useWarRoom } from "../Map/warRoomStore.js";
import { commandTitle } from "../../runtime/fronts/command.js";
import { armyStyle } from "../../runtime/fronts/divisionDesigns.js";
import { warArmyColor } from "../Map/warInkPalette.js";
import { formationCount } from "./warRoomOrders.js";
import { placeName } from "./warRoomData.js";
import { WarBadge, WarFlag, WarIcon, focusWarPoint, warCamera } from "./WarAtlasKit.jsx";
import "./warAtlas.css";

const fit = () => setWarRoom({ fit: getWarRoom().fit + 1 });
const layers = [["showOrders", "Movement routes"], ["showBattles", "Battle markers"], ["showFront", "Front line"], ["showMarkers", "Map grid"], ["classicCounters", "Classic counters"]];
const tabs = [["orders", "Orders", "orders"], ["intelligence", "Intelligence", "eye"], ["reports", "Reports", "book"]];

const Rose = React.memo(function Rose() {
  return <g stroke="#e2c680" fill="none">
    {[74,67,51].map((r) => <circle key={r} r={r}/>)}
    {Array.from({ length: 72 }, (_, i) => <path key={i} d={`M0 -68V${i%9===0?-49:i%3===0?-58:-64}`} transform={`rotate(${i*5})`}/>)}
    {Array.from({ length: 8 }, (_, i) => {
      const l = i%2 ? 59 : 96, b = i%2 ? 7 : 13;
      return <g key={i} transform={`rotate(${i*45})`}>
        <path d={`M-${b} 0L0 -${l} L${b} 0Z`} fill="#214146" strokeWidth="1.4"/>
        <path d={`M0 0V-${l}L-${b} 0Z`} fill="#e2c680"/>
      </g>;
    })}
    <circle r="11" fill="#d4b46a" stroke="#213d40" strokeWidth="3"/><circle r="5" fill="#213d40"/>
  </g>;
});

const Engraving = React.memo(function Engraving() {
  return <svg viewBox="2800 106 640 191" aria-hidden="true" className="ewa-engraving" preserveAspectRatio="xMaxYMid meet">
    <g fill="none" stroke="#a0c9be" opacity=".12">
      {Array.from({length: 16}, (_, i) => <path key={i} d={`M${3130+i*39} 81q-20 101 -140 243`}/>)}
      {Array.from({length: 8}, (_, i) => <path key={i} d={`M3040 ${60+i*31}q174 82 436 55`}/>)}
    </g>
    <path d="M3325 91L3270 126 3262 151 3249 168 3260 193 3234 207 3234 247 3260 272 3268 304H3470V89Z" fill="#28494c" stroke="#56716c"/>
    <path d="M3162 94L3163 118 3178 134 3190 127 3208 151 3184 167 3163 166 3145 157 3141 183 3121 187 3112 201 3094 200 3068 228 3037 224 3039 210 3052 187 3076 171 3089 145 3074 121 3062 97Z" fill="#214045" stroke="#395756"/>
    <path d="M3082 258Q3165 307 3232 223T3428 169" fill="none" stroke="#d4b46a" strokeWidth="1.9" strokeDasharray="6 8"/>
    <circle cx="3241" cy="213" r="5" fill="#e2c680"/>
    <g transform="translate(3346 201) scale(.95)" opacity=".89"><Rose/></g>
  </svg>;
});

function IconButton({ icon, label, onClick, disabled }) {
  return <button type="button" aria-label={label} title={label} onClick={onClick} disabled={disabled}>
    <WarIcon name={icon} size="1.32em"/>
  </button>;
}

function Party({ names }) {
  if (!names.length) return null;
  return <span className="ewa-party" data-no-translate title={names.join(", ")}>
    <WarFlag name={names[0]} width="2.32em"/><span>{names[0]}</span>{names.length > 1 && <small>+{names.length - 1}</small>}
  </span>;
}

const counterPreference = "erafield.war.classicCounters";
function Layer({ field, label }) {
  const active = useWarRoom(state => state[field]);
  return <label><input type="checkbox" checked={active} onChange={(e) => {
    const checked = e.target.checked;
    setWarRoom({ [field]: checked });
    if (field === "classicCounters") {
      try { localStorage.setItem(counterPreference, String(checked)); } catch { /* Session only. */ }
    }
  }}/>{label}</label>;
}

export function WarChrome({ onOverview, country, gameDate, mine, other, record, date, locked, reviewing, onAdvance, close, panelWidth, layersOpen, onLayers }) {
  const [scale, setScale] = useState(null);
  const popup = useRef(null);
  useEffect(() => {
    try { setWarRoom({ classicCounters: localStorage.getItem(counterPreference) === "true" }); }
    catch { /* Storage is optional. */ }
  }, []);
  useEffect(() => {
    if (!reviewing) return listenRouteDetail(window, individualRoutes => setWarRoom({ individualRoutes }));
  }, [reviewing]);
  // Keep the map provider's real attribution clear of the command dock.
  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty("--ef-war-cover", panelWidth);
    const credit = document.querySelector(".maplibregl-ctrl-attrib");
    const resize = () => {
      const height = credit?.getBoundingClientRect().height || 0;
      root.style.setProperty("--ef-war-credit", height ? Math.ceil(height + 6) + "px" : "0px");
    };
    const observer = credit && typeof ResizeObserver !== "undefined" ? new ResizeObserver(resize) : null;
    observer?.observe(credit);
    resize();
    return () => {
      observer?.disconnect();
      root.style.removeProperty("--ef-war-credit");
      root.style.removeProperty("--ef-war-cover");
    };
  }, [panelWidth]);
  useEffect(() => {
    const receive = (e) => setScale(e.detail);
    window.addEventListener("ef-war-scale", receive);
    warCamera("measure");
    return () => window.removeEventListener("ef-war-scale", receive);
  }, []);
  useEffect(() => {
    if (!layersOpen) return;
    const dismiss = e => { if (!popup.current?.contains(e.target)) onLayers(false); };
    window.addEventListener("pointerdown", dismiss);
    return () => window.removeEventListener("pointerdown", dismiss);
  }, [layersOpen, onLayers]);
  return <div className="ewa ewa-map" data-oh-war-room-frame="" data-oh-no-motion="" style={{ right: panelWidth }}>
    <header>
      <img alt="" src={globe}/><h1>War Room</h1><i/>
      <Party names={mine}/>
      {other.length > 0 && <><WarIcon name={record.status === "standing" ? "line" : "sword"} color="#d4b46a" size="1.4em"/><Party names={other}/></>}
      {onOverview && <button className="ewa-overview" type="button" onClick={onOverview} aria-label="War overview" title="War overview">
        <WarIcon name="line" size="1.25em"/><span>War overview</span>
      </button>}
      <span className="ewa-date">{reviewing && <small>Campaign date</small>}<WarIcon name="calendar" color="#b6c7c2" size="1.25em"/>{date}</span>
      <button type="button" className="ewa-advance" disabled={locked} onClick={onAdvance}>Advance time <WarIcon name="advance" color="#e2c680" size="1.25em"/></button>
      <i/><IconButton icon="expand" label="Show the whole battlefield" onClick={fit}/>
      <IconButton icon="close" label="Close the war room" onClick={close}/>
    </header>
    {reviewing && <WarAtlasContact {...{ record, country, gameDate }}/>}
    <div className="ewa-layers" ref={popup}>
      <button type="button" onClick={() => onLayers(!layersOpen)} aria-expanded={layersOpen}>
        <WarIcon name="layers" size="1.36em"/>Layers<WarIcon name="caret" size="1em"/>
      </button>
      {layersOpen && <div>{layers.map(([field, label]) => <Layer key={field} {...{field, label}}/>)}{!reviewing && <small>Hold Alt for individual routes</small>}</div>}
    </div>
    <div className="ewa-zoom">
      <IconButton icon="target" label="Centre on the front" onClick={fit}/>
      <IconButton icon="plus" label="Zoom in" onClick={() => warCamera("in")}/>
      <IconButton icon="minus" label="Zoom out" onClick={() => warCamera("out")}/>
    </div>
    <button className="ewa-compass" type="button" aria-label="Reset north" title="Reset north" onClick={() => warCamera("north")}>
      <svg viewBox="-110 -140 220 257" style={{ transform: `rotate(${-(scale?.bearing || 0)}deg)` }} aria-hidden="true">
        <text y="-110" fill="#fbf5e7" fontFamily="Crimson Text, serif" fontSize="26" textAnchor="middle">N</text><Rose/>
      </svg>
    </button>
    {scale?.km > 0 && <div data-no-translate className="ewa-scale" style={{ width: scale.width }}><span>0</span>{scale.km} km</div>}
  </div>;
}

export function FrontHeader({ record, fronts, tab, choose, reviewing, count }) {
  const [expanded, setExpanded] = useState(false);
  return <>
    <div className="ewa-front">
      <Engraving/>
      <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        {record.home ? <span title={record.name}>Forces at home</span> : <span data-no-translate title={record.name}>{record.name}</span>}<WarIcon name="caret" size=".6em" color="#e2c680"/>
      </button>
      <div><WarIcon name="line" size="1.28em" color="#75a69b"/>
        {!record.home && record.brief?.km > 0 && <>{Math.round(record.brief.km).toLocaleString()} km <b>·</b></>}{count} {count === 1 ? "formation" : "formations"}
      </div>
      {expanded && <aside>
        {fronts.map(entry => <button key={entry.name} type="button" aria-pressed={record.name === entry.name} data-no-translate
          onClick={() => {
            if (entry.name !== record.name && mayLeaveWarRoom()) showBattlefield(entry.name, entry.side);
            setExpanded(false);
          }}>{entry.name}{entry.name === record.name && <WarIcon name="check" size="1.15em"/>}</button>)}
        <button type="button" onClick={() => { fit(); setExpanded(false); }}>Fit to map</button>
      </aside>}
    </div>
    <nav aria-label="War room views">
      {tabs.map(([id, label, icon]) => <button type="button" key={id} aria-pressed={tab === id}
        disabled={reviewing && id !== "reports"} onClick={() => { choose(id); setExpanded(false); }}>
        <WarIcon name={icon} size="1.15em"/>{label}
      </button>)}
    </nav>
  </>;
}

export function ArmyList({ generals, selected, commandsLocked, ownTroops, onPick, styles }) {
  return <section onPointerLeave={() => setWarRoom({ highlight: -1 })}>
    <div className="ewa-title"><h2>Your armies</h2>
      <button type="button" onClick={() => { fit(); setWarRoom({ highlight: -1 }); }}><WarIcon name="target" size="1.2em"/>Show all</button>
    </div>
    {!generals.length && <p>{ownTroops.length ? "Your generals will take command when time advances." : "No formations on this front."}</p>}
    {generals.map(g => <button key={g.command} type="button" className="ewa-army" title={[commandTitle(g.command), g.army, g.name].filter(Boolean).join(" · ")} data-oh-war-room-general={g.command}
      aria-pressed={selected.some(id => g.troops.includes(id))} disabled={commandsLocked || !g.troops.length}
      onFocus={() => setWarRoom({ highlight: g.command })} onBlur={() => setWarRoom({ highlight: -1 })}
      onPointerEnter={() => setWarRoom({ highlight: g.command })}
      onClick={event => onPick ? onPick(g,event) : setWarRoom({ selected: g.troops, highlight: g.command })}>
      <WarBadge badge={armyStyle(styles?.[g.command])} number={g.command+1} size="2.28em"/>
      <span><strong data-no-translate>{g.army || commandTitle(g.command)}</strong>
        {g.name && <span className="ewa-commander" data-no-translate>{g.name}</span>}
        <small>{g.n} {g.n === 1 ? "formation" : "formations"}{g.at && <> · <span data-no-translate>{placeName(g.at)}</span></>}
          {g.cut > 0 && <> · {g.cut} cut off</>}</small></span>
      <span style={{ color: armyStyle(styles?.[g.command])?.colour ?? warArmyColor(g.command) }}>{g.pct}%<i><b style={{width: `${Math.max(0,Math.min(100,g.pct))}%`}}/></i></span>
      <WarIcon name="chevron" size="1em"/>
    </button>)}
  </section>;
}

export function DraftList({ actions, placeNear, remove, locked, warning, rehearsal, selected }) {
  const { routes, onUndoRoute, onIssueRoutes, onDiscardRoutes, canIssue, issuingRoutes } = actions;
  const count = formationCount(routes);
  // A row can disappear under the pointer when the route is issued or
  // replaced. Drop only the preview belonging to this set of drafts.
  useEffect(() => () => {
    if (routes.includes(getWarRoom().pointed)) setWarRoom({ pointed: "" });
  }, [routes]);
  // A line is a single gesture to edit or undo. Keep each underlying route
  // available for inspection or a one-formation change of orders.
  const groups = new Map();
  for (const [i, route] of routes.entries()) {
    const key = route.assault || route;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(i);
  }
  return <section data-oh-draft-list="">
    <div className="ewa-title"><h2>Planned movements</h2>
      <button type="button" disabled={!onUndoRoute || issuingRoutes} onClick={onUndoRoute}><WarIcon name="undo" size="1.2em"/>Undo</button>
    </div>
    {[...groups.values()].map(indices => {
      const first = routes[indices[0]];
      const rows = indices.map(i => {
      const r = routes[i];
      const to = r.way.at(-1), near = placeName(placeNear(...to)), bends = r.way.length - 2;
      const show = () => setWarRoom({ pointed: r });
      const hide = () => {
        if (getWarRoom().pointed === r) setWarRoom({ pointed: "" });
      };
      return <div key={r.troops[0]} className="ewa-route"
        onPointerEnter={show} onPointerLeave={hide} onFocus={show} onBlur={hide}>
        <button type="button" onClick={() => setWarRoom({ selected: r.troops })} title="Pick its troops" disabled={locked}
          aria-pressed={selected.length === r.troops.length && r.troops.every(id => selected.includes(id))}>
          <b>{i+1}</b><span><strong>{near ? <>Towards <span data-no-translate>{near}</span></> : <>Route {i+1}</>}</strong>
          <small>{r.troops.length} {r.troops.length === 1 ? "formation" : "formations"} · {r.direct || !bends ? "Direct route" : bends === 1 ? "1 waypoint" : <>{bends} waypoints</>}</small></span>
        </button>
        <IconButton label={`Locate route ${i+1}`} icon="target" onClick={() => focusWarPoint(...to)}/>
        <IconButton label={`Remove route ${i+1}`} icon="close" disabled={issuingRoutes} onClick={() => remove(r)}/>
      </div>;
      });
      if (!first.assault) return rows;
      const ids = indices.flatMap(i => routes[i].troops);
      const target = routes[indices[Math.floor(indices.length / 2)]].way.at(-1);
      return <div key={"line-" + first.assault} className="ewa-assault">
        <div className="ewa-route ewa-objective">
          <button type="button" onClick={() => setWarRoom({ selected: ids })} disabled={locked}>
            <WarIcon name="sword" size="1.6em" color="#e2c680"/>
            <span><strong>Frontal assault</strong><small>{ids.length} {ids.length === 1 ? "formation" : "formations"} · {ids.length === 1 ? "1 route" : <>{ids.length} routes</>}</small></span>
          </button>
          <IconButton label="Locate objective" icon="target" onClick={() => focusWarPoint(...target)}/>
          <IconButton label="Remove assault" icon="close" disabled={issuingRoutes} onClick={() => remove(first, true)}/>
        </div>
        <details><summary>Individual routes</summary>{rows}</details>
      </div>;
    })}
    <p role="status"><WarIcon name="clock" size="1.15em" color="#75a69b"/>{count} {count === 1 ? "formation" : "formations"} will move when time advances.</p>
    {warning && <p role="alert">{warning}</p>}
    {rehearsal(<button type="button" className="ewa-issue" disabled={!canIssue} onClick={onIssueRoutes}>
      <WarIcon name="check" size="1.25em"/>{issuingRoutes ? "Issuing..." : routes.length === 1 ? "Issue 1 route" : <>Issue {routes.length} routes</>}
    </button>)}
    <button type="button" className="ewa-discard" disabled={issuingRoutes} onClick={onDiscardRoutes}>Discard drafts</button>
  </section>;
}
