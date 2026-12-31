/*! erafield | Existing land formations outside a command. AGPL-3.0-or-later (see LICENSE). */
import { uiString } from "../../runtime/translator.js";
import { volunteerLimitOf } from "../../runtime/warfareLimits.js";
import { postedFormations } from "../../runtime/foreignForcesPolicy.js";
import { availableSlots, rosterOf, slotId } from "../../runtime/nationalRoster.js";
import React, { useEffect, useRef, useState } from "react";
import { actorStamp } from "../../../server/runtimeActorTransition.js";
import { inSharedGame } from "../../multiplayer/client/sharedGameBridge.js";
import { previewUnassigned, sendUnassigned, unassignedForces } from "../../runtime/unassignedForces.js";
import { destinations, homeContingents, previewPost, stationedForces } from "../../runtime/foreignForces.js";
import { setWarRoom, useWarRoom } from "../Map/warRoomStore.js";
import { personnelOfFormation } from "../../runtime/fronts/formationPersonnel.js";
import { findUnitType } from "../../runtime/unitTypes.js";
import { scheduleFrontsPrethink } from "../AI/frontPrethink.js";
import { absorbMapUnits, warRoomChart } from "../AI/gameplayLazy.js";
import { isSimulationBusy } from "../AI/simulationStatus.js";
import { unitReadyOn } from "../Map/unitsController.js";
import { focusWarPoint, WarIcon } from "./WarAtlasKit.jsx";
import "./warHome.css";

