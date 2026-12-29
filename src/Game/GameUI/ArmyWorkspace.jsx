/*! erafield | Army roster and plan review. AGPL-3.0-or-later (see LICENSE). */
import React,{useMemo,useState} from "react";
import {COLOURS,INSIGNIA,armyStyle} from "../../runtime/fronts/divisionDesigns.js";
import {ArmyList} from "./WarAtlas.jsx";
import {DivisionRename} from "./WarHome.jsx";
import {decodeTroops} from "../../runtime/fronts/codec.js";
import {commandTitle} from "../../runtime/fronts/command.js";
import {GENERAL_NAME_MAX} from "../../runtime/fronts/constants.js";
import {reserveOf} from "../../runtime/fronts/armyRoster.js";
import {armyPlansOf} from "../../runtime/fronts/armyPlans.js";
import {personalTroopsOf} from "../../runtime/fronts/warHandover.js";
import {formatGameDateReadable} from "../../runtime/gameDates.js";
import {trainingOf} from "../../runtime/fronts/recruitment.js";
import {armyLineStatus} from "./armyLineStatus.js";
import {setWarRoom,useWarRoom} from "../Map/warRoomStore.js";
import "./armyWorkspace.css";

const title = g=>g.army || commandTitle(g.command);
const kinds = {front:"Frontline",fallback:"Fallback line",offensive:"Offensive line",spearhead:"Spearhead"};
export const planKind = kind=>kinds[kind];
export const planHint = kind=>({
  front:"Click a highlighted border or drag along one section.",
  fallback:"Drag a defensive line inside the highlighted area.",
  offensive:"Click a target or draw an objective inside one highlighted country.",
  spearhead:"Click a target or draw a narrow objective inside one highlighted country."
})[kind];

