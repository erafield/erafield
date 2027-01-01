/*! Open Historia — Forces panel © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
import React, { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  subscribeUnits,
  getUnitOwnershipView,
  getUnitOwnerCode,
  getUnitOwnerKey,
  getUnitById,
  getUnitOrder,
  unitAdminContextKey,
  unitAdminReadOnly,
  captureUnitAdminTarget,
  unitAdminTargetCurrent,
  reloadUnitAdminView,
  pendingPlayerFormation,
  warRoomManaged,
  unitReadyOn,
  getAllowedUnitTypes,
  getInteractionMode,
  setInteractionMode,
  clearInteractionMode,
  getUnitTypeOf,
  getUnitTypes,
  updateUnitAdmin,
  UNIT_NOT_SAVED,
} from "../Map/unitsController.js";
import { UNIT_STATUSES, UNIT_TYPES } from "../../runtime/gameState.js";
import { OWN_TYPE, projectForceRegistry, forceOwners, formationDraft, formationDraftDirty, formationTypeChoices, prepareFormationRepair } from "./forceRegistry.js";
import { uiString } from "../../runtime/translator.js";
import { activeWars } from "../../runtime/gameFeatures.js";
import { WING_RESERVE, WING_TRAINING_DAYS } from "../../runtime/fronts/airReadiness.js";
import { formationPlan } from "../../runtime/fronts/recruitment.js";
import { FLEET_RESERVE, FITTING_OUT_DAYS } from "../../runtime/naval/fleetRegistry.js";
import { PRIVATE_BUILD } from "../../runtime/privateBuild.js";
import WorldForceManager from "./WorldForceManager.jsx";
import AdminFormationPanel from "./AdminFormationPanel.jsx";
import { ensurePolityNames, polityDisplayName, subscribePolityNames } from "../../runtime/polityNames.js";
import { SAFE_TOP, useTouchPrimary } from "../../runtime/mobileUi.js";
import { useIsMobile } from "../../runtime/useIsMobile.js";
import { useBackToClose } from "../../runtime/backToClose.js";
import { TURN_RUNNING_NOTE, isSimulationBusy } from "../AI/simulationStatus.js";
import { useTurnRunning } from "./useTurnRunning.js";

const TYPE_LABEL = {
  infantry: "Infantry",
  armor: "Armor",
  air: "Air",
  naval: "Naval",
  artillery: "Artillery",
  garrison: "Garrison",
};
const TYPE_GLYPH = {
  infantry: "🛡",
  armor: "⚙",
  air: "✈",
  naval: "⚓",
  artillery: "💥",
  garrison: "🏰",
};

// Strength is a percentage of the formation's established strength, so the bands
// are readable: near full, worn down, or a shell of itself.
export const strengthColor = (strength) =>
  strength > 60 ? "#4ade80" : strength > 25 ? "#fbbf24" : "#f87171";

// Intent, in the player's language rather than the schema's. Shared with the unit
// popup (Selection/Units.jsx), which imports it from here — the two must not
// disagree about what "massing" is called.
export const POSTURE_LABEL = {
  holding: "Holding position",
  massing: "Massing",
  patrol: "Patrolling",
  transit: "In transit",
  exercise: "On exercise",
  blockade: "Blockading",
  withdrawing: "Withdrawing",
  assaulting: "Assaulting",
};

const MODE_HINT = {
  deploy: "Click the map to place your unit",
  "admin-place": "Click the map to move this unit",
  "admin-create": "Click the map to preview a formation position",
  "structure-place": "Click the map where this structure really is",
};
// The same instruction where there is no mouse to click with.
const TOUCH_MODE_HINT = {
  deploy: "Tap the map to place your unit",
  "admin-place": "Tap the map to move this unit",
  "admin-create": "Tap the map to preview a formation position",
  "structure-place": "Tap the map where this structure really is",
};

const STATUS_LABEL = {
  idle: "Idle",
  moving: "Moving",
  engaged: "Engaged",
  defeated: "Defeated",
  pending: "Pending",
};

const surface = {
  backgroundColor: "rgba(24, 24, 27, 0.92)",
  backdropFilter: "blur(6px)",
  WebkitBackdropFilter: "blur(6px)",
  border: "1px solid var(--oh-ui-line, rgba(255,255,255,0.12))",
  borderRadius: "12px",
  color: "var(--oh-ui-text, white)",
  fontFamily: "sans-serif",
  boxShadow: "0 8px 32px rgba(0,0,0,0.4)",
};

// What the row says a formation is doing: its posture — the AI's statement of
// intent, which the engine acts on — falling back to the lifecycle status.
//
// The label is the player's word for it, not the schema's token — "Holding
// position", not "holding" — matching the unit popup, which reads POSTURE_LABEL
// from here.
const unitActivity = (unit) => {
  const ready=unitReadyOn(unit);
  if (ready) return uiString("Ready on {{date}}",{date:ready});
  return POSTURE_LABEL[unit.posture] || unit.posture || STATUS_LABEL[unit.status] || unit.status;
};

// What the row and the unit card call a unit's kind, and the mark they show it with: one of the scenario's own unit
// types by its name and icon (runtime/unitTypes.js), every other unit by its kind. Shared with the unit popup
// (Selection/Units.jsx), so the two never call one formation two things.
export const unitKindLabel = (unit) => getUnitTypeOf(unit)?.name || (TYPE_LABEL[unit?.type] ?? unit?.type);
export const unitKindGlyph = (unit) => getUnitTypeOf(unit)?.icon || (TYPE_GLYPH[unit?.type] ?? "🛡");

const UnitRow = ({ unit, selected, onClick }) => (
  <button
    type="button"
    className="oh-tap-row ef-force-row"
    aria-pressed={selected}
    onClick={onClick}
    style={{
      display: "flex",
      alignItems: "center",
      gap: "8px",
      flex: 1,
      minWidth: 0,
      background: "var(--oh-ui-overlay-card, rgba(255,255,255,0.04))",
      border: "1px solid var(--oh-ui-line, rgba(255,255,255,0.08))",
      borderRadius: "8px",
      padding: "6px 8px",
      cursor: "pointer",
      color: "var(--oh-ui-text, white)",
      textAlign: "left",
      opacity: 1,
    }}
  >
    <span style={{ fontSize: "1.1rem", lineHeight: 1 }}>{unitKindGlyph(unit)}</span>
    <div style={{ minWidth: 0, flex: 1 }}>
      <div data-no-translate="" style={{ fontSize: "12px", fontWeight: 600, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
        {unit.name}
      </div>
      <div style={{ fontSize: "10px", color: "var(--oh-ui-muted, rgba(255,255,255,0.55))" }}>
        {unitKindLabel(unit)} · {polityDisplayName(getUnitOwnerCode(unit)||unit.ownerCode)} · {unitActivity(unit)}
      </div>
    </div>
    <span style={{ fontSize: "12px", fontWeight: 700, color: strengthColor(unit.strength) }}>
      {unit.strength}%
    </span>
  </button>
);

const fieldStyle = {
  width: "100%",
  boxSizing: "border-box",
  background: "var(--oh-ui-overlay-strong, rgba(0,0,0,0.3))",
  color: "var(--oh-ui-text, white)",
  border: "1px solid var(--oh-ui-line, rgba(255,255,255,0.15))",
  borderRadius: "6px",
  padding: "4px",
  fontSize: "12px",
};
const smallButtonStyle = {
  background: "var(--oh-ui-overlay-card, rgba(255,255,255,0.08))",
  border: "1px solid var(--oh-ui-line, rgba(255,255,255,0.15))",
  borderRadius: "6px",
  color: "var(--oh-ui-text, white)",
  cursor: "pointer",
  fontSize: "11px",
  padding: "4px 8px",
};

// The editor is a draft over the selected canonical unit. Native repairs
// retain the same existing fields and the same authoritative mutation seam.
const UnitEditor = ({ unit, draft, setDraft, allowedTypes, disabled, stale, saving, dirty, savedNotice, error, onSave, onPlace, onReload, onClose }) => {
  const choices=formationTypeChoices(unit,getUnitTypes(),allowedTypes,getUnitOwnerCode(unit),activeWars().battlefields);
  const field=(key,value)=>setDraft({...draft,[key]:value});
  return (
    <div className="ef-force-editor">
      {stale && <p role="alert">The selected formation changed. Reload the inspector before editing.</p>}
      <fieldset disabled={disabled || stale || saving} className="ef-force-fields">
        <label>Unit name<input className="oh-tap-row" type="text" value={draft.name} aria-label="Unit name" onChange={e=>field("name",e.target.value)} style={fieldStyle}/></label>
        <div className="ef-force-field-grid">
          <label>Unit type<select className="oh-tap-row" value={draft.type} aria-label="Unit type" onChange={e=>field("type",e.target.value)} style={fieldStyle}>
            {choices.base.map(entry=><option key={entry} value={entry}>{TYPE_LABEL[entry]??entry}</option>)}
            {choices.custom.length>0&&<optgroup label={uiString("Unit types")}>{choices.custom.map(entry=><option key={entry.id} value={OWN_TYPE+entry.id} data-no-translate="">{entry.icon?entry.icon+" "+entry.name:entry.name}</option>)}</optgroup>}
          </select></label>
          <label>Strength (%)<input className="oh-tap-row" type="number" min={0} max={100} step={1} value={draft.strength} aria-label="Strength" title="Strength, as a percentage of the formation's established strength" onChange={e=>field("strength",e.target.value)} style={fieldStyle}/></label>
        </div>
        <label>Unit status<select className="oh-tap-row" value={draft.status} aria-label="Unit status" onChange={e=>field("status",e.target.value)} style={fieldStyle}>
          {UNIT_STATUSES.filter(entry=>entry!=="pending"||unit.status==="pending").map(entry=><option key={entry} value={entry}>{STATUS_LABEL[entry]??entry}</option>)}
        </select></label>
        <label>Note (optional)<textarea className="oh-tap-row" value={draft.note} aria-label="Note" onChange={e=>field("note",e.target.value)} style={{...fieldStyle,minHeight:"3.6rem",resize:"vertical"}}/></label>
      </fieldset>
      {error && <div role="alert" className="ef-force-error" data-no-translate="">{error}</div>}
      {savedNotice&&!error&&<div role="status" className="ef-force-hint">Saved</div>}
      <div className="ef-force-editor-actions">
        <button type="button" className="oh-tap-row" onClick={onSave} disabled={disabled||stale||saving||!dirty} style={{...smallButtonStyle,flex:1,fontWeight:700}}>{saving?"Saving.":"Save"}</button>
        <button type="button" className="oh-tap-row" onClick={onPlace} disabled={disabled||stale||saving||dirty} style={{...smallButtonStyle,flex:1}}>Relocate on map</button>
        <button type="button" className="oh-tap-row" onClick={onReload} disabled={disabled||saving} style={smallButtonStyle}>Reload inspector</button>
        <button type="button" className="oh-tap-row" onClick={onClose} disabled={saving} style={smallButtonStyle}>Close</button>
      </div>
      <p className="ef-force-hint">Repair saves affect the existing formation directly, not the player order queue. Relocation saves the selected position immediately; it is not a movement order. Save or discard draft edits before relocating.</p>
    </div>
  );
};

const FormationDetails = ({ unit, mine, onFocus }) => {
  const standing=getUnitOrder(unit.id),kind=getUnitTypeOf(unit);
  const row=(label,value,raw=false)=><div className="ef-force-detail" key={label}><dt>{uiString(label)}</dt><dd data-no-translate={raw?"":undefined}>{value==null||value===""?uiString("Not recorded"):value}</dd></div>;
  return <section className="ef-force-dossier" aria-label="Formation details">
    <div className="ef-force-inspector-heading"><span aria-hidden="true">{unitKindGlyph(unit)}</span><div><h3 data-no-translate="">{unit.name}</h3><p data-no-translate="">{polityDisplayName(getUnitOwnerCode(unit)||unit.ownerCode)} · {unitKindLabel(unit)}</p></div></div>
    <div className="ef-force-strength"><span>Established strength</span><strong style={{color:strengthColor(unit.strength)}}>{unit.strength}%</strong></div>
    <div className="ef-force-meter" role="meter" aria-label="Strength" aria-valuemin={0} aria-valuemax={100} aria-valuenow={unit.strength}><div style={{width:Math.max(0,Math.min(100,unit.strength))+"%",background:strengthColor(unit.strength)}}/></div>
    <dl className="ef-force-details">
      {row("Ownership",mine?uiString("Your unit"):uiString("Other force"))}
      {row("Unit status",STATUS_LABEL[unit.status]??unit.status)}
      {activeWars().battlefields && unit.committedTo && row("Command",unit.committedTo,true)}
      {activeWars().battlefields && unit.frontService?.personnel && row("Personnel at full strength",unit.frontService.personnel.toLocaleString())}
      {unitReadyOn(unit) && row("Ready on",unitReadyOn(unit))}
      {row("Posture",unit.posture?POSTURE_LABEL[unit.posture]??unit.posture:"")}
      {row("Composition",unit.composition,true)}
      {row("Standing order",standing?.kind,true)}
      {row("Scenario unit type",kind?.name,true)}
      {row("Formation ID",unit.id,true)}
      {row("Coordinates",Number.isFinite(unit.lng)&&Number.isFinite(unit.lat)?unit.lng.toFixed(4)+", "+unit.lat.toFixed(4):"",true)}
      {row("Note",unit.note,true)}
    </dl>
    <button type="button" className="oh-tap-row" style={smallButtonStyle} onClick={onFocus}>Focus on map</button>
  </section>;
};

// Controlled panel: the launcher button lives in the bottom toolbar (chat.jsx
// Toolbar) alongside Chat and Actions; main.jsx owns the open state.
export const ForcesPanel = ({ mapRef, open = false, embeddedHost = null }) => {
  const [ownership,setUnitOwnership] = useState(getUnitOwnershipView);
  const {myUnits,otherUnits}=ownership;
  const [mode, setMode] = useState(getInteractionMode());
  const [allowedTypes, setAllowedTypes] = useState(getAllowedUnitTypes());
  const [deployType, setDeployType] = useState("infantry");
  const [deployStrength, setDeployStrength] = useState(100);
  const [deployComposition, setDeployComposition] = useState("");
  const [deployName, setDeployName] = useState("");
  const [deployError,setDeployError]=useState("");
  const [filters,setFilters]=useState({query:"",ownership:"all",owner:"",type:"",status:""});
  const [selection,setSelection]=useState(null);
  const [saving,setSaving]=useState(false);
  const [error,setError]=useState("");
  const [savedNotice,setSavedNotice]=useState(false);
  const savingRef=useRef(false);
  const isMobile = useIsMobile();
  const isTouch = useTouchPrimary();
  // The workspace hosts both the deploy form and the scrollable unit list.
  // A unit placed while a turn runs would be gone when it lands
  // (unitsController.js), so placing waits for it.
  const turnRunning = useTurnRunning(open);

  useEffect(() => {
    const unsubscribe = subscribeUnits(() => {
      setUnitOwnership(getUnitOwnershipView());
      setMode(getInteractionMode());
      setAllowedTypes(getAllowedUnitTypes());
    });
    return unsubscribe;
  }, []);

  useEffect(()=>{
    const changed=()=>{
      setSelection(null);setFilters({query:"",ownership:"all",owner:"",type:"",status:""});
      setDeployType("infantry");setDeployStrength(100);setDeployName("");setDeployComposition("");setDeployError("");
      setError("");setSavedNotice(false);
    };
    window.addEventListener("oh:active-game-changed",changed);
    return ()=>window.removeEventListener("oh:active-game-changed",changed);
  },[]);

  // A placement waiting for its tap on the map is the thing on top: on a phone,
  // Back cancels it, as the banner's Cancel does.
  useBackToClose(mode.kind !== "idle", clearInteractionMode);

  // Owner codes render as full names; re-render once the lookup is warm and
  // whenever a world write changes them.
  const [, setNamesEpoch] = useState(0);
  useEffect(() => {
    const bump = () => setNamesEpoch((epoch) => epoch + 1);
    const unsubscribe = subscribePolityNames(bump);
    ensurePolityNames().then(bump).catch(() => {});
    return unsubscribe;
  }, []);

  // Null is unrestricted; an empty effective list is not. A scenario that
  // admits no formation types must not receive the unrestricted choices.
  const availableTypes = Array.isArray(allowedTypes)?UNIT_TYPES.filter(type=>allowedTypes.includes(type)):UNIT_TYPES;
  const selectedDeployType=availableTypes.includes(deployType)?deployType:availableTypes[0]??"";
  const context=unitAdminContextKey(),readOnly=unitAdminReadOnly();
  const selected=selection?.context===context?selection:null;
  const selectedRows=selected?[...myUnits,...otherUnits].filter(unit=>unit.id===selected.unit.id):[];
  const live=selectedRows.length===1?selectedRows[0]:null;
  const dirty=Boolean(selected&&formationDraftDirty(selected.unit,selected.draft));
  const stale=Boolean(selected?.target&&!unitAdminTargetCurrent(selected.target));
  const labels={ownerKey:getUnitOwnerKey,owner:unit=>polityDisplayName(getUnitOwnerCode(unit)||unit.ownerCode),kind:unitKindLabel,activity:unitActivity};
  const owners=forceOwners(ownership,labels);
  const activeFilters={...filters,owner:owners.some(owner=>owner.key===filters.owner)?filters.owner:"",type:UNIT_TYPES.includes(filters.type)||getUnitTypes().some(type=>OWN_TYPE+type.id===filters.type)?filters.type:""};
  const registry=projectForceRegistry(ownership,activeFilters,labels);
  const setFilter=(key,value)=>setFilters(current=>({...current,[key]:value}));

  const flyTo = useCallback(
    (unit) => {
      if(!Number.isFinite(unit?.lng)||!Number.isFinite(unit?.lat))return;
      const map = mapRef?.current?.getMap?.() ?? mapRef?.current;
      map?.flyTo?.({ center: [unit.lng, unit.lat], zoom: Math.max(map.getZoom?.() ?? 4, 4.5) });
    },
    [mapRef],
  );

  const automatic=activeWars().battlefields;
  const recruit=automatic && formationPlan({base:selectedDeployType,specialty:"line",support:"none"});
  const commission=automatic && selectedDeployType==="naval";
  const wing=automatic && selectedDeployType==="air";
  const startDeploy = () => {
    if (turnRunning||isSimulationBusy()||readOnly||savingRef.current||!selectedDeployType) return;
    const strength=automatic?100:Number(deployStrength);
    if(!automatic&&(!String(deployStrength).trim()||!Number.isInteger(strength)||strength<1||strength>100)){setDeployError("Enter a whole strength percentage from 1 to 100.");return;}
    setDeployError("");
    const name=deployName.trim()||TYPE_LABEL[selectedDeployType]+" "+(myUnits.length+1);
    setInteractionMode({kind: "deploy",params:{type:selectedDeployType,strength,name,composition:deployComposition.trim()}});
  };
  const discardDraft=()=>!dirty||window.confirm(uiString("Discard unsaved formation edits?"));
  const selectUnit=unit=>{
    if(savingRef.current)return false;
    if(selected?.unit.id===unit.id && live===unit)return true;
    if(!discardDraft())return false;
    setSelection({context,unit,target:captureUnitAdminTarget(unit),draft:formationDraft(unit)});
    setError("");setSavedNotice(false);return true;
  };
  const closeSelection=()=>{if(!savingRef.current&&discardDraft()){setSelection(null);setError("");setSavedNotice(false);}};
  const changeDraft=draft=>{setSelection(current=>current?.context===context?{...current,draft}:current);setSavedNotice(false);setError("");};
  const saveSelection=async()=>{
    if(savingRef.current||turnRunning||isSimulationBusy()||!selected?.target||!unitAdminTargetCurrent(selected.target))return;
    savingRef.current=true;setSaving(true);setError("");setSavedNotice(false);
    try{
      const patch=prepareFormationRepair(selected.unit,selected.draft,getUnitTypes(),allowedTypes,UNIT_STATUSES,getUnitOwnerCode(selected.unit));
      const saved=await updateUnitAdmin(selected.unit.id,patch,selected.target);
      if(!saved)throw new Error(UNIT_NOT_SAVED+" Reload the inspector if the formation changed.");
      if(context!==unitAdminContextKey())return;
      setSelection({context,unit:saved,target:captureUnitAdminTarget(saved),draft:formationDraft(saved)});
      setSavedNotice(true);
    }catch(failure){if(context===unitAdminContextKey())setError(String(failure?.message||UNIT_NOT_SAVED));}
    finally{savingRef.current=false;setSaving(false);}
  };
  const reloadSelection=async()=>{
    if(savingRef.current||turnRunning||!selected||!discardDraft())return;
    savingRef.current=true;setSaving(true);setError("");setSavedNotice(false);
    try{
      if(!await reloadUnitAdminView())throw new Error("The formation registry could not be reloaded.");
      if(context!==unitAdminContextKey())return;
      const unit=getUnitById(selected.unit.id);
      if(!unit){setSelection(null);setError("The selected formation no longer exists.");return;}
      setSelection({context,unit,target:captureUnitAdminTarget(unit),draft:formationDraft(unit)});
    }catch(failure){if(context===unitAdminContextKey())setError(String(failure?.message||UNIT_NOT_SAVED));}
    finally{savingRef.current=false;setSaving(false);}
  };
  const relocate=()=>{
    if(savingRef.current||turnRunning||isSimulationBusy()||dirty||!selected?.target||!unitAdminTargetCurrent(selected.target))return;
    setError("");setSavedNotice(false);setInteractionMode({kind:"admin-place",unitId:selected.unit.id,target:selected.target});
  };
  const deployment=(
    <div style={{ background: "var(--oh-ui-overlay-card, rgba(255,255,255,0.05))", borderRadius: "8px", padding: "8px", marginBottom: "10px" }}>
            <div style={{ fontSize: "11px", color: "var(--oh-ui-muted, rgba(255,255,255,0.6))", marginBottom: "6px" }}>{automatic ? "Recruit and deploy" : PRIVATE_BUILD ? "Request a deployment" : "Deploy a unit"}</div>
            <div style={{ display: "flex", gap: "5px", marginBottom: "6px" }}>
              <select
                className="oh-tap-row"
                value={selectedDeployType}
                aria-label="Deployment unit type"
                disabled={turnRunning||readOnly||!availableTypes.length}
                onChange={(e) => setDeployType(e.target.value)}
                style={{ flex: 1, background: "var(--oh-ui-overlay-strong, rgba(0,0,0,0.3))", color: "var(--oh-ui-text, white)", border: "1px solid var(--oh-ui-line, rgba(255,255,255,0.15))", borderRadius: "6px", padding: "4px", fontSize: "12px" }}
              >
                {availableTypes.map((t) => (
                  <option key={t} value={t} style={{ color: "black" }}>
                    {TYPE_LABEL[t] ?? t}
                  </option>
                ))}
              </select>
              {!automatic&&<input
                type="number"
                className="oh-tap-row"
                min={1}
                max={100}
                value={deployStrength}
                aria-label="Deployment strength"
                disabled={turnRunning||readOnly}
                onChange={(e) => setDeployStrength(e.target.value)}
                title="Strength, as a percentage of the formation's established strength"
                style={{ width: "4rem", background: "var(--oh-ui-overlay-strong, rgba(0,0,0,0.3))", color: "var(--oh-ui-text, white)", border: "1px solid var(--oh-ui-line, rgba(255,255,255,0.15))", borderRadius: "6px", padding: "4px", fontSize: "12px" }}
              />}
            </div>
            <input
              type="text"
              className="oh-tap-row"
              value={deployName}
              aria-label="Deployment name"
              disabled={turnRunning||readOnly}
              placeholder="Unit name (optional)"
              onChange={(e) => setDeployName(e.target.value)}
              style={{ width: "100%", boxSizing: "border-box", background: "var(--oh-ui-overlay-strong, rgba(0,0,0,0.3))", color: "var(--oh-ui-text, white)", border: "1px solid var(--oh-ui-line, rgba(255,255,255,0.15))", borderRadius: "6px", padding: "4px", fontSize: "12px", marginBottom: "6px" }}
            />
            {/* What the formation actually IS. A counter that only says "Naval, 78%"
                tells the player nothing; "1 aircraft carrier, 2 frigates" does. */}
            {!recruit&&!wing&&<input
              type="text"
              className="oh-tap-row"
              value={deployComposition}
              aria-label="Deployment composition"
              disabled={turnRunning||readOnly}
              placeholder="Composition, e.g. 2 frigates (optional)"
              onChange={(e) => setDeployComposition(e.target.value)}
              style={{ width: "100%", boxSizing: "border-box", background: "var(--oh-ui-overlay-strong, rgba(0,0,0,0.3))", color: "var(--oh-ui-text, white)", border: "1px solid var(--oh-ui-line, rgba(255,255,255,0.15))", borderRadius: "6px", padding: "4px", fontSize: "12px", marginBottom: "6px" }}
            />}
            <button
              className="oh-tap-row"
              onClick={startDeploy}
              disabled={turnRunning||readOnly||!availableTypes.length||saving}
              style={{ width: "100%", background: "var(--oh-ui-active, rgba(59,130,246,0.35))", border: "1px solid var(--oh-ui-line, rgba(255,255,255,0.15))", borderRadius: "6px", color: turnRunning ? "rgba(255,255,255,0.4)" : "white", cursor: turnRunning ? "not-allowed" : "pointer", fontSize: "12px", fontWeight: 600, padding: "6px 0" }}
            >
              Place on map →
            </button>
            {recruit ? <p className="ef-force-hint">{uiString("Choose your own land. Training takes {{days}} days and costs {{cost}} war resources.",{days:recruit.days,cost:recruit.reserve})}</p>
              : wing ? <p className="ef-force-hint">{uiString("Choose your own land. A wing at the nearest available airfield draws from national aircraft. Training takes {{days}} days and costs {{cost}} war resources.",{days:WING_TRAINING_DAYS,cost:WING_RESERVE})}</p>
              : commission ? <p className="ef-force-hint">{uiString("Choose water off your coast. Fitting out takes {{days}} days and costs {{cost}} war resources.",{days:FITTING_OUT_DAYS,cost:FLEET_RESERVE})}</p>
              : PRIVATE_BUILD && <p className="ef-worldwright-deploy-note">Creates a pending player formation and order. The next time advance can confirm, reposition, or reject it.</p>}
            {deployError&&<p role="alert" className="ef-force-error">{deployError}</p>}
            {!availableTypes.length&&<p className="ef-force-hint">No formation types are available for deployment in this scenario.</p>}
            {turnRunning && (
              <div style={{ fontSize: "10px", color: "var(--oh-ui-muted, rgba(255,255,255,0.55))", marginTop: "5px" }}>
                {TURN_RUNNING_NOTE}
              </div>
            )}
          </div>
  );
  const renderUnit=(unit,index)=> <UnitRow key={unit.id+":"+index} unit={unit} selected={live===unit} onClick={()=>{if(selectUnit(unit))flyTo(unit);}}/>;

  return (
    <>
      {/* Mode banner — global instruction while deploying / moving / attacking. */}
      {mode.kind !== "idle" && (
        <div
          style={{
            ...surface,
            position: "fixed",
            top: `calc(4.5rem + ${SAFE_TOP})`,
            left: "50%",
            transform: "translateX(-50%)",
            zIndex: 10000,
            display: "flex",
            alignItems: "center",
            gap: "12px",
            padding: "8px 14px",
            fontSize: "13px",
            // Centred from left: 50%, the banner may only be half the screen
            // wide, which squeezed the hint into a column on a phone. There it
            // is as wide as its words, up to the screen, and wraps past that.
            ...(isMobile
              ? { flexWrap: "wrap", justifyContent: "center", maxWidth: "calc(100vw - 1rem)", width: "max-content" }
              : null),
          }}
        >
          {/* A placement that could not be saved stays armed and says why. */}
          <span role={mode.error ? "alert" : undefined} style={mode.error ? { color: "#fca5a5" } : undefined}>
            {mode.error || ((isTouch ? TOUCH_MODE_HINT : MODE_HINT)[mode.kind] ?? "Select a target")}
            {mode.error && mode.kind==="admin-place" && <small> If the formation changed, cancel and reload the inspector.</small>}
          </span>
          <button
            className="oh-tap-row"
            onClick={() => clearInteractionMode()}
            style={{
              background: "rgba(220,70,70,0.25)",
              border: "1px solid var(--oh-ui-line, rgba(255,255,255,0.15))",
              borderRadius: "6px",
              color: "var(--oh-ui-text, white)",
              cursor: "pointer",
              fontSize: "11px",
              padding: "3px 9px",
            }}
          >
            Cancel
          </button>
        </div>
      )}

      {open && embeddedHost && createPortal(
        PRIVATE_BUILD?<WorldForceManager key={context} context={context} host={embeddedHost} ownership={ownership} owners={owners} labels={labels}
          allowedTypes={allowedTypes} disabled={turnRunning||readOnly||saving}
          deploy={deployment} focus={flyTo} typeNames={TYPE_LABEL} postures={POSTURE_LABEL} statusNames={STATUS_LABEL}
          create={(template,initialOwner,onDirty)=>PRIVATE_BUILD&&<AdminFormationPanel key={context} template={template} initialOwner={initialOwner} onDirty={onDirty} disabled={turnRunning||readOnly||saving} onFocus={flyTo}/>}/>:
        <div className="oh-cheats-forces" data-oh-force-manager="">
          {deployment}
          <section className="ef-force-registry" aria-label="Formation registry">
            <div className="ef-force-filters">
              <input type="search" aria-label="Search formations" placeholder="Search formations, owners, composition..." value={filters.query} onChange={e=>setFilter("query",e.target.value)} style={fieldStyle}/>
              <div className="ef-force-filter-grid">
                <select aria-label="Formation ownership" value={filters.ownership} onChange={e=>setFilter("ownership",e.target.value)} style={fieldStyle}><option value="all">All forces</option><option value="own">Your units</option><option value="other">Other forces</option></select>
                <select aria-label="Formation owner" value={activeFilters.owner} onChange={e=>setFilter("owner",e.target.value)} style={fieldStyle}><option value="">All owners</option>{owners.map(owner=><option key={owner.key} value={owner.key} data-no-translate="">{owner.label}</option>)}</select>
                <select aria-label="Formation type filter" value={activeFilters.type} onChange={e=>setFilter("type",e.target.value)} style={fieldStyle}><option value="">All unit types</option>{UNIT_TYPES.map(type=><option key={type} value={type}>{TYPE_LABEL[type]??type}</option>)}{getUnitTypes().map(type=><option key={type.id} value={OWN_TYPE+type.id} data-no-translate="">{type.name}</option>)}</select>
                <select aria-label="Formation status filter" value={filters.status} onChange={e=>setFilter("status",e.target.value)} style={fieldStyle}><option value="">All statuses</option>{UNIT_STATUSES.map(status=><option key={status} value={status}>{STATUS_LABEL[status]??status}</option>)}</select>
              </div>
              <p className="ef-force-hint" aria-live="polite">{registry.myRows.length+registry.otherRows.length} / {registry.myCount+registry.otherCount} {uiString("matching formations")} · {registry.total} {uiString("total")}</p>
            </div>
            <div className="ef-force-grid">
              <div className="oh-cheats-force-list" aria-label="Formation records">
                {filters.ownership!=="other"&&<><h4>{uiString("Your units")} ({registry.myCount})</h4>{registry.myRows.map(renderUnit)}</>}
                {filters.ownership!=="own"&&<><h4>{uiString("Other forces")} ({registry.otherCount})</h4>{registry.otherRows.map(renderUnit)}</>}
                {!registry.myCount&&!registry.otherCount&&<p className="ef-force-hint">No formations match this view.</p>}
              </div>
              <section className="ef-force-inspector" aria-label="Selected formation">
                {!selected?<p className="ef-force-hint">Select a formation to inspect its identity, composition, posture and repair fields.</p>:!live?<><p role="alert">The selected formation disappeared or is ambiguous.</p><button type="button" onClick={closeSelection} style={smallButtonStyle}>Close</button></>:<>
                  <FormationDetails unit={live} mine={myUnits.some(row=>row===live)} onFocus={()=>flyTo(live)}/>
                  {mode.adminPlacementReceipt?.target===selected.target && mode.adminPlacementReceipt?.unitId===live.id && <p role="status" className="ef-force-hint">Relocation saved. Reload the inspector before making further repairs.</p>}
                  {readOnly||pendingPlayerFormation(live)||!selected.target?<><p className="ef-force-hint">{readOnly?"Formation repair is unavailable in this read-only view.":warRoomManaged(live)?"Manage this formation in the War Room.":pendingPlayerFormation(live)?"This formation is a pending deployment. Its queued player order must be resolved or withdrawn through the native order flow.":"Reload the inspector to establish a valid formation identity."}</p>{!readOnly&&!warRoomManaged(live)&&!pendingPlayerFormation(live)&&<button type="button" onClick={reloadSelection} disabled={turnRunning||saving} style={smallButtonStyle}>Reload inspector</button>}<button type="button" onClick={closeSelection} disabled={saving} style={smallButtonStyle}>Close</button>{error&&<p role="alert" className="ef-force-error">{error}</p>}</>:
                    <UnitEditor unit={selected.unit} draft={selected.draft} setDraft={changeDraft} allowedTypes={allowedTypes} disabled={turnRunning||readOnly} stale={stale} saving={saving} dirty={dirty} savedNotice={savedNotice} error={error} onSave={saveSelection} onPlace={relocate} onReload={reloadSelection} onClose={closeSelection}/>}
                </>}
                {!selected&&error&&<p role="alert" className="ef-force-error">{error}</p>}
              </section>
            </div>
          </section>
        </div>, embeddedHost
      )}
    </>
  );
};

export default ForcesPanel;
