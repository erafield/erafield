/*! erafield | Military assistance. AGPL-3.0-or-later (see LICENSE). */
import { militaryEffects, groundDeliveryAmount } from "../../runtime/militaryModifiers.js";
import { hasGroundRules } from "../../runtime/fronts/groundEquipment.js";
import React, { useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { actorStamp, assertActorStamp } from "../../../server/runtimeActorTransition.js";
import { inSharedGame } from "../../multiplayer/client/sharedGameBridge.js";
import { getLibraryState } from "../../runtime/library.js";
import { useRuntimeState } from "../../runtime/useRuntimeState.js";
import { mutateWorldState, readGameData } from "../../runtime/gameState.js";
import { formatGameDateReadable } from "../../runtime/gameDates.js";
import { resourcesOf } from "../../runtime/warResources.js";
import { AID_KITS, aidDestinations, aidPhase, aidSchedule, commitAid } from "../../runtime/militaryAid.js";
import { isSimulationBusy } from "../AI/simulationStatus.js";
import { WarIcon } from "./WarAtlasKit.jsx";
import "./warOverview.css";
import "./militaryAid.css";

const format = date => formatGameDateReadable(date, "D MMM YYYY") || date;
const labels = {
  shells: <>Ammunition</>, vehicles: <>Armoured vehicles</>,
  airDefence: <>Air defence</>, aircraft: <>Six aircraft</>,
};
const phases = {
  funded: <>Funded</>, transit: <>In transit</>, preparing: <>Preparing crews</>,
  ready: <>Delivered</>, expired: <>Completed</>,
};
const effects = {
  shells: <>Up to 8% more attack for seven days.</>,
  vehicles: <>Up to 6% more attack and defence for 21 days.</>,
  airDefence: <>Strengthens air defence for 30 days.</>,
  aircraft: <>Six aircraft enter the national roster after five days of preparation.</>,
};
const lower = v => String(v ?? "").trim().toLowerCase();

function AidDialog({ game, world, locked, options, orders, close, campaignId }) {
  const ref = useRef(null);
  const [picked, setPicked] = useState("");
  const [kit,setKit] = useState("shells");
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const [sent,setSent] = useState(null);
  useLayoutEffect(() => {
    const dlg = ref.current;
    dlg.showModal();
    return () => dlg.close();
  }, []);
  const counted = ({kit,recipient}) => {
    const kind = kit === "vehicles" ? "armour" : kit === "airDefence" ? "airDefence" : null;
    return kind && hasGroundRules(world.warSettings?.groundEquipment,recipient,kind);
  };
  const recipient = picked ? options.find(o => JSON.stringify(o) === picked) : options[0];
  const order = {...recipient,donor:game.country,date:game.gameDate,kit};
  const schedule = aidSchedule(order);
  const delivery = counted(order) ? groundDeliveryAmount(kit === "vehicles" ? 12 : 4,
    militaryEffects(world, order.recipient, schedule.ready, game.startDate)) : null;
  const resources = resourcesOf(world.warResources,game.country);
  const funded = orders.some(o => o.date === order.date && o.recipient === order.recipient && o.donor === order.donor);
  const cost = AID_KITS[kit].cost;

  async function send() {
    if (!recipient || busy || locked || funded || !campaignId) return;
    const expectedActor = actorStamp(game);
    setBusy(true);
    setError("");
    try {
      await mutateWorldState(async current => {
        const now = await readGameData({force:true,strict:true});
        assertActorStamp(expectedActor, now);
        if (inSharedGame() || isSimulationBusy()) throw new Error("Wait for the current turn to finish.");
        return commitAid(current,now,order);
      },{strictRead:true,matchWorld:true,expectedActor,expectedGameId:campaignId});
      setSent(order);
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }
  return createPortal(<dialog className="ewh ef-aid" ref={ref} aria-label="Military assistance"
    onCancel={e=>{e.preventDefault();close();}} onClick={e=>{e.stopPropagation(); if(e.target === ref.current) close();}}
    onKeyDown={e=>e.stopPropagation()} onPointerDown={e=>e.stopPropagation()}>
    <div className="ewh-page">
      <header><WarIcon name="box" size="1.45em"/><h2>Military assistance</h2>
        <button type="button" aria-label="Close" onClick={close}><WarIcon name="close" size="1.15em"/></button></header>
      <section>
        <div className="ef-aid-heading"><strong data-no-translate>{game.country}</strong><span>Military reserves <b>{Number(resources.toFixed(1))} / 100</b></span></div>
        {!!options.length && <>
          <label>Recipient and front
            <select value={picked || JSON.stringify(options[0])} onChange={e=>{setPicked(e.target.value); setError(""); setSent(null);}}>
              {!recipient && <option value={picked}>Choose a current front</option>}
              {options.map(o=><option key={JSON.stringify(o)} data-no-translate value={JSON.stringify(o)}>{o.recipient} · {o.front}</option>)}
            </select>
          </label>
          <div className="ef-aid-kits">{Object.entries(labels).map(([id,label])=>
            <button type="button" key={id} aria-pressed={kit===id} onClick={()=>{setKit(id);setSent(null);}}>
              <WarIcon name={id==="aircraft"?"air":id==="airDefence"?"shield":id==="vehicles"?"land":"box"} size="1.15em"/>{label}
              <small>{AID_KITS[id].cost}</small>
            </button>)}</div>
          <div className="ef-aid-forecast">
            <p>{delivery != null
              ? <>Expected delivery of <strong>{delivery} {kit === "vehicles" ? "armoured vehicles" : "air defence systems"}</strong> to national stocks when crews are ready.</>
              : <>{effects[kit]} {["vehicles","airDefence"].includes(kit) && <>This country receives a temporary bonus because it does not track this equipment.</>} {!["airDefence","aircraft"].includes(kit) && <>Isolated formations receive no bonus.</>}</>}</p>
            <div><span>Arrival <b>{format(schedule.arrival)}</b></span><span>Ready <b>{format(schedule.ready)}</b></span></div>
          </div>
          <div className="ef-aid-heading"><span>Contributing equipment does not enter you into the war.</span>
            <button type="button" className="ef-aid-send" disabled={busy || locked || !recipient || funded || resources<cost} onClick={send}>Fund shipment · {cost}</button>
          </div>
          {(sent || funded) ? <p role="status">Shipment funded. One contribution per country per day.</p> :
            resources<cost && <p role="status">Insufficient military reserves.</p>}
        </>}
        {!options.length && <p>No eligible allied or neutral recipients have an active front.</p>}
        {error && <p role="alert">{error}</p>}
        {!!orders.length && <div className="ef-aid-history"><h3>Recent shipments</h3>
          {orders.slice(-12).reverse().map(o=>{
            const state=aidPhase(o,game.gameDate);
            const phase=counted(o) && state==="expired" ? "ready" : state;
            const {ready,end}=aidSchedule(o);
            return <div key={JSON.stringify(o)}>
              <div><strong>{labels[o.kit]}</strong> · <span data-no-translate>{o.recipient===game.country?o.donor:o.recipient}</span>
                <small>{o.recipient===game.country?<>Incoming</>:<>Outgoing</>} · <span data-no-translate>{o.front}</span></small></div>
              <div>{phases[phase]}<small>{phase==="ready" && end && !counted(o)?<>Until {format(end)}</>:<>Ready {format(ready)}</>}</small></div>
            </div>;
          })}
        </div>}
      </section>
    </div>
  </dialog>,document.body);
}

export function MilitaryAid({world,game,locked=false,counterpart="",conversation=false}) {
  const [open,setOpen] = useState(false);
  const country = game?.country;
  const options = useMemo(()=>aidDestinations(world,country).filter(o=>!counterpart || lower(o.recipient)===lower(counterpart)), [world,country,counterpart]);
  const orders = useMemo(()=>(world?.militaryAid||[]).filter(o=>{
    const incoming = lower(o.recipient)===lower(country);
    return (incoming || lower(o.donor)===lower(country)) && (!counterpart || lower(incoming?o.donor:o.recipient)===lower(counterpart))
      && aidPhase(o,game?.gameDate)!=="future";
  }),[world,country,counterpart,game?.gameDate]);
  if (!world || !country || !game.gameDate || inSharedGame() || (!orders.length && !options.length)) return null;
  const campaignId = getLibraryState()?.activeGameId;
  return <>
    <button type="button" className={"ef-aid-open oh-tap"+(conversation?" ef-aid-chat":"")} onClick={()=>setOpen(true)}>
      <WarIcon name="box" size="1.15em"/>Military assistance
      {orders.length>0 && <span>{orders.length}</span>}
    </button>
    {open && <AidDialog key={campaignId+country} {...{game,world,options,orders,locked,campaignId}} close={()=>setOpen(false)}/>}
  </>;
}

export function DiplomaticAid({world, player, counterpart, locked}) {
  const game=useRuntimeState("game");
  if (lower(game?.country)!==lower(player)) return null;
  return <MilitaryAid {...{world,game,counterpart,locked}} conversation/>;
}
