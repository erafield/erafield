/*! erafield | Forces at home. AGPL-3.0-or-later (see LICENSE). */
import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { actorStamp } from "../../../server/runtimeActorTransition.js";
import { inSharedGame } from "../../multiplayer/client/sharedGameBridge.js";
import { addGameDays, formatGameDateReadable } from "../../runtime/gameDates.js";
import { DIVISION_NAME_MAX, RECRUIT_BATCH_MAX, divisionName, formationPlan, recruitDraft, trainingOf } from "../../runtime/fronts/recruitment.js";
import { decodeTroops } from "../../runtime/fronts/codec.js";
import { commandTitle, generalsOf } from "../../runtime/fronts/command.js";
import { MAX_TROOPS_PER_SIDE } from "../../runtime/fronts/constants.js";
import { menPerFormation } from "../../runtime/fronts/manpower.js";
import { resourcesOf } from "../../runtime/warResources.js";
import { warSettingsOf } from "../../runtime/warSettings.js";
import { eraOf } from "../../runtime/unitMotion.js";
import { militaryEffects, divisionUpkeep } from "../../runtime/militaryModifiers.js";
import { nationalEquipment } from "../../runtime/nationalEquipment.js";
import DivisionDesigner, { defaultDivision, designSummary, divisionEquipment } from "./DivisionDesigner.jsx";
import { availableDesign, pattern } from "../../runtime/fronts/divisionDesigns.js";
import { unitFigures } from "../../runtime/unitTypes.js";
import { saveFormationDesign, sendRecruitment, sendDivisionName, saveRecruitDraft } from "../../runtime/warRoomWrites.js";
import { fallbackListAnswersGameCalls } from "../AI/providerConfig.js";
import { suggestDivisions } from "../AI/recruitNaming.js";
import { raiseDivision } from "../AI/gameplayLazy.js";
import { isSimulationBusy } from "../AI/simulationStatus.js";
import { scheduleFrontsPrethink } from "../AI/frontPrethink.js";
import { WarIcon } from "./WarAtlasKit.jsx";
import "./warHome.css";

const format = date => formatGameDateReadable(date, "D MMM YYYY") || date;
const context = (game, record, id) => ({
  turnRunning: isSimulationBusy, expectedActor: actorStamp(game), expectedGameId: id || game.id,
  expectedDate: game.gameDate, expectedRecord: record,
});