export function startArmyLine(g,kind){
  setWarRoom({selected:g.troops,tool:"armyPlan",planTool:{kind,command:g.command},planPreview:null,aircraft:false,fleets:false,supply:false,showOrders:true,rehearsalShade:null});
}
const colours=["Gold","Coral","Lilac","Blue","Teal","Green","Ivory"];
function Names({g,save,locked,close,current}) {
  const [style,setStyle]=useState(current);
  const mark=style?.insignia??INSIGNIA[0];
  const [army,setArmy]=useState(g?.army||"");
  const [general,setGeneral]=useState(g?.name||"");
  return <form className="ewa-names" onSubmit={event=>{event.preventDefault();if(!locked)save({army,general,style});}}>
    <label>Army name<input name="armyName" value={army} placeholder="Automatic" maxLength={GENERAL_NAME_MAX} onChange={e=>setArmy(e.target.value)}/></label>
    <label>General<input name="generalName" value={general} placeholder="Automatic" maxLength={GENERAL_NAME_MAX} onChange={e=>setGeneral(e.target.value)}/></label>
    <label>Map colour<select name="armyColour" value={style?.colour??""} onChange={e=>setStyle(e.target.value?{colour:e.target.value,insignia:mark}:null)}>
      <option value="">Automatic</option>
      {COLOURS.map((colour,i)=><option key={colour} value={colour}>{colours[i]}</option>)}
    </select></label>
    {style && <label>Insignia<select name="armyInsignia" style={{color:style.colour}} value={mark} onChange={e=>setStyle({...style,insignia:e.target.value})}>
      {INSIGNIA.map(icon=><option key={icon} value={icon}>{icon}</option>)}
    </select></label>}
    <div><button type="submit" className="main" disabled={locked}>{g?"Save command":"Create army"}</button>
    <button type="button" onClick={close}>Cancel</button></div>
  </form>;
}
export function ArmyWorkspace(props){
  const {generals, selected, commandsLocked, ownTroops, locked, shared, act, record, side, game, activeGame}=props;
  const [editing,edit]=useState(null);
  const [expanded,expand]=useState(-1);
  const drawing=useWarRoom(r=>r.tool==="armyPlan"?r.planTool:null);
  const draft=useWarRoom(r=>r.planPreview);
  const failure=useWarRoom(r=>r.planFailure);
  const previewRef=React.useRef(null);
  React.useEffect(()=>{
    if (draft) previewRef.current?.scrollIntoView?.({block:"nearest"});
  },[draft]);
  const units=useMemo(()=>decodeTroops(record.troops[side]),[record,side]);
  const plans=useMemo(()=>armyPlansOf(record,side,game.country),[record,side,game.country]);
  const reserve=reserveOf(record,side);
  const by=n=>generals.find(g=>g.command===n);
  const own=generals.filter(g=>g.troops.some(i=>selected.includes(i)));
  const g=by(draft?.op.command ?? drawing?.command) || (own.length===1 ? own[0] : !selected.length ? by(expanded) : null);
  const manual=useMemo(()=>new Set(personalTroopsOf(record,side,game.country)),[record,side,game.country]);
  const excluded=g?.troops.filter(i=>manual.has(i)) ?? [];
  const plan=plans.find(p=>p.command===g?.command);
  const status=g && armyLineStatus(record,side,g,manual,game.gameDate);
  const trainingCount=status?.training.length ?? 0;
  const roster=async (kind,command,extra={})=>{
    if (locked || shared) return;
    if(await act({op:"armyRoster",battlefield:record.name,kind,command,troops:selected,...extra})){
      edit(null);expand(-1);
      setWarRoom({tool:"pan",planPreview:null,highlight:-1});
    }
  };
  const pick=(army,e)=>{
    if(!shared && (e.ctrlKey || e.metaKey) && selected.length){
      if(!locked) roster(army.command===reserve?"reserve":"transfer",army.command);
      return;
    }
    edit(null);expand(army.command);
    setWarRoom({selected:army.troops,highlight:army.command,tool:"pan",planPreview:null});
  };
  const change=async(kind,op)=>{
    if (locked || shared) return;
    if (await act(op||{op:"armyPlan",battlefield:record.name,command:g.command,kind})) {
      expand(g.command);
      setWarRoom({tool:"pan",planPreview:null});
    }
  };
  const cancel=()=>setWarRoom({tool:"pan",planTool:null,planPreview:null});
  const focus=!!(g && g.command!==reserve);
  const preview=draft?.plan;
  const transfer=generals.filter(a=>a.command!==reserve && selected.some(id=>!a.troops.includes(id)));
  const badge=armyStyle(record?.brief?.carry?.armyStyles?.[side]?.[g?.command]);
  const stop=(kind,text)=> <button type="button" disabled={locked} onClick={()=>change(kind)}>{text}</button>;
  return <>
    <ArmyList {...{generals,selected,commandsLocked,ownTroops}} styles={record.brief?.carry?.armyStyles?.[side]} onPick={pick}/>
    {!shared && (g || selected.length>0) && (!draft || g) && <section className="ewa-roster" aria-label="Army orders">
      <div className="ewa-roster-top">
        <strong data-no-translate>{badge && <span style={{color:badge.colour}}>{badge.insignia} </span>}{g?title(g):selected.length+" selected"}</strong>
        {focus && !drawing && !draft && <button type="button" disabled={locked} onClick={()=>edit("rename")}>Edit command</button>}
      </div>
      {drawing && <div role="status"><strong>{kinds[drawing.kind]}</strong>
        <p>{planHint(drawing.kind)}</p>
        {failure && <p className="ewa-retry">{failure.error}</p>}
        <div className="ewa-actions">
          {failure && <button type="button" onClick={()=>setWarRoom({planFailure:null})}>Redraw</button>}
          <button type="button" onClick={cancel}>Cancel</button>
        </div>
        {plan && <p>Your current plan stays in effect until you approve a replacement.</p>}</div>}
      {draft && <div ref={previewRef} className="ewa-preview" role="status">
        <strong>{draft.staff?"Staff proposal":"Review plan"} · {kinds[draft.op.kind]}</strong>
        <p data-no-translate>{draft.location || preview.neighbor || title(g)}</p>
        <p>{status.assigned.length} assigned{trainingCount>0 && <> · {trainingCount} in training</>}{excluded.length>0 && <> · {excluded.length} on personal orders</>}</p>
        {draft.trimmed && <p>Only the longest valid section of your line is shown. Check it before approving.</p>}
        <p>{preview.attack ? "Approval assigns the line. The attack waits for Execute." : "Ready divisions take up positions when time advances."}</p>
        {trainingCount>0 && <p>Divisions in training join the line when ready.</p>}
        <div><button type="button" disabled={locked || draft.basis!==record} className="main" onClick={()=>change(null,draft.op)}>Approve plan</button>
        <button type="button" disabled={locked} onClick={()=>startArmyLine(g,draft.op.kind)}>Redraw</button>
        <button type="button" onClick={cancel}>Discard</button></div>
      </div>}
      {!drawing && !draft && <>
      {editing && (editing==="create" || g) && <Names current={editing==="rename"?badge:null} key={editing+g?.command} g={editing==="rename"?g:null} locked={locked || (editing==="create" && !selected.length)}
        save={values=>roster(editing,g?.command??-1,values)} close={()=>edit(null)}/>}
      {focus && !editing && <>
        {plan && <div className="ewa-plan-status">
          <p className="ewa-standing">{kinds[plan.kind]}{plan.neighbor && <> · <span data-no-translate>{plan.neighbor}</span></>}
            {plan.attack && <> · {kinds[plan.attack.kind]}</>} · {plan.suspended?"Suspended":plan.executing?"Executing":plan.attack?"Awaiting execution":
              status.holding.length>0 && status.holding.length===status.assigned.length ? "Holding line" : "Line assigned"}</p>
          {!plan.suspended && <p>{status.assigned.length} assigned
            {trainingCount>0 && <> · {trainingCount} in training</>}
            {status.moving.length>0 && <> · {status.moving.length} ordered to move</>}
            {status.holding.length>0 && <> · {status.holding.length} in position</>}</p>}
        </div>}
        {excluded.length>0 && <p>{excluded.length} on personal orders · <button type="button" disabled={locked} onClick={()=>act({op:"release",battlefield:record.name,troops:excluded})}>Rejoin army</button></p>}
        <div className="ewa-plan-grid">
          {Object.entries(kinds).map(([id,label])=><button type="button" key={id} disabled={locked} title={planHint(id)} onClick={()=>startArmyLine(g,id)}>{label}</button>)}
        </div>
        {plan && <div className="ewa-actions">
          {plan.suspended ? stop("resume","Resume line") : plan.executing ? stop("pause","Pause") : plan.attack && <button type="button" className="main"
            disabled={locked || !record.warId || record.status!=="active"} onClick={()=>change("execute")}>Execute</button>}
          {plan.attack && stop("cancelAttack","Remove attack")}{stop("clear","Clear plan")}
        </div>}
        {plan?.attack && !record.warId && <p>Execution requires an active war.</p>}
      </>}
      {g && <details open={expanded===g.command} onToggle={e=>{if(e.currentTarget.open)expand(g.command);else if(expanded===g.command)expand(-1);}}>
        <summary>Divisions · {g.troops.length}</summary>
        <div className="ewa-actions">
          <button type="button" disabled={locked} onClick={()=>setWarRoom({selected:g.troops})}>Select all</button>
          <button type="button" disabled={locked} onClick={()=>{expand(g.command);setWarRoom({selected:[]});}}>Select none</button>
        </div>
        <div className="ewa-members">{g.troops.map(index=>{
          const unit=units[index], recruit=record.brief.carry?.recruits?.[side]?.[index];
          const training=recruit && trainingOf(recruit,game.gameDate);
          const checked=selected.includes(index);
          return <div key={index}><label>
            <input type="checkbox" checked={checked} disabled={locked} onChange={()=>setWarRoom({selected:checked?selected.filter(i=>i!==index):[...selected,index]})}/>
            <span><span data-no-translate>{recruit?.name || ((["Infantry","Armour","Artillery"][unit.kind] || "Division")+" "+(index+1))}</span>
            {recruit?.design && <small data-no-translate>{recruit.design}</small>}
            <small>{Math.round(unit.strength)}% · {training?.days ? <>Training until {formatGameDateReadable(training.ready,"D MMM YYYY")}</> : manual.has(index) ? "Personal orders" : status.holding.includes(index) ? "In position" :
              status.moving.includes(index) ? "Ordered to move" : plan && !plan.suspended ? "Assigned" : "Ready"}</small></span>
          </label>
          <DivisionRename {...{record,side,index,game,locked,activeGame}}/></div>;
        })}</div>
      </details>}
      {!!selected.length && !editing && <>
        <div className="ewa-actions">
          <button type="button" disabled={locked} onClick={()=>edit("create")}>New army</button>
          {!!transfer.length && <select aria-label="Transfer to army" value="" disabled={locked} onChange={e=>roster("transfer",Number(e.target.value))}>
            <option disabled value="">Transfer to…</option>
            {transfer.map(a=><option key={a.command} value={a.command} data-no-translate>{title(a)}</option>)}
          </select>}
          {g?.command!==reserve && <button type="button" disabled={locked} onClick={()=>roster("reserve",-1)}>To reserve</button>}
        </div>
        <p>{selected.length} selected · Ctrl-click an army to transfer.</p>
      </>}
      </>}
    </section>}
  </>;
}
