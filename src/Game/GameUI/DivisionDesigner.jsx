/*! erafield | Division designer. AGPL-3.0-or-later (see LICENSE). */
import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ARMS, ROLES, SUPPORTS, KITS, availableDesign, campaignDesigns, designList, designTitle,
  editDesign, kitScale, pattern, typeForDesign } from "../../runtime/fronts/divisionDesigns.js";
import { formationPlan } from "../../runtime/fronts/recruitment.js";
import { mayFieldUnitType, unitFigures } from "../../runtime/unitTypes.js";
import { divisionUpkeep } from "../../runtime/militaryModifiers.js";
import "./divisionDesigner.css";

const labels = {
  infantry:"Infantry", armor:"Armour", artillery:"Artillery", garrison:"Garrison",
  line:"Line", breakthrough:"Breakthrough", defensive:"Defensive",
  none:"None", engineers:"Engineers", recon:"Reconnaissance",
  light:"Light", standard:"Standard", reinforced:"Reinforced",
  transport:"Transport", airDefence:"Air defence", armour:"Armour"
};
export function designSummary(row, mobileArm, types) {
  const name = typeForDesign(types,row)?.name ?? (row.base === "armor" ? mobileArm : labels[row.base]);
  return [name, labels[row.specialty], row.support !== "none" && labels[row.support], labels[row.kit ?? "standard"]].filter(Boolean).join(" · ");
}
const values = (items) => items.map(key=><option key={key} value={key}>{labels[key]}</option>);
const standard = base => ({base, specialty:"line", support:"none"});
export function defaultDivision(world,owner) {
  const available = choice => availableDesign(world,choice,owner);
  return designList(world.warSettings?.divisionPatterns).find(available) ?? ARMS.map(standard).find(available) ?? standard("infantry");
}

export function divisionEquipment(settings, owner, design, plan, count = 1) {
  const stock = settings?.groundEquipment?.find(row => row.owner.toLowerCase() === owner?.toLowerCase());
  const needs = stock?.templates?.[["infantry", "armour", "artillery"][plan.kind]];
  return Object.entries(needs ?? {}).map(([kind, cost]) => ({
    kind, label: labels[kind], quantity: Math.ceil(cost * kitScale(design) * count),
  }));
}