export default function UnassignedForces({ world, game, locked, activeGame, setBusy, shared, independent }) {
  const [dialog, show] = useState(null);
  const pending = useRef(false);
  const focused=useRef(null);
  const [intent, select] = useState(null);
  const [grant, choose] = useState(0);
  const [selected, pick] = useState("");
  const point=useWarRoom(s=>s.postPick);
  const allowed=game?.country && !shared && !inSharedGame();
  const options=allowed ? destinations(world,game.country,game.gameDate) : [];
  const deal=options[grant] ?? options[0];
  const home=deal ? homeContingents(world,game.country,game.gameDate) : [];
  const rows=allowed ? [...unassignedForces(world,game.country), ...stationedForces(world,game.country)] : [];
  const choice=home.find(h=>h.unit.id===selected);
  if (choice) rows.unshift(choice);
  const cancel=()=>{
    if (intent) setWarRoom({tool:"pan",postPick:null});
    select(null);
    show(null);
  };
  const place=(unit,index,host)=>{
    show(null);
    select({id:unit.id,index,host:host?.host,kind:host?.kind ?? "station"});
    setWarRoom({tool:"post",postPick:null});
  };
  const found=Boolean(independent && rows.some(r=>r.unit.id===independent));
  useEffect(()=>{
    if (!found || !focused.current) return;
    focused.current.closest("details").open=true;
    focused.current.scrollIntoView({block:"nearest"});
    focused.current.querySelector("button")?.focus({preventScroll:true});
  },[found,independent]);
  const roster = allowed && rosterOf(world,game.country);
  const ready = roster ? availableSlots(roster,game.gameDate) : 0;
  const waiting = roster ? roster.count - roster.used - ready : 0;
  if (!rows.length && !deal && !roster) return null;
  const act = async (unit, confirm, request) => {
    if (pending.current || locked || isSimulationBusy() || inSharedGame()) return;
    pending.current = true;
    setBusy(true);
    try {
      if (unit.rosterId) {
        await sendUnassigned(unit,{expectedActor:actorStamp(game),expectedGameId:activeGame?.id || game.id,
          expectedDate:game.gameDate,turnRunning:isSimulationBusy,readChart:warRoomChart});
        cancel();
        scheduleFrontsPrethink();
      } else if (confirm) {
        await sendUnassigned(dialog.review, { ...dialog.basis, turnRunning: isSimulationBusy,
          readChart: warRoomChart, absorb: absorbMapUnits });
        cancel();
        scheduleFrontsPrethink();
      } else {
        const basis = { expectedActor: actorStamp(game), expectedGameId: activeGame?.id || game.id,
          expectedDate: game.gameDate || game.startDate };
        const chart = await warRoomChart({ world, game });
        show({ id: unit.id, basis, review: request ? previewPost(world,game,request,chart) : previewUnassigned(world, game, unit.id, chart) });
      }
    } catch (error) { show({ id: unit.id, error: String(error?.message || error) }); }
    finally { pending.current = false; setBusy(false); }
  };
  return <section className="ewa-home ef-independent">
    {roster && <details>
      <summary>National roster · {ready} ready</summary>
      <fieldset>
        <strong>{game.country} · Standing infantry</strong>
        <span>{roster.count - roster.used} in reserve · {((roster.count - roster.used) * roster.personnel).toLocaleString()} personnel</span>
        <small>{ready} available now · {roster.used} called up since campaign start</small>
        {!!waiting && <small>{waiting} more ready on {roster.readyOn}</small>}
        {ready > 0 && <>
          <button type="button" disabled={locked} onClick={()=>act({id:"roster",rosterId:slotId(roster)})}>
            Call up one formation · {roster.personnel.toLocaleString()}
          </button>
          <small>Appears among independent formations on home soil. Assign it to a command or send it abroad.</small>
        </>}
        {dialog?.id === "roster" && dialog.error && <p role="alert">{dialog.error}</p>}
      </fieldset>
    </details>}
    <details>
      <summary>Independent formations{deal ? " · Deploy abroad" : " · "+rows.length}</summary>
      {deal && <>
        <label>Agreement
          <select value={options.indexOf(deal)} disabled={locked} onChange={e=>{cancel();choose(+e.target.value);}}>
            {options.map((g,i)=><option key={i} value={i}>{g.host} · {g.kind==="volunteers"?"Volunteers":"Station troops"} · {g.limit}</option>)}
          </select>
        </label>
        <p>{deal.kind==="volunteers"?uiString("You command these troops. Volunteer divisions across all hosts ({{count}} / {{limit}})",{count:postedFormations(world,game.country,"volunteers").length,limit:volunteerLimitOf(world)})
          : deal.guarantee?"Troops on station can defend this ally if the guarantee is called.":"Stationing troops alone does not enter a war."}</p>
        {home.length>0 ? <label>From home
          <select value={choice?.unit.id ?? ""} disabled={locked} onChange={e=>{cancel();pick(e.target.value);}}>
            <option value="">Choose a trained division</option>
            {home.map(h=><option key={h.unit.id} value={h.unit.id}>{h.unit.name} · {h.unit.strength}%</option>)}
          </select>
        </label> : !rows.length && <p>No trained division available to send.</p>}
      </>}
      {rows.map(({ unit, reason, index, guest }) => {
        const review = dialog?.id === unit.id && dialog.review;
        const type = findUnitType(world.unitTypes, unit.unitType)?.name || unit.type[0].toUpperCase()+unit.type.slice(1);
        const until=unitReadyOn(unit,game.gameDate);
        const personnel=personnelOfFormation(unit);
        const fixed=unit.frontService?.kind==="garrison";
        const composition=personnel && personnelOfFormation({source:"scenario",composition:unit.composition})
          ? unit.composition.match(/\[([^\]]+)\]$/)?.[1] : unit.composition;
        const post=unit.frontService?.post;
        const abroad=fixed || post || unit.frontService?.kind==="expedition";
        const picking=intent?.id===unit.id;
        return <fieldset key={unit.id} ref={unit.id===independent?focused:null}>
          <button type="button" onClick={() => focusWarPoint(unit.lng, unit.lat)} title="Locate on map">
            <WarIcon name="target"/><span data-no-translate>{unit.name}</span>
          </button>
          <small>{type} · {Math.round(unit.strength ?? 100)}% · {unit.lat.toFixed(2)}°, {unit.lng.toFixed(2)}°</small>
          {guest && <small>Under the command of {unit.ownerCode}</small>}
          {post ? <small>{post.kind==="return"?"Returning home":post.withdraw?"Awaiting withdrawal":post.kind==="volunteers"?"Volunteers · "+post.host+" · "+post.order:"Posted in "+post.host}
            {post.arrive && " · Arrives "+post.arrive}{unit.committedTo && " · "+unit.committedTo}</small>
            : abroad && <small>{fixed?"Garrison abroad":"Posted abroad"}</small>}
          {personnel!=null && <small>Personnel at full strength · {personnel.toLocaleString()}</small>}
          {until && <small>Ready on {until}</small>}
          {composition && <p data-no-translate>{composition}</p>}
          {guest || until || post?.kind==="return" ? null : reason && !post ? <p>{reason}</p> : review ? <>
            {review.request ? <p>{review.request.kind==="order" ? "Order volunteers to "+review.post.order+"." :
              review.request.kind==="recall" ? review.post?.withdraw ? "Stand down and return when a route opens." : "Recall this formation." :
              review.post.host+" · "+review.km.toLocaleString()+" km"}
              {review.post?.arrive && !review.post.withdraw && " Arrives "+review.post.arrive+"."}</p> :
              <p>Join home forces at the current position.</p>}
            <button type="button" disabled={locked} onClick={() => act(unit, true)}>
              {review.request ? "Confirm orders" : "Join home forces"}
            </button>
            <button type="button" disabled={locked} onClick={cancel}>Cancel</button>
          </> : picking ? <>
            {point ? <button type="button" disabled={locked} onClick={()=>act(unit,false,{...intent,to:point})}>
              Review {point[1].toFixed(2)}°, {point[0].toFixed(2)}°
            </button> : <p>Choose a point in {intent.host || post?.host || "the current host country"} on the map.</p>}
            <button type="button" disabled={locked} onClick={cancel}>Cancel</button>
          </> : abroad ? <>
            {!unit.committedTo && !post?.arrive && !post?.withdraw &&
              <button type="button" disabled={locked} onClick={()=>place(unit,index)}>Move within host country</button>}
            {post?.kind==="volunteers" && !post.arrive && !post.withdraw && ["hold","dig in","advance"].map(order=>
              <button key={order} type="button" disabled={locked || order===post.order}
                onClick={()=>act(unit,false,{kind:"order",id:unit.id,order})}>{order[0].toUpperCase()+order.slice(1)}</button>)}
            <button type="button" disabled={locked} onClick={()=>act(unit,false,{kind:"recall",id:unit.id})}>Review return</button>
          </> : <>
            {deal && <button type="button" disabled={locked} onClick={()=>place(unit,index,deal)}>Deploy to {deal.host}</button>}
            {index==null && <button type="button" disabled={locked} onClick={() => act(unit, false)}>Review assignment</button>}
          </>}
          {dialog?.id === unit.id && dialog.error && <p role="alert">{dialog.error}</p>}
        </fieldset>;
      })}
    </details>
  </section>;
}