function RenameDialog({ record, side, index, game, activeGame, locked, close }) {
  const ref = useRef(null);
  const [basis] = useState(() => context(game, record, activeGame?.id));
  const [value, setValue] = useState(record.brief.carry.recruits[side][index].name ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useLayoutEffect(() => {
    const dlg = ref.current;
    dlg.showModal();
    return () => dlg.close();
  }, []);
  const submit = async event => {
    event.preventDefault();
    if (busy || locked || !divisionName(value)) return;
    setBusy(true);
    try {
      await sendDivisionName({ side, index, name: value }, basis);
      scheduleFrontsPrethink();
      close();
    } catch (e) { setError(String(e?.message || e)); }
    finally { setBusy(false); }
  };
  return createPortal(<dialog className="ewh ef-rename-dialog" ref={ref} aria-label="Rename division"
    onCancel={e=>{ e.preventDefault(); close(); }} onClick={e=>{ e.stopPropagation(); if(e.target === ref.current) close(); }}
    onKeyDown={e=>e.stopPropagation()} onPointerDown={e=>e.stopPropagation()}>
    <div className="ewh-page">
      <header><WarIcon name="land" size="1.45em"/><h2>Rename division</h2>
        <button type="button" aria-label="Close" onClick={close}><WarIcon name="close" size="1.15em"/></button></header>
      <form onSubmit={submit}>
        <label>Division name<input value={value} maxLength={DIVISION_NAME_MAX} onChange={event => setValue(event.target.value)} autoFocus/></label>
        {error && <p role="alert">{error}</p>}
        <button type="submit" disabled={busy || locked || !divisionName(value)}>Save name</button>
      </form>
    </div>
  </dialog>,document.body);
}

export function DivisionRename({ record, side, index, game, locked, activeGame }) {
  const [visible, setVisible] = useState(false);
  if (!record?.brief?.carry?.recruits?.[side]?.[index] || inSharedGame() ||
      !["standing","active"].includes(record.status)) return null;
  return <>
    <button type="button" className="ewa-rename" disabled={locked}
      onClick={e=>{ e.stopPropagation();setVisible(true); }}>Rename</button>
    {visible && <RenameDialog {...{ record, side, index, game, activeGame, locked }} close={()=>setVisible(false)}/>}
  </>;
}

export function HomeRecruitment({ world, game, record, locked, shared, setBusy, aid,
  musterPoint, pickingMuster, onMusterPick, onMusterClear }) {
  const home = world.battlefields?.find(row => row.home && row.status === "standing" && row.sides[0][0] === game.country);
  const pending = recruitDraft(home?.brief?.carry?.recruitDraft);
  const [design,setDesign] = useState(()=>pattern(pending) ?? defaultDivision(world,game.country));
  const [designing,openDesigner] = useState(false);
  const {base,specialty,support} = design;
  const usable = availableDesign(world,design,game.country);
  const figures = unitFigures(world.unitTypes,design);
  const [name, setName] = useState(pending?.name ?? "");
  const [names, setNames] = useState(pending?.names ?? []);
  const [number, setNumber] = useState(String(pending?.count ?? 1));
  const [army, setArmy] = useState(pending?.command != null ? String(pending.command) : "");
  const [savedPoint, setSavedPoint] = useState(pending?.point);
  const [message, setMessage] = useState("");
  const [status, setStatus] = useState("");
  const [naming, setNaming] = useState(false);
  const request = useRef(null);
  useEffect(() => () => request.current?.abort(), []);
  const point = musterPoint ?? savedPoint;
  const count = Number(number);
  const valid = Number.isInteger(count) && count > 0 && count <= RECRUIT_BATCH_MAX;
  const armies = generalsOf(home, 0, { member: game.country })
    .filter(row => row.command !== home.brief?.carry?.reserveCommands?.[0]);
  const selected = armies.find(row => String(row.command) === army) ?? armies[0];
  const choice = { ...design, name, ...(point ? { point } : {}), ...(selected ? { command: selected.command } : {}) };
  const plan = formationPlan(choice);
  const settings = warSettingsOf(world);
  const era = eraOf(game.gameDate, settings.era);
  const mobileArm = era >= 2 ? "Armour" : "Cavalry";
  const reserves = resourcesOf(world.warResources, game.country);
  const slots = home ? decodeTroops(home.troops[0]).length : 0;
  const possible = Math.min(MAX_TROOPS_PER_SIDE - slots, Math.floor(reserves / plan.reserve));
  const funded = valid && usable ? Math.min(count, Math.max(0, possible)) : 0;
  const effects = militaryEffects(world, game.country, game.gameDate, game.startDate);
  const kit = valid ? divisionEquipment(settings, game.country, choice, plan, count) : [];
  const inventory = kit.length ? nationalEquipment(world, {country: game.country, date: game.gameDate, startDate: game.startDate, round: game.round}) : null;
  const remaining = valid ? count - funded : 0;
  const ready = addGameDays(game.gameDate, plan.days);
  const manpower = settings.menPerCounter || menPerFormation(era);
  const offline = !fallbackListAnswersGameCalls();
  const arm = base === "artillery" ? "Artillery" : base === "garrison" ? "Garrison" : base === "infantry" ? "Infantry" : mobileArm;
  const localNames = () => Array.from({length: count}, (_, i) =>
    (slots + i + 1) + ". " + (specialty === "breakthrough" ? "Breakthrough " : "") + arm + " Division");
  const disabled = locked || shared || naming;
  const clearPoint = () => { setSavedPoint(undefined); onMusterClear?.(); };
  const generate = async () => {
    if (!valid || disabled || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setNaming(true);
    setStatus("");
    setMessage("");
    let suggestions = [];
    try {
      if (!offline) suggestions = await suggestDivisions({ country: game.country, date: game.gameDate,
        template: arm, specialty, support, first: slots + 1, count }, controller.signal);
    } catch {
      // Suggestions have no authority over the roster. A failed model call leaves manual naming available.
    } finally {
      if (!controller.signal.aborted) {
        if (!suggestions.length && !offline) setStatus("The model gave no usable names. Local suggestions are shown.");
        const list = suggestions.length ? suggestions : localNames();
        setNames(list);
        setName(list.length === 1 ? list[0] : "");
        setNaming(false);
        request.current = null;
      }
    }
  };
  const commit = async action => {
    if (disabled || (action === "raise" && !funded)) return;
    setBusy(true);
    setMessage(""); setStatus("");
    try {
      if (action === "raise") {
        await sendRecruitment({ ...choice, count: funded, pending: remaining, names }, {
          ...context(game, record), expectedHome: home ?? null, raise: raiseDivision });
        scheduleFrontsPrethink();
        setNumber(String(remaining || 1));
        setNames(names.slice(funded));
        if (!remaining) {setName("");clearPoint();}
        setStatus(remaining ? "Training started. Review the remaining draft before funding it." : "Training started.");
      } else {
        await saveRecruitDraft(action === "clear" ? null : { ...choice, count, names }, context(game, home));
        if (action === "clear") {setNumber("1");setName("");setNames([]);clearPoint();}
        setStatus(action === "clear" ? "Draft discarded." : "Draft saved. No resources spent.");
      }
    } catch (error) {
      setMessage(String(error?.message || error));
    } finally { setBusy(false); }
  };
  const batches = new Map();
  if (home && (!record || record.home)) {
    for (const recruit of home.brief?.carry?.recruits?.[0] ?? []) {
      if (!recruit || !formationPlan(recruit)) continue;
      const training = trainingOf(recruit, game.gameDate);
      if (!training.days) continue;
      const batch = batches.get(training.ready) ?? { ...training, n: 0 };
      batch.n++;
      batches.set(training.ready, batch);
    }
  }
  return <>
    {(!home || record?.home) && <section className="ewa-home">
      {batches.size > 0 && <div className="ewa-home-training">
        <strong>In training</strong>
        {[...batches.values()].sort((a,b) => a.days-b.days).map(batch => <div key={batch.ready}>
          <span>{batch.n === 1 ? <>1 division</> : <>{batch.n} divisions</>}</span>
          <span>{format(batch.ready)}</span>
        </div>)}
        <small>Assigned divisions march to their line after training.</small>
      </div>}
      <details open={!record || Boolean(pending)}>
        <summary>Recruit &amp; deploy{pending && <> · Draft {pending.count}</>}</summary>
        <fieldset disabled={disabled}>
          <div className="ewa-home-stat"><span>War resources</span><strong>{Number(reserves.toFixed(1))} / 100</strong></div>
          <button type="button" className="efd-launch" aria-label="Division designer" onClick={()=>openDesigner(true)}>
            <span><strong data-no-translate={design.design ? "" : undefined}>{design.design || "Division designer"}</strong>
              <small>{usable ? designSummary(design,mobileArm,world.unitTypes) : "Choose another design"}</small></span>
            <b aria-hidden="true">›</b>
          </button>
          {designing && <DivisionDesigner {...{world,settings,mobileArm,effects}} locked={disabled} owner={game.country}
            initial={design} close={()=>openDesigner(false)} apply={row=>{setDesign(row);setNames([]);setMessage("");setStatus("");}}
            save={(original,row,items)=>saveFormationDesign(original,row,items,context(game,home))}/>}
          {armies.length > 0 && <label>Army<select value={String(selected.command)} onChange={e => setArmy(e.target.value)}>
            {armies.map(row => <option data-no-translate key={row.command} value={row.command}>{row.army || commandTitle(row.command)}</option>)}
          </select></label>}
          <label>Divisions<input name="divisionCount" type="number" min={1} max={RECRUIT_BATCH_MAX} value={number}
            onChange={e => { setNumber(e.target.value); setNames([]); }}/></label>
          <label>{count > 1 ? <>Shared name</> : <>Division name</>}
            <input name="divisionName" type="text" maxLength={DIVISION_NAME_MAX} value={name}
              placeholder={count > 1 ? "Number automatically" : "Optional"}
              onChange={e => { setName(e.target.value); setNames([]); }}/></label>
          <button type="button" className="ewa-home-suggest" disabled={!valid} onClick={generate}>
            {naming ? <>Choosing names…</> : offline ? <>Suggest local names</> : <>Suggest AI names</>}
          </button>
          {names.length > 1 && <div className="ewa-name-list" data-no-translate>{names.map((entry,i)=><div key={i}>{entry}</div>)}</div>}
          <div className="ewa-home-stat">
            <span>{point ? <span data-no-translate>{point[1].toFixed(2)}°, {point[0].toFixed(2)}°</span> : <>Home cities</>}</span>
            <button type="button" className="ewa-muster" aria-pressed={pickingMuster || false} onClick={onMusterPick}>
              {pickingMuster ? <>Cancel</> : <>Choose on map</>}</button>
            {point && !pickingMuster && <button type="button" onClick={clearPoint}>Reset</button>}
          </div>
          {pickingMuster && <p>Choose a training site on your land. Green shading shows home territory.</p>}
          {!usable ? <p>This design is unavailable in this scenario.</p> : valid ? <div className="ewa-home-forecast">
            <div><strong>Training</strong><span>{plan.days} days · {format(ready)}</span></div>
            <div><span>Personnel estimate</span><span>{(count * manpower).toLocaleString()}</span></div>
            <div><span>Recruitment cost</span><span>{count * plan.reserve} war resources</span></div>
            {settings.mechanics.supply && <div><span>Current upkeep</span><span>{Number(divisionUpkeep(count * plan.monthly, effects).toFixed(2))} per 30 days</span></div>}
            {kit.length > 0 && <>
              <div><strong>Equipment needed</strong><span>At full strength</span></div>
              {kit.map(({kind, label, quantity}) => {
                const row = inventory?.rows.find(r => r.kind === kind);
                const spares = row?.stock;
                return <div key={kind}><span>{label}</span><span>{quantity.toLocaleString()}
                  {spares != null && <> · {spares.toLocaleString()} spare</>}</span></div>;
              })}
              {inventory?.stage === "opening" && <p>Opening stocks include equipment for existing troops. Spares are counted after issue.</p>}
              {kit.some(({kind, quantity}) => inventory?.rows.find(r=>r.kind===kind)?.stock < quantity) &&
                <p>Spare equipment falls short. You can start training, but shortages reduce combat effectiveness.</p>}
            </>}
            <div><span>Trained strength</span><span>Attack {Math.round(plan.attackRating*figures.attack)} · Defence {Math.round(plan.defenceRating*figures.toughness)}</span></div>
            {!!remaining && <p>Can fund {funded} now. {remaining} will remain in draft until you fund them.</p>}
          </div> : <p>Choose between 1 and 60 divisions.</p>}
          <button type="button" className="ewa-raise" disabled={!funded || pickingMuster} onClick={()=>commit("raise")}>
            {funded === 1 ? <>Raise division</> : <>Raise {funded} divisions</>}
          </button>
          {home && <div className="ewa-home-drafts">
            <button type="button" disabled={!valid || !usable || pickingMuster} onClick={()=>commit("save")}>Save draft</button>
            {pending && <button type="button" onClick={()=>commit("clear")}>Discard draft</button>}
          </div>}
        </fieldset>
        {shared && <p>Recruitment is available in local campaigns.</p>}
      </details>
      {message && <p role="alert">{message}</p>}
      {status && <p role="status">{status}</p>}
    </section>}
    {aid}
  </>;
}