export default function DivisionDesigner({world, owner, initial, editor=false, mobileArm, settings, effects, close, save, apply, locked}) {
  const dialog = useRef(null);
  const presetOnly = !editor && settings.presetDivisionsOnly;
  const [saveAtOpen] = useState(()=>save);
  const [library] = useState(()=>editor ? designList(settings.divisionPatterns) : campaignDesigns(world,owner));
  const usable = item => availableDesign(editor ? {...world,warSettings:null} : world,item,owner);
  const presets = editor ? [] : designList(settings.divisionPatterns).filter(usable);
  const [draft,setDraft] = useState(()=>pattern(initial) ?? standard(ARMS.find(base=>
    !world.allowedUnitTypes?.length || world.allowedUnitTypes.includes(base)) ?? "infantry"));
  const [source,select] = useState(()=>{
    const same = value => JSON.stringify(pattern(initial)) === JSON.stringify(value);
    return !presetOnly && library.some(same) ? "item"+library.findIndex(same)
      : presets.some(same) ? "preset"+presets.findIndex(same) : "";
  });
  const [busy,setBusy] = useState(false);
  const [remove,confirm] = useState(false);
  const [error,warn] = useState("");
  useEffect(()=>{
    const node=dialog.current;
    node.showModal();
    return ()=>node.close();
  },[]);
  const original = source.startsWith("item") ? library[Number(source.slice(4))]?.design : null;
  const change = fields => { setDraft({...draft,...fields}); confirm(false); warn(""); };
  const arms = ARMS.filter(base=>!world.allowedUnitTypes?.length || world.allowedUnitTypes.includes(base));
  const types = (world.unitTypes ?? []).filter(type=>arms.includes(type.base) && (editor || mayFieldUnitType(type,owner)));
  const pick = (key) => {
    const row = key.startsWith("item") ? library[Number(key.slice(4))] : key.startsWith("preset") ? presets[Number(key.slice(6))] : null;
    select(key);
    setDraft(row ?? standard(arms[0] ?? "infantry"));
    confirm(false);warn("");
  };
  const plan=formationPlan(draft);
  const figures=unitFigures(types,draft);
  const type=typeForDesign(types,draft,owner);
  const scale=kitScale(draft);
  const needs = divisionEquipment(settings, owner, draft, plan);
  const valid=usable(draft);
  const write = async deleting => {
    if (busy || locked) return;
    try {
      const row = deleting ? null : pattern(draft);
      const next = editDesign(library,original,row);
      setBusy(true);
      await (editor ? save : saveAtOpen)(original,row,library,next);
      if (row && !editor) apply(row);
      else if (!editor && original === initial?.design) apply(defaultDivision(world,owner));
      close();
    } catch (e) { warn(e.message); setBusy(false); }
  };
  const options = (rows,prefix) => rows.map((row,i)=><option data-no-translate key={prefix+i} value={prefix+i}>{row.design}</option>);
  return createPortal(<dialog className="ef-division" ref={dialog} aria-labelledby="ef-division-title"
    onClick={e=>e.stopPropagation()} onPointerDown={e=>e.stopPropagation()} onKeyDown={e=>e.stopPropagation()} onCancel={e=>{e.preventDefault();if(!busy)close();}}>
    <header>
      <div><small>{editor ? "Scenario rules" : "Recruit & deploy"}</small>
        <h2 id="ef-division-title">Division designer</h2></div>
      <button type="button" aria-label="Close designer" disabled={busy} onClick={close}>×</button>
    </header>
    <div className="efd-body">
      <div className="efd-fields">
        <label>Template<select name="designLibrary" value={source} disabled={busy} onChange={event=>pick(event.target.value)}>
          {(!presetOnly || !source) && <option value="">{presetOnly ? "Choose a design" : "New design"}</option>}
          {!presetOnly && library.length>0 && <optgroup label={editor ? "Scenario designs" : "My designs"}>{options(library,"item")}</optgroup>}
          {presets.length>0 && <optgroup label="Scenario designs">{options(presets,"preset")}</optgroup>}
        </select></label>
        {!presetOnly && <label>Design name<input name="designName" maxLength={40} placeholder="e.g. Baltic Guards" value={draft.design ?? ""}
          disabled={busy} onChange={e=>change({design:e.target.value})}/></label>}
        <fieldset disabled={busy || presetOnly}>
          <label>Unit type<select name="designBase" value={draft.unitType ? "type:"+draft.unitType : draft.base}
            onChange={event=>{const key=event.target.value;const t=types.find(t=>"type:"+t.id===key);
              change({base:t?.base ?? key,unitType:t?.id});}}>
            {!valid && !presetOnly && <option disabled value={draft.unitType ? "type:"+draft.unitType : draft.base}>Unavailable</option>}
            {arms.map(key=><option key={key} value={key}>{key==="armor"?mobileArm:labels[key]}</option>)}
            {types.length>0 && <optgroup label="Scenario units">{types.map(t=><option key={t.id} value={"type:"+t.id} data-no-translate>{t.name}</option>)}</optgroup>}
          </select></label>
          <label>Specialisation<select name="designRole" value={draft.specialty} onChange={e=>change({specialty:e.target.value})}>{values(ROLES)}</select></label>
          <label>Support<select name="designSupport" value={draft.support} onChange={e=>change({support:e.target.value})}>{values(SUPPORTS)}</select></label>
          <label>Loadout<select name="designKit" value={draft.kit ?? "standard"} onChange={e=>change({kit:e.target.value})}>{values(KITS)}</select></label>
        </fieldset>
        {presetOnly && <p>This scenario uses fixed division designs.</p>}
      </div>
      <section className="efd-estimate" aria-live="polite">
        <small>Per division</small>
        <h3 data-no-translate>{designTitle(draft.design) || type?.name || (draft.base==="armor" ? mobileArm : labels[draft.base])}</h3>
        <div className="efd-rating">
          <div><strong>{Math.round(plan.attackRating*figures.attack)}</strong>Attack</div>
          <div><strong>{Math.round(plan.defenceRating*figures.toughness)}</strong>Defence</div>
        </div>
        <dl>
          <dt>Training</dt><dd>{plan.days} days</dd>
          <dt>War resources</dt><dd>{plan.reserve}</dd>
          {settings.mechanics.supply && <><dt>Upkeep per 30 days</dt><dd>{Number(divisionUpkeep(plan.monthly, effects).toFixed(2))}</dd></>}
          <dt>Kit vs standard</dt><dd>{scale*100}%</dd>
          {type && <><dt>Movement</dt><dd>{Math.round(figures.speed*100)}%</dd></>}
        </dl>
        <p>A heavier loadout raises attack and defence. It also takes longer to train and costs more to equip.</p>
        {needs.length > 0 && <>
          <small>Equipment at full strength</small>
          <dl>{needs.map(({kind,label,quantity}) => <React.Fragment key={kind}><dt>{label}</dt><dd>{quantity.toLocaleString()}</dd></React.Fragment>)}</dl>
          <p>These are requirements. Shortages affect every formation that needs the same kit.</p>
        </>}
        {editor && !!type?.owners?.length && <p data-no-translate>{type.owners.join(", ")}</p>}
      </section>
    </div>
    {!valid && <p role="alert">Choose an available unit type or template.</p>}
    {error && <p role="alert">{error}</p>}
    <footer>
      {original && <button type="button" className="efd-remove" disabled={busy||locked}
        onClick={()=>remove ? write(true) : confirm(true)}>{remove?"Confirm deletion":"Delete"}</button>}
      {!editor && <button type="button" disabled={!valid||busy||locked} className={presetOnly?"efd-primary":""}
        onClick={()=>{apply(pattern(draft));close();}}>Use design</button>}
      {!presetOnly && <button type="button" className="efd-primary" disabled={busy||locked||!valid||!designTitle(draft.design)}
        onClick={()=>write(false)}>{editor ? "Save template" : "Save & use"}</button>}
    </footer>
  </dialog>,document.body);
}
