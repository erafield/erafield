/*! Open Historia — structured scenario scripted-event authoring © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
import React, { Suspense, lazy, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import "./scriptedEvents.css";
import { HistoryPreview, HistoryCriteria } from "./ScriptedHistory.jsx";
import { EventTypes, EventTypeDialog, EventTypeMark, HistoryConversionDialog, typeName } from "./ScriptedEventType.jsx";
import { createPortal } from "react-dom";
import { invalidScriptedRange } from "../../../server/gameFeatures.js";
import { gameDateDayNumber } from "../../runtime/gameDates.js";
import { compileImpactRows, isScriptedWarImpact } from "../../../server/scriptedImpacts.js";
import ScriptedImpactsEditor from "./ScriptedImpactsEditor.jsx";
import { INSTITUTION_MEMBER_STATUSES } from "../../runtime/institutions.js";
import { PUPPET_KINDS, puppetKindLabel } from "../../runtime/puppets.js";
import {
  convertScriptedEventsToHistory,
  historyReviewPanel,
  historyTriggerFor,
  matchesScriptedEvent,
  scriptedEventIssues,
  insertAtCursor,
  regionNameList,
  scriptedEventInstitutionOptions,
  scriptedEventPickerLabel,
  scriptedEventPickerValue,
  scriptedEventPolityOptions,
} from "./scriptedEventAuthoring.js";

import {groupTimelineRows,sortTimelineRows,timelineDateRange} from "./worldTimeline.js";

const ScriptedRegionPicker = lazy(() => import("./ScriptedRegionPicker.jsx"));

const clean = (value) => String(value ?? "").trim();
const array = (value) => Array.isArray(value) ? value : [];

const CONDITION_DEFINITIONS = [
  { type: "polity_exists", label: "Polity exists", fields: ["polityId"] },
  { type: "polity_not_exists", label: "Polity does not exist", fields: ["polityId"] },
  { type: "polity_player_controlled", label: "Polity is player-controlled", fields: ["polityId"] },
  { type: "polity_not_player_controlled", label: "Polity is not player-controlled", fields: ["polityId"] },
  { type: "political_actor_exists", label: "Polity has Political World data", fields: ["polityId"] },
  { type: "political_actor_not_exists", label: "Polity has no Political World data", fields: ["polityId"] },
  { type: "institution_exists", label: "Institution exists", fields: ["institutionId"] },
  { type: "institution_not_exists", label: "Institution does not exist", fields: ["institutionId"] },
  { type: "institution_has_polity", label: "Polity is in institution", fields: ["institutionId", "polityId"] },
  { type: "institution_lacks_polity", label: "Polity is not in institution", fields: ["institutionId", "polityId"] },
  { type: "institution_member_status", label: "Polity has institution status", fields: ["institutionId", "polityId", "status"] },
  { type: "polity_subordinate_to", label: "Polity is subordinate to polity", fields: ["polityId", "overlordId", "kind"] },
  { type: "polity_not_subordinate_to", label: "Polity is not subordinate to polity", fields: ["polityId", "overlordId", "kind"] },
  { type: "polity_controls_region", label: "Polity controls region", fields: ["polityId", "regionId", "baseOwner"] },
  { type: "polity_not_controls_region", label: "Polity does not control region", fields: ["polityId", "regionId", "baseOwner"] },
  { type: "scripted_event_fired", label: "Earlier scripted event happened", fields: ["eventId"] },
  { type: "scripted_event_skipped", label: "Earlier scripted event was skipped", fields: ["eventId"] },
  { type: "scripted_outcome_selected", label: "Earlier event selected an outcome", fields: ["eventId", "outcomeId"] },
  { type: "scripted_outcome_not_selected", label: "Earlier event did not select an outcome", fields: ["eventId", "outcomeId"] },
];

const CONDITION_BY_TYPE = Object.fromEntries(CONDITION_DEFINITIONS.map((entry) => [entry.type, entry]));

const makeId = () => `scripted-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
const makeEvent = (mode) => ({
  id: makeId(),
  date: "",
  text: "",
  textMode: "generated",
  trigger: { mode, operator: "all", conditions: [], percent: 100 },
});
const makeCondition = () => ({ type: "polity_exists", polityId: "" });
const makeOutcome = () => ({ id: `outcome-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`, text: "", weight: 1 });

const buttonStyle = (styles, extra = {}) => ({
  ...styles.actionButtonStyle,
  minHeight: "2rem",
  padding: "0 0.65rem",
  ...extra,
});

const selectStyle = (styles, extra = {}) => ({
  ...styles.inputStyle,
  boxSizing: "border-box",
  colorScheme: "dark",
  cursor: "pointer",
  minWidth: 0,
  ...extra,
});

const optionStyle = {
  backgroundColor: "#1a1b1f",
  color: "#f8fafc",
};

const flexibleInputStyle = (styles, extra = {}) => ({
  ...styles.inputStyle,
  boxSizing: "border-box",
  flex: "1 1 11rem",
  minWidth: 0,
  ...extra,
});

const titleCase = (value) => clean(value).replace(/_/g, " ").replace(/\b\w/g, (char) => char.toUpperCase());

const rulesFromTrigger = (triggerInput) => {
  const trigger = triggerInput && typeof triggerInput === "object" && !Array.isArray(triggerInput) ? triggerInput : {};
  const mode = clean(trigger.mode).toLowerCase() || "always";
  if (mode === "rules" || mode === "history") {
    return {
      mode,
      ...(typeof trigger.criteria === "string" ? { criteria: trigger.criteria } : {}),
      ...(typeof trigger.blocker === "string" ? { blocker: trigger.blocker } : {}),
      operator: ["all", "any", "at_least"].includes(trigger.operator) ? trigger.operator : "all",
      requiredCount: Number.isFinite(Number(trigger.requiredCount)) ? Math.trunc(Number(trigger.requiredCount)) : 1,
      conditions: array(trigger.conditions),
      percent: Number.isFinite(Number(trigger.percent)) ? Math.max(0, Math.min(100, Number(trigger.percent))) : 100,
    };
  }
  if (mode === "chance") return { mode: "rules", operator: "all", requiredCount: 0, conditions: [], percent: Number.isFinite(Number(trigger.percent)) ? Math.max(0, Math.min(100, Number(trigger.percent))) : 50 };
  if (mode === "conditional") return { mode: "rules", operator: trigger.operator === "any" ? "any" : "all", requiredCount: 1, conditions: array(trigger.conditions), percent: 100 };
  return { mode: "rules", operator: "all", requiredCount: 0, conditions: [], percent: 100 };
};

const EntityField = ({ ariaLabel, id, options, placeholder, styles, value, onChange }) => {
  const shown = scriptedEventPickerLabel(value, options);
  const unresolved = Boolean(clean(value)) && !options.some((option) => option.id === value);
  return (
    <div style={{ flex: "1 1 10rem", minWidth: 0 }}>
      <input
        aria-label={ariaLabel}
        list={id}
        placeholder={placeholder}
        style={{ ...flexibleInputStyle(styles), width: "100%" }}
        title="Type to search by name. An exact canonical ID may also be entered for an advanced/future reference."
        value={shown}
        onChange={(event) => onChange(scriptedEventPickerValue(event.target.value, options))}
      />
      <datalist id={id}>
        {options.map((option) => <option key={option.id} label={option.id} value={option.label} />)}
      </datalist>
      {unresolved && (
        <div style={{ color: "rgba(251,191,36,0.78)", fontSize: "0.62rem", lineHeight: 1.35, marginTop: "0.18rem" }}>
          Custom/unresolved canonical ID: {value}
        </div>
      )}
    </div>
  );
};

const eventKey = (event, index) => clean(event?.id) || `scripted-row-${index}`;
const textModeOf = (event) => clean(event?.textMode).toLowerCase() === "exact" ? "exact" : "generated";

const eventTitle = (event) => {
  const text = clean(event?.title) || clean(event?.text);
  if (!text) return "Untitled scripted event";
  const firstLine = text.split(/\r?\n/)[0].trim();
  return firstLine.length > 92 ? `${firstLine.slice(0, 89)}...` : firstLine;
};

const eventRuleSummary = event => {
  const rules = rulesFromTrigger(event?.trigger);
  const count = array(rules.conditions).length;
  return [count ? count + (count===1 ? " condition" : " conditions") : "No conditions",
    rules.percent + "%", textModeOf(event)==="exact" && "Exact wording"].filter(Boolean).join(" \u00b7 ");
};

const hasWar = event => [event,...array(event?.outcomes)].some(item=>array(item?.impactRows).some(row=>isScriptedWarImpact(row.type)));

const outcomeWeight = (value) => {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(0, number) : 0;
};

const outcomeChanceText = (outcomesInput, index) => {
  const outcomes = array(outcomesInput);
  const total = outcomes.reduce((sum, outcome) => sum + outcomeWeight(outcome?.weight), 0);
  const weight = outcomeWeight(outcomes[index]?.weight);
  if (!(total > 0) || !(weight > 0)) return "0%";
  const percent = (weight / total) * 100;
  const rounded = percent >= 10 ? percent.toFixed(0) : percent.toFixed(1);
  return `${rounded}%`;
};

const priorScriptedEvents = (eventsInput, currentIndex) => {
  const events = array(eventsInput);
  const current = events[currentIndex];
  const currentDate = clean(current?.date);
  return events
    .map((event, index) => ({ event, index }))
    .filter(({ event, index }) => {
      if (index === currentIndex) return false;
      const date = clean(event?.endDate ?? event?.date);
      if (!currentDate || !date) return index < currentIndex;
      if (gameDateDayNumber(date) < gameDateDayNumber(currentDate)) return true;
      return date === currentDate && index < currentIndex;
    });
};

const cloneScriptedEvent = (event) => ({
  ...event,
  id: makeId(),
  trigger: {
    ...rulesFromTrigger(event?.trigger),
    conditions: array(rulesFromTrigger(event?.trigger).conditions).map((condition) => ({ ...condition })),
  },
  outcomes: array(event?.outcomes).map((outcome) => ({ ...outcome, id: `${clean(outcome?.id) || "outcome"}-${Math.random().toString(36).slice(2, 6)}` })),
});

const ScriptedEventsEditor = ({
  value,
  scenarioValue = [],
  isGame = false,
  overridden = true,
  world = {},
  scenarioId = "",
  onChange,
  onUseScenarioDefault,
  onStartOverride,
  styles,
  onManagerOpenChange,
  inline = false,
  worldDirectionEnabled = true,
  onWorldDirectionChange,
}) => {
  const events = array(value);
  const polityOptions = useMemo(() => scriptedEventPolityOptions(world), [world]);
  const institutionOptions = useMemo(() => scriptedEventInstitutionOptions(world), [world]);
  const [managerOpen, setManagerOpen] = useState(false);
  useEffect(()=>()=>onManagerOpenChange?.(false),[onManagerOpenChange]);
  const [expandedKey, setExpandedKey] = useState("");
  const [requestedPanel,setPanel] = useState("event");
  const [typeChoice, setTypeChoice] = useState(null);
  const titleField = useRef(null);
  const typeButton = useRef(null);
  const focusAfterConversion = useRef(false);
  useLayoutEffect(() => {
    // Converting the last standard event removes the opener. Keep keyboard
    // shortcuts, including Undo, routed through the designer after dismissal.
    if (!focusAfterConversion.current) return;
    focusAfterConversion.current = false;
    typeButton.current?.focus({ preventScroll: true });
  }, [events]);
  const [confirmRemove,setConfirmRemove] = useState(false);
  const labels = useMemo(()=>new Map(polityOptions.map(item=>[item.id,item.label])),[polityOptions]);
  const [query, setQuery] = useState("");
  const [sortDirection, setSortDirection] = useState("asc");
  const [filterMode, setFilterMode] = useState("all");
  const [regionPicker, setRegionPicker] = useState(null);
  useEffect(()=>{onManagerOpenChange?.(inline?Boolean(regionPicker):managerOpen);},[inline,regionPicker,managerOpen,onManagerOpenChange]);
  const textAreas = useRef({});
  const authoringPane = useRef(null);
  const timelineList = useRef(null);
  useEffect(()=>{
    if (!inline && !managerOpen) return;
    const list=timelineList.current;
    const item=list?.querySelector('button[aria-pressed="true"]');
    if(!item)return;
    const view=list.getBoundingClientRect(),row=item.getBoundingClientRect();
    if(row.left<view.left||row.right>view.right)list.scrollLeft+=row.left-view.left-(view.width-row.width)/2;
    if(row.top<view.top||row.bottom>view.bottom)list.scrollTop+=row.top-view.top-(view.height-row.height)/2;
  },[inline,managerOpen,expandedKey,query,sortDirection,filterMode]);
  const pickerSource = useMemo(() => ({
    scenarioId: clean(scenarioId),
    customRegions: Boolean(world?.customRegions),
    ownerOverrides: world?.regionOwnershipOverrides && typeof world.regionOwnershipOverrides === "object" ? world.regionOwnershipOverrides : null,
  }), [scenarioId, world]);

  useEffect(() => {
    if (!managerOpen || regionPicker || typeChoice) return undefined;
    const onKeyDown = (event) => {
      if (event.key === "Escape") setManagerOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [managerOpen,regionPicker,typeChoice]);

  const datedEvents = useMemo(()=>events.map((event,index)=>({
    event, index, key:eventKey(event,index), issues:scriptedEventIssues(event,world),
    convertible: Boolean(historyTriggerFor(event)),
  })),[events,world]);
  if (isGame && !overridden) {
    return (
      <div data-no-translate style={{ background: "rgba(255,255,255,0.025)", border: "1px solid rgba(255,255,255,0.08)", borderRadius: "10px", padding: "0.65rem" }}>
        <div style={{ color: "rgba(255,255,255,0.62)", fontSize: "0.76rem" }}>
          Following the scenario ({array(scenarioValue).length} scripted event{array(scenarioValue).length === 1 ? "" : "s"}).
        </div>
        <button type="button" className="oh-tap-row" style={{ ...buttonStyle(styles), marginTop: "0.45rem" }} onClick={onStartOverride}>
          Override for this game
        </button>
      </div>
    );
  }

  const replaceAt = (index, next) => {
    const copy = [...events];
    copy[index] = next;
    onChange(copy);
  };
  const patchEvent = (index, patch) => replaceAt(index, { ...events[index], ...patch });
  const patchRules = (index, patch) => {
    const rules = rulesFromTrigger(events[index]?.trigger);
    patchEvent(index, { trigger: { ...rules, ...patch } });
  };
  const patchCondition = (eventIndex, conditionIndex, patch) => {
    const rules = rulesFromTrigger(events[eventIndex]?.trigger);
    const conditions = [...array(rules.conditions)];
    conditions[conditionIndex] = { ...(conditions[conditionIndex] || {}), ...patch };
    patchRules(eventIndex, { conditions });
  };
  const setConditionType = (eventIndex, conditionIndex, type) => {
    const rules = rulesFromTrigger(events[eventIndex]?.trigger);
    const current = array(rules.conditions)[conditionIndex] || {};
    const definition = CONDITION_BY_TYPE[type] || CONDITION_BY_TYPE.polity_exists;
    const next = { type };
    for (const field of definition.fields) {
      if (field === "regionId" && clean(current.regionName)) next.regionName = clean(current.regionName);
      if (field === "status") next.status = clean(current.status) || "member";
      else if (field === "kind") next.kind = clean(current.kind);
      else next[field] = clean(current[field]);
    }
    const conditions = [...array(rules.conditions)];
    conditions[conditionIndex] = next;
    patchRules(eventIndex, { conditions });
  };
  const addEvent = (mode) => {
    const next = makeEvent(mode);
    setQuery("");
    setFilterMode("all");
    setSortDirection("asc");
    onChange([...events, next]);
    choose(next.id);
    requestAnimationFrame(() => titleField.current?.focus({ preventScroll:true }));
  };
  const duplicateEvent = (index) => {
    setFilterMode("all");
    setQuery("");
    const next = cloneScriptedEvent(events[index]);
    const copy = [...events];
    copy.splice(index + 1, 0, next);
    onChange(copy);
    choose(next.id);
  };
  const removeEvent = (index) => {
    const key = eventKey(events[index], index);
    onChange(events.filter((_, row) => row !== index));
    choose(visibleEvents.find(row=>row.key!==key)?.key || "");
  };
  const patchOutcome = (eventIndex, outcomeIndex, patch) => {
    const rows = [...array(events[eventIndex]?.outcomes)];
    rows[outcomeIndex] = { ...rows[outcomeIndex], ...patch };
    patchEvent(eventIndex, { outcomes: rows });
  };
  const impactPatch = (rows) => ({ impactRows: rows, impacts: compileImpactRows(rows) });
  const impactHolder = (eventIndex, outcomeIndex) => (outcomeIndex === null ? events[eventIndex] : array(events[eventIndex]?.outcomes)[outcomeIndex]);
  const openTextPicker = (eventIndex, outcomeIndex = null) => {
    const key = outcomeIndex === null ? `event-${eventIndex}` : `outcome-${eventIndex}-${outcomeIndex}`;
    const area = textAreas.current[key];
    setRegionPicker({ kind: "text", eventIndex, outcomeIndex, key, start: area?.selectionStart ?? null, end: area?.selectionEnd ?? null });
  };
  const finishRegionPicker = (regions) => {
    const picker = regionPicker;
    setRegionPicker(null);
    if (!picker || !regions.length) return;
    if (picker.kind === "condition") {
      const [region] = regions;
      const condition = array(rulesFromTrigger(events[picker.eventIndex]?.trigger).conditions)[picker.conditionIndex] || {};
      patchCondition(picker.eventIndex, picker.conditionIndex, {
        regionId: region.id,
        regionName: region.name,
        ...(clean(condition.baseOwner) || !region.baseOwner ? {} : { baseOwner: region.baseOwner }),
      });
      return;
    }
    const holder = impactHolder(picker.eventIndex, picker.outcomeIndex);
    if (picker.kind === "impact") {
      const rows = array(holder?.impactRows).map((row, at) => (at === picker.rowIndex ? { ...row, regions: regions.map(({ id, name }) => ({ id, name })) } : row));
      if (picker.outcomeIndex === null) patchEvent(picker.eventIndex, impactPatch(rows));
      else patchOutcome(picker.eventIndex, picker.outcomeIndex, impactPatch(rows));
      return;
    }
    const next = insertAtCursor(holder?.text || "", regionNameList(regions), picker.start, picker.end);
    if (picker.outcomeIndex === null) patchEvent(picker.eventIndex, { text: next.value });
    else patchOutcome(picker.eventIndex, picker.outcomeIndex, { text: next.value });
    const area = textAreas.current[picker.key];
    if (area) {
      window.requestAnimationFrame(() => {
        area.focus();
        area.setSelectionRange(next.cursor, next.cursor);
      });
    }
  };
  const pickerInitial = (() => {
    if (!regionPicker) return [];
    if (regionPicker.kind === "condition") {
      const condition = array(rulesFromTrigger(events[regionPicker.eventIndex]?.trigger).conditions)[regionPicker.conditionIndex] || {};
      return clean(condition.regionId) ? [{ id: clean(condition.regionId), name: clean(condition.regionName) || clean(condition.regionId) }] : [];
    }
    if (regionPicker.kind === "impact") {
      return array(array(impactHolder(regionPicker.eventIndex, regionPicker.outcomeIndex)?.impactRows)[regionPicker.rowIndex]?.regions);
    }
    return [];
  })();
  const pickRegionsButton = (onClick) => (
    <button type="button" className="oh-tap-row" title="Pick regions on a map of this scenario and insert their names, spelled as the map spells them, where the cursor is" style={buttonStyle(styles, { minHeight: "1.7rem", padding: "0 0.55rem" })} onClick={onClick}>
      Pick regions
    </button>
  );


  const sortedEvents = sortTimelineRows(datedEvents,row=>row.event?.date,sortDirection==="desc");
  const visibleEvents = sortedEvents.filter(({event,issues,convertible})=>{
    if (filterMode === "standard" && !convertible) return false;
    const rules = rulesFromTrigger(event?.trigger);
    const conditions = array(rules.conditions);
    if (filterMode === "history" && rules.mode !== "history") return false;
    if (filterMode === "unconditional" && (conditions.length || rules.mode === "history")) return false;
    if (filterMode === "conditional" && !conditions.length) return false;
    if (filterMode === "chance" && Number(rules.percent) >= 100) return false;
    if (filterMode === "war" && !hasWar(event)) return false;
    if (filterMode === "review" && !Object.keys(issues).length) return false;
    return !clean(query) || matchesScriptedEvent(event,query,labels);
  });
  const selected = datedEvents.find(row=>row.key===expandedKey) ?? visibleEvents[0];
  const hidden = selected && !visibleEvents.includes(selected);
  const isHistorical = selected?.event.trigger?.mode === "history";
  const panel = requestedPanel === "preview" && !isHistorical ? "event" : requestedPanel;
  const convertibleRows = visibleEvents.filter(row => row.convertible);
  const openConversion = () => setTypeChoice({
    action: "convert",
    rows: convertibleRows.map(row => ({
      ...row, name: eventTitle(row.event), summary: eventRuleSummary(row.event),
      review: historyReviewPanel({ ...row.event, trigger: { mode: "history" } }),
    })),
  });
  const convertToHistory = rows => {
    const next = convertScriptedEventsToHistory(events, rows);
    if (next === events) return;
    const review = rows.find(row => historyReviewPanel(next[row.index]));
    const target = review ?? rows.find(row => row.index === selected?.index) ?? rows[0];
    setTypeChoice(null);
    if (filterMode === "standard" || filterMode === "unconditional") setFilterMode("all");
    focusAfterConversion.current = true;
    setExpandedKey(target.key);
    showPanel(historyReviewPanel(next[target.index]) || "event");
    // One features edit lets the designer undo the entire batch in one step.
    onChange(next);
  };
  const chooseType = mode => {
    setTypeChoice(null);
    if (typeChoice?.action === "change") {
      // A stale dialog must never change a different event after a refresh.
      if (!selected || selected.key !== typeChoice.key || isHistorical === (mode === "history")) return;
      if (mode === "history") return convertToHistory([selected]);
      patchRules(selected.index, { mode });
      showPanel("event");
      return;
    }
    addEvent(mode);
  };
  const showPanel = key => {
    setPanel(key);
    setConfirmRemove(false);
    if (authoringPane.current) authoringPane.current.scrollTop = 0;
  };
  const choose = key => {
    setExpandedKey(key);
    showPanel("event");
  };
  const validDates = timelineDateRange(events.flatMap(event=>[event?.date,event?.endDate]),clean);
  const rangeText = validDates.length === 0
    ? "No dates set"
    : validDates[0] === validDates.at(-1)
      ? validDates[0]
      : `${validDates[0]} → ${validDates[validDates.length - 1]}`;

  const renderChance = (event,index) => {
    const rules=rulesFromTrigger(event?.trigger);
    return (

        <section className="se-chance">
          <div className="se-row">
            <div>
              <strong>Chance after conditions pass</strong>
              <div className="se-help">Rolled once when due. Reloading keeps the result.</div>
            </div>
            <div style={{ alignItems: "center", display: "flex", gap: "0.3rem" }}>
              <input
                aria-label="Event chance percent"
                type="number"
                min="0"
                max="100"
                step="1"
                style={{ ...styles.inputStyle, boxSizing: "border-box", minWidth: 0, textAlign: "right", width: "5.5rem" }}
                value={rules.percent}
                onChange={(e) => patchRules(index, { percent: Math.max(0, Math.min(100, Number(e.target.value) || 0)) })}
              />
              <span style={{ color: "rgba(255,255,255,0.55)", fontSize: "0.76rem" }}>%</span>
            </div>
          </div>
          <input
            aria-label="Event chance slider"
            type="range"
            min="0"
            max="100"
            step="1"
            style={{ accentColor: "#a1a1aa", cursor: "pointer", marginTop: "0.65rem", width: "100%" }}
            value={rules.percent}
            onChange={(e) => patchRules(index, { percent: Number(e.target.value) })}
          />
        </section>
    );
  };

  const renderImpacts = (event,index) => (
    <section data-scripted-event-impacts="true">
          <ScriptedImpactsEditor
            idPrefix={`scripted-${event?.id || index}`}
            rows={event?.impactRows}
            history={event?.trigger?.mode === "history"}
            polityOptions={polityOptions}
            world={world}
            citySource={{scenarioId,customCities:Boolean(world?.customCities),renames:world?.cityRenames}}
            styles={styles}
            onChange={(rows) => patchEvent(index, impactPatch(rows))}
            onPickRegions={(rowIndex) => setRegionPicker({ kind: "impact", eventIndex: index, outcomeIndex: null, rowIndex })}
          />
        </section>
  );

  const renderEventEditor = (event, index) => {
    const rules = rulesFromTrigger(event?.trigger);
    const conditions = array(rules.conditions);
    const requiredCount = conditions.length
      ? Math.max(1, Math.min(conditions.length, Number.isFinite(Number(rules.requiredCount)) ? Math.trunc(Number(rules.requiredCount)) : 1))
      : 0;
    const conditionMode = conditions.length ? rules.operator : "none";

    return (
      <>
        {panel==="preview" && <HistoryPreview key={eventKey(event,index)} event={event} world={world} onEdit={showPanel}/>}
        {panel==="event" && <div className="se-overview">
          <div className="se-basics" data-range={event.endDate != null}>
          <label>Event title
            <input ref={titleField} maxLength={140} aria-label="Event title" value={event.title || ""}
              placeholder={isHistorical ? "Cabinet resignation" : "Generate from event text"}
              onChange={e=>patchEvent(index,{title:e.target.value})}/>
          </label>
          <label>{event.endDate == null ? "Date" : "Earliest date"}
            <input
              aria-label="Event date"
              placeholder="YYYY-MM-DD"
              style={{ ...flexibleInputStyle(styles), width: "100%" }}
              value={event?.date || ""}
              onChange={(e) => patchEvent(index, { date: e.target.value })}
            />
          </label>
          {event.endDate != null && <label>Latest date
            <input aria-label="Latest date" placeholder="YYYY-MM-DD" value={event.endDate}
              aria-invalid={invalidScriptedRange(event)} style={{...flexibleInputStyle(styles),width:"100%"}}
              onChange={e=>patchEvent(index,{endDate:e.target.value})} />
          </label>}
          <div className="se-date-choice">
            <label><input type="checkbox" checked={event.endDate != null}
              onChange={e=>patchEvent(index,{endDate:e.target.checked ? event.date || "" : undefined})} /> Random date within a range</label>
            {event.endDate != null && <div style={{fontSize:"0.8rem",marginTop:4}}>
              {invalidScriptedRange(event) ? <span role="alert">Enter valid dates with the latest on or after the earliest.</span>
                : "Each new campaign picks one day, including either endpoint. Reloading keeps that date."}
            </div>}
          </div>
        </div>
        <div className="se-narrative">
          {isHistorical && <HistoryCriteria value={rules.criteria} onChange={criteria=>patchRules(index,{criteria})}
            blocker={rules.blocker} onBlockerChange={blocker=>patchRules(index,{blocker})}/>}
          <div className="se-story">
          <div className="se-row">
            <label>{isHistorical ? "What happens if the history fits?" : "Event instruction"}</label>
            {pickRegionsButton(() => openTextPicker(index))}
          </div>
          <textarea
            ref={(node) => { textAreas.current[`event-${index}`] = node; }}
            data-no-translate
            aria-label="Scripted event text"
            rows={isHistorical ? 4 : 6}
            maxLength={4000}
            placeholder={isHistorical ? "The prime minister resigns and calls for a new government." : "What happens on this date?"}
            style={{ ...styles.inputStyle, boxSizing: "border-box", fontFamily: "inherit", lineHeight: 1.45, minHeight: "5.5rem", minWidth: 0, resize: "vertical", width: "100%" }}
            value={event?.text || ""}
            onChange={(e) => patchEvent(index, { text: e.target.value })}
          />
        </div>

        </div>
        <section className="se-wording">
          <label>Event wording
          <select
            aria-label="Event wording mode"
            style={{ ...selectStyle(styles), marginTop: "0.45rem", width: "min(100%, 24rem)" }}
            value={textModeOf(event)}
            onChange={(e) => patchEvent(index, { textMode: e.target.value })}
          >
            <option style={optionStyle} value="generated">Let the AI write it</option>
            <option style={optionStyle} value="exact">Use my exact wording</option>
          </select>
          </label>
          <small>
            {textModeOf(event) === "exact"
              ? "The timeline body uses these exact words. The AI can still supply canonical consequences such as Political World, map, institution, unit or Stats changes."
              : rules.mode === "history" ? "If history supports this event and the roll succeeds, the AI writes it in the campaign's context."
              : "This text tells the simulation what must happen. The AI writes the final timeline event in the campaign's context."}
          </small>
        </section>
        {isHistorical && <div className="se-check-flow">
          <strong>How this event is decided</strong>
          <div className="se-steps">
            <button type="button" onClick={()=>showPanel("conditions")}><b>1</b>
              <span>Check conditions<small>{conditions.length ? "Review the rules you set." : "Add exact rules if needed."}</small></span></button>
            <button type="button" onClick={()=>showPanel("preview")}><b>2</b>
              <span>Check history<small>AI looks for evidence before the event date.</small></span></button>
            <button type="button" onClick={()=>showPanel("conditions")}><b>3</b>
              <span>Event chance<small>{rules.percent}% chance if the checks pass.</small></span></button>
          </div>
          <div className="se-row">
            <small>Single-player only. History checks can add AI requests.</small>
            <button className="se-button se-primary" type="button" onClick={()=>showPanel("preview")}>Test against history</button>
          </div>
          <small>Older versions skip these events and can erase their rules when saving.</small>
        </div>}
        </div>}
        {panel==="conditions" && <>
          {(isHistorical || selected.convertible) && <div className="se-history-option">
            <div>
              <strong>Campaign history</strong>
              <small>{isHistorical
                ? "History must support this event and its outcome, even if the other conditions pass."
                : "The AI can check your existing text against earlier events before the chance roll. Single-player only."}</small>
            </div>
            <button type="button" className="se-button"
              onClick={() => isHistorical ? showPanel("event") : convertToHistory([selected])}>
              {isHistorical ? "Edit requirement" : "Require campaign history"}
            </button>
          </div>}
          {renderChance(event,index)}
        <section style={{ background: "rgba(255,255,255,0.025)", border: "1px solid rgba(255,255,255,0.07)", borderRadius: "12px", marginTop: "0.65rem", minWidth: 0, padding: "0.65rem" }}>
          <div style={{ alignItems: "center", display: "flex", flexWrap: "wrap", gap: "0.45rem", minWidth: 0 }}>
            <span style={{ color: "rgba(255,255,255,0.64)", fontSize: "0.72rem", fontWeight: 800, letterSpacing: "0.04em", textTransform: "uppercase" }}>Conditions</span>
            <select
              aria-label="Condition match rule"
              style={selectStyle(styles, { flex: "0 1 auto", minWidth: "10rem", width: "auto" })}
              value={conditionMode}
              onChange={(e) => {
                const mode = e.target.value;
                if (mode === "none") {
                  patchRules(index, { operator: "all", requiredCount: 0, conditions: [] });
                  return;
                }
                patchRules(index, {
                  operator: mode,
                  requiredCount: mode === "at_least" ? 1 : rules.requiredCount,
                  conditions: conditions.length ? conditions : [makeCondition()],
                });
              }}
            >
              <option style={optionStyle} value="none">No conditions</option>
              <option style={optionStyle} value="all">All conditions</option>
              <option style={optionStyle} value="any">Any condition</option>
              <option style={optionStyle} value="at_least">At least</option>
            </select>
            {conditionMode === "at_least" && conditions.length > 0 && (
              <>
                <input
                  aria-label="Required condition count"
                  type="number"
                  min="1"
                  max={conditions.length}
                  step="1"
                  style={{ ...styles.inputStyle, boxSizing: "border-box", minWidth: 0, width: "4.5rem" }}
                  value={requiredCount}
                  onChange={(e) => patchRules(index, { requiredCount: Math.max(1, Math.min(conditions.length, Number(e.target.value) || 1)) })}
                />
                <span style={{ color: "rgba(255,255,255,0.5)", fontSize: "0.72rem" }}>of {conditions.length}</span>
              </>
            )}
            <button type="button" className="oh-tap-row" style={buttonStyle(styles)} disabled={conditions.length>=24} onClick={() => patchRules(index, { conditions: [...conditions, makeCondition()] })}>
              + Add condition
            </button>
          </div>

          <div style={{ color: "var(--se-muted)", fontSize: "0.72rem", lineHeight: 1.45, marginTop: "0.45rem" }}>
            Conditions are checked once when this date is reached. If they fail, this event is skipped permanently.
          </div>

          {conditionMode === "none" ? (
            <div style={{ color: "var(--se-muted)", fontSize: "0.72rem", lineHeight: 1.45, marginTop: "0.35rem" }}>
              {rules.mode === "history" ? "History must support the event even at 100% chance." : "With no conditions and a 100% chance, the event always fires."}
            </div>
          ) : (
            <div style={{ display: "grid", gap: "0.42rem", marginTop: "0.5rem", minWidth: 0 }}>
              {conditions.map((condition, conditionIndex) => {
                const type = clean(condition?.type) || "polity_exists";
                const definition = CONDITION_BY_TYPE[type] || CONDITION_BY_TYPE.polity_exists;
                const prefix = `scripted-${event?.id || index}-${conditionIndex}`;
                return (
                  <div key={`${event?.id || index}-condition-${conditionIndex}`} style={{ background: "rgba(0,0,0,0.14)", border: "1px solid rgba(255,255,255,0.055)", borderRadius: "9px", minWidth: 0, padding: "0.48rem" }}>
                    <div style={{ alignItems: "stretch", display: "flex", flexWrap: "wrap", gap: "0.38rem", minWidth: 0 }}>
                      <select aria-label="Condition type" style={selectStyle(styles, { flex: "1.2 1 13rem", width: "auto" })} value={definition.type} onChange={(e) => setConditionType(index, conditionIndex, e.target.value)}>
                        {CONDITION_DEFINITIONS.map((entry) => <option key={entry.type} style={optionStyle} value={entry.type}>{entry.label}</option>)}
                      </select>

                      {definition.fields.includes("institutionId") && (
                        <EntityField ariaLabel="Institution" id={`${prefix}-institution`} options={institutionOptions} placeholder="Search institution" styles={styles} value={condition?.institutionId || ""} onChange={(institutionId) => patchCondition(index, conditionIndex, { institutionId })} />
                      )}
                      {definition.fields.includes("polityId") && (
                        <EntityField ariaLabel={definition.type.includes("subordinate") ? "Subordinate polity" : "Polity"} id={`${prefix}-polity`} options={polityOptions} placeholder={definition.type.includes("subordinate") ? "Search subordinate polity" : "Search polity"} styles={styles} value={condition?.polityId || ""} onChange={(polityId) => patchCondition(index, conditionIndex, { polityId })} />
                      )}
                      {definition.fields.includes("overlordId") && (
                        <EntityField ariaLabel="Overlord polity" id={`${prefix}-overlord`} options={polityOptions} placeholder="Search overlord" styles={styles} value={condition?.overlordId || ""} onChange={(overlordId) => patchCondition(index, conditionIndex, { overlordId })} />
                      )}
                      {definition.fields.includes("regionId") && (
                        <div style={{ flex: "1 1 13rem", minWidth: 0 }}>
                          <div style={{ display: "flex", gap: "0.3rem", minWidth: 0 }}>
                            <input aria-label="Region id" placeholder="Stable region ID" style={flexibleInputStyle(styles)} value={condition?.regionId || ""} onChange={(e) => patchCondition(index, conditionIndex, { regionId: e.target.value, regionName: "" })} />
                            <button type="button" className="oh-tap-row" title="Pick the region on a map of this scenario" style={buttonStyle(styles, { flex: "0 0 auto" })} onClick={() => setRegionPicker({ kind: "condition", eventIndex: index, conditionIndex })}>
                              Pick on map
                            </button>
                          </div>
                          {clean(condition?.regionName) && (
                            <div data-no-translate style={{ color: "rgba(255,255,255,0.6)", fontSize: ".76rem", lineHeight: 1.35, marginTop: "0.18rem" }}>{condition.regionName}</div>
                          )}
                        </div>
                      )}
                      {definition.fields.includes("baseOwner") && <EntityField ariaLabel="Base region owner" id={`${prefix}-base-owner`} options={polityOptions} placeholder="Base owner" styles={styles} value={condition?.baseOwner || ""} onChange={(baseOwner) => patchCondition(index, conditionIndex, { baseOwner })} />}
                      {definition.fields.includes("eventId") && (() => {
                        const prior = priorScriptedEvents(events, index);
                        const referenced = events.find((candidate) => candidate.id === condition?.eventId);
                        const isFutureReference = Boolean(referenced) && !prior.some(({ event: candidate }) => candidate.id === referenced.id);
                        return (
                          <div style={{ flex: "1 1 14rem", minWidth: 0 }}>
                            <select aria-label="Referenced scripted event" style={selectStyle(styles,{width:"100%"})} value={condition?.eventId || ""} onChange={(e) => patchCondition(index, conditionIndex, { eventId: e.target.value, outcomeId: "" })}>
                              <option style={optionStyle} value="">Select earlier event</option>
                              {isFutureReference && <option style={optionStyle} value={referenced.id}>⚠ {eventTitle(referenced)} (not earlier)</option>}
                              {prior.map(({ event: candidate }) => <option key={candidate.id} style={optionStyle} value={candidate.id}>{eventTitle(candidate)}</option>)}
                            </select>
                            {isFutureReference && <div style={{ color: "#fbbf24", fontSize: "0.62rem", lineHeight: 1.35, marginTop: "0.2rem" }}>This dependency points to an event that has not resolved yet. Choose an earlier event or this condition will fail when checked.</div>}
                          </div>
                        );
                      })()}
                      {definition.fields.includes("outcomeId") && (() => {
                        const referenced = events.find((candidate) => candidate.id === condition?.eventId);
                        const outcomes = array(referenced?.outcomes);
                        const missingOutcome = Boolean(clean(condition?.outcomeId)) && !outcomes.some((outcome) => outcome.id === condition.outcomeId);
                        return (
                          <div style={{ flex: "1 1 14rem", minWidth: 0 }}>
                            <select aria-label="Referenced scripted outcome" style={selectStyle(styles,{width:"100%"})} value={condition?.outcomeId || ""} onChange={(e) => patchCondition(index, conditionIndex, { outcomeId: e.target.value })}>
                              <option style={optionStyle} value="">Select outcome</option>
                              {missingOutcome && <option style={optionStyle} value={condition.outcomeId}>⚠ Missing outcome: {condition.outcomeId}</option>}
                              {outcomes.map((outcome) => <option key={outcome.id} style={optionStyle} value={outcome.id}>{clean(outcome.title || outcome.text || outcome.id)}</option>)}
                            </select>
                            {missingOutcome && <div style={{ color: "#fbbf24", fontSize: "0.62rem", lineHeight: 1.35, marginTop: "0.2rem" }}>The referenced outcome no longer exists. Pick another outcome before saving.</div>}
                          </div>
                        );
                      })()}
                      {definition.fields.includes("status") && (
                        <select aria-label="Institution membership status" style={selectStyle(styles, { flex: "0.8 1 9rem", width: "auto" })} value={clean(condition?.status) || "member"} onChange={(e) => patchCondition(index, conditionIndex, { status: e.target.value })}>
                          {INSTITUTION_MEMBER_STATUSES.map((status) => <option key={status} style={optionStyle} value={status}>{titleCase(status)}</option>)}
                        </select>
                      )}
                      {definition.fields.includes("kind") && (
                        <select aria-label="Subordination kind" style={selectStyle(styles, { flex: "0.8 1 9rem", width: "auto" })} value={clean(condition?.kind)} onChange={(e) => patchCondition(index, conditionIndex, { kind: e.target.value })}>
                          <option style={optionStyle} value="">Any relationship</option>
                          {PUPPET_KINDS.map((kind) => <option key={kind} style={optionStyle} value={kind}>{titleCase(puppetKindLabel(kind))}</option>)}
                        </select>
                      )}
                      <button type="button" className="oh-tap-row" style={buttonStyle(styles, { color: "#fecaca", flex: "0 0 auto" })} onClick={() => patchRules(index, { conditions: conditions.filter((_, row) => row !== conditionIndex) })}>
                        Remove
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
        </>}
        {panel==="impacts" && renderImpacts(event,index)}
        {panel==="outcomes" && <section data-scripted-event-outcomes="true">
          <div className="se-row">
            <div style={{flex:"1 1 22rem"}}>
              <strong>{isHistorical ? "Possible outcomes" : "Possible outcomes - choose one"}</strong>
              <div className="se-help">
                {rules.mode === "history" ? "Describe what each outcome needs. The game picks one eligible outcome by weight. If none qualify, the event is skipped." :
                  <>If you add outcomes, the game selects one when this event fires. Outcomes inherit the event wording mode. <strong>Weights set the odds.</strong> 3 / 1 / 1 means 60% / 20% / 20%.</>}
              </div>
            </div>
            <button type="button" className="oh-tap-row" style={buttonStyle(styles)} disabled={array(event.outcomes).length>=24} onClick={() => patchEvent(index, { outcomes: [...array(event?.outcomes), makeOutcome()] })}>+ Add outcome</button>
          </div>
          {array(event?.outcomes).length ? <div style={{ display: "grid", gap: "0.55rem", marginTop: "0.55rem" }}>
            {!array(event.outcomes).some((outcome) => outcomeWeight(outcome?.weight) > 0) && (
              <div style={{ color: "#fbbf24", fontSize: ".76rem", lineHeight: 1.4 }}>At least one outcome needs a weight above 0. If every weight is 0, this event will be skipped.</div>
            )}
            {array(event.outcomes).map((outcome, outcomeIndex) => {
              const chance = outcomeChanceText(event.outcomes, outcomeIndex);
              const hasText = Boolean(clean(outcome?.text));
              return (
                <div key={outcomeIndex} className="se-outcome">
                  <div className="se-row">
                    <strong>Outcome {outcomeIndex+1} <span>{rules.mode === "history" ? null : chance}</span></strong>
                    <label>Weight <input aria-label="Outcome weight" title="Relative chance compared with the other outcomes. 0 means this outcome can never be selected."
                      type="number" min="0" step="0.1" value={outcome.weight ?? 1}
                      onChange={e=>patchOutcome(index,outcomeIndex,{weight:Number(e.target.value)})}/></label>
                    <button type="button" className="se-button se-remove"
                      onClick={()=>patchEvent(index,{outcomes:event.outcomes.filter((_,row)=>row!==outcomeIndex)})}>Remove</button>
                  </div>
                  <details>
                    <summary>Outcome ID</summary>
                    <input aria-label="Outcome id" value={outcome.id || ""} maxLength={160}
                      onChange={e=>patchOutcome(index,outcomeIndex,{id:e.target.value})} placeholder="outcome-id"/>
                  </details>
                  <div style={{ marginTop: "0.45rem" }}>
                    <div style={{ alignItems: "center", display: "flex", gap: "0.5rem", justifyContent: "space-between" }}>
                      <label style={styles.fieldLabelStyle}>What happens</label>
                      {pickRegionsButton(() => openTextPicker(index, outcomeIndex))}
                    </div>
                    <textarea ref={(node) => { textAreas.current[`outcome-${index}-${outcomeIndex}`] = node; }} aria-label="Outcome text" rows={3} style={{...styles.inputStyle,resize:"vertical",width:"100%"}} value={outcome.text || ""} onChange={e=>patchOutcome(index,outcomeIndex,{text:e.target.value})} placeholder="What happens if this outcome is selected?" />
                  </div>
                  {!hasText && <small>Blank outcomes are discarded.</small>}
                  {rules.mode === "history" && <HistoryCriteria outcome value={outcome.criteria}
                    onChange={criteria => patchOutcome(index, outcomeIndex, {criteria})}
                    blocker={outcome.blocker} onBlockerChange={blocker => patchOutcome(index, outcomeIndex, {blocker})} />}
                  <div style={{ marginTop: "0.45rem" }}>
                    <label style={styles.fieldLabelStyle}>Impacts of this outcome</label>
                    <ScriptedImpactsEditor
                      idPrefix={`scripted-${event?.id || index}-${outcome.id || outcomeIndex}`}
                      rows={outcome?.impactRows}
                      history={rules.mode === "history"}
                      inheritedWar={array(event.impactRows).some(row=>isScriptedWarImpact(row.type))}
                      polityOptions={polityOptions}
                      world={world}
                      citySource={{scenarioId,customCities:Boolean(world?.customCities),renames:world?.cityRenames}}
                      styles={styles}
                      onChange={(rows) => patchOutcome(index, outcomeIndex, impactPatch(rows))}
                      onPickRegions={(rowIndex) => setRegionPicker({ kind: "impact", eventIndex: index, outcomeIndex, rowIndex })}
                    />
                  </div>
                </div>
              );
            })}
          </div> : null}
        </section>}
      </>
    );
  };

  const picker = regionPicker && (
    <Suspense fallback={null}>
      <ScriptedRegionPicker mapSource={pickerSource} initialSelected={pickerInitial}
        single={regionPicker.kind === "condition"} onDone={finishRegionPicker} onClose={()=>setRegionPicker(null)}/>
    </Suspense>
  );

  const tabs = [
    ["event","Event"],
    ["conditions","Conditions",array(selected?.event.trigger?.conditions).length],
    ["impacts","Impacts",array(selected?.event.impactRows).length],
    ["outcomes","Outcomes",array(selected?.event.outcomes).length],
    ...(isHistorical ? [["preview","Preview"]] : []),
  ];
  const workspace = (inline || managerOpen) && <div className="se-workspace">
    <aside className="se-timeline" data-empty={!events.length}>
      <header className="se-row">
        <h2>Event timeline</h2>
        <button type="button" className="se-button se-primary" aria-haspopup="dialog" onClick={()=>setTypeChoice({action:"new"})}>+ Add event</button>
      </header>
      <div className="se-filters">
        <input type="search" aria-label="Search scripted events" placeholder="Date, event or country"
          value={query} onChange={e=>{setQuery(e.target.value); choose("");}}/>
        <select aria-label="Filter scripted events" value={filterMode} onChange={e=>{setFilterMode(e.target.value); choose("");}}>
          <option style={optionStyle} value="all">All events</option>
          <option style={optionStyle} value="review">Needs review</option>
          <option style={optionStyle} value="standard">Standard events</option>
          <option style={optionStyle} value="history">History-dependent events</option>
          <option style={optionStyle} value="war">Wars</option>
          <option style={optionStyle} value="unconditional">No conditions</option>
          <option style={optionStyle} value="conditional">Has conditions</option>
          <option style={optionStyle} value="chance">Chance below 100%</option>
        </select>
        <select aria-label="Sort scripted events" value={sortDirection} onChange={e=>setSortDirection(e.target.value)}>
          <option style={optionStyle} value="asc">Oldest first</option>
          <option style={optionStyle} value="desc">Newest first</option>
        </select>
        {convertibleRows.length > 0 && <button type="button" className="se-button se-convert-open"
          aria-haspopup="dialog" onClick={openConversion}>
          <EventTypeMark history/> Convert standard events
        </button>}
      </div>
      <div ref={timelineList} className="se-list">
        {groupTimelineRows(visibleEvents,row=>row.event?.date).map((group,i)=><div key={group.label+i}>
          <h3>{group.label}</h3>
          {group.rows.map(({event,key,issues})=><button type="button" key={key} aria-pressed={selected?.key===key} onClick={()=>choose(key)}>
            <small>{clean(event.date)||"No date"}{event.endDate && " - "+event.endDate}
              {Object.keys(issues).length>0 && <em>Needs review</em>}
            </small>
            <strong data-no-translate>{eventTitle(event)}</strong>
            <span>{hasWar(event) && <b>War</b>}{eventRuleSummary(event)}</span>
            {event.trigger?.mode==="history" && <span className="se-timeline-mode"><EventTypeMark history/> History-dependent</span>}
          </button>)}
        </div>)}
        {!visibleEvents.length && <p>{events.length?"No scripted events match this view.":"No scripted events yet."}</p>}
      </div>
      <footer>
        {inline && onWorldDirectionChange && <label title="World direction must be enabled for scripted events to run.">
          <input type="checkbox" checked={worldDirectionEnabled} onChange={e=>onWorldDirectionChange(e.target.checked)}/> World direction
        </label>}
        <small>{visibleEvents.length} / {events.length}</small>
      </footer>
    </aside>
    <section className="se-inspector" onFocusCapture={()=>{if(selected) setExpandedKey(selected.key);}}>
      {inline && !worldDirectionEnabled && <div className="se-warning">World direction must be enabled for scripted events to run.</div>}
      {selected ? <React.Fragment key={selected.key}>
        <header className="se-row">
          <div className="se-heading">
            <button ref={typeButton} type="button" className="se-mode" aria-haspopup="dialog"
              disabled={!isHistorical && !selected.convertible}
              aria-label={"Change event type, " + typeName(isHistorical)}
              onClick={()=>setTypeChoice({action:"change",key:selected.key})}>
              <EventTypeMark history={isHistorical}/>{isHistorical || selected.convertible ? typeName(isHistorical) : "Unsupported trigger"}
              <svg width="12" height="8" viewBox="0 0 12 8" aria-hidden="true"><path d="M1 1l5 5 5-5" fill="none" stroke="currentColor" strokeWidth="1.5"/></svg>
            </button>
            <h2 data-no-translate>{eventTitle(selected.event)}</h2>
            <small>{clean(selected.event.date)||"No date"} &middot; {eventRuleSummary(selected.event)}</small>
            {hidden && <div role="status">Selected event is outside the current filter.</div>}
          </div>
          <div className="se-actions">
            {confirmRemove ? <>
              <button type="button" className="se-button" onClick={()=>setConfirmRemove(false)}>Cancel</button>
              <button type="button" className="se-button se-remove" onClick={()=>removeEvent(selected.index)}>Confirm removal</button>
            </> : <>
              <button type="button" className="se-button" onClick={()=>duplicateEvent(selected.index)}>Duplicate</button>
              <button type="button" className="se-button se-remove" onClick={()=>setConfirmRemove(true)}>Remove</button>
            </>}
          </div>
        </header>
        <nav className="se-tabs" aria-label="Event sections">
          {tabs.map(([key,label,count])=><button type="button" key={key} aria-pressed={panel===key}
            className={key==="preview" ? "se-preview-tab" : undefined}
            onClick={()=>showPanel(key)} title={selected.issues[key]}>
            {label}{count!=null && <small>{count}</small>}{selected.issues[key] && <em aria-label="Needs review">!</em>}
          </button>)}
        </nav>
        <div ref={authoringPane} className="se-body">
          {selected.issues[panel] && (panel!=="event" || selected.event.date || selected.event.text) && (panel!=="impacts" || !array(selected.event.impactRows).some(row=>isScriptedWarImpact(row.type))) && <div className="se-warning" role="status">{selected.issues[panel]}</div>}
          {renderEventEditor(selected.event,selected.index)}
        </div>
      </React.Fragment> : !events.length ? <div className="se-type-empty"><EventTypes inline onChoose={chooseType}/></div> : <div className="se-empty">
        <h2>Scripted events</h2>
        <p>No scripted events match this view.</p>
        {events.length>0 && <button className="se-button" type="button" onClick={()=>{setFilterMode("all");setQuery("");}}>Clear filters</button>}
      </div>}
    </section>
    {picker}
    {typeChoice?.action === "convert" ? <HistoryConversionDialog
      rows={typeChoice.rows} filtered={Boolean(clean(query)) || !["all","standard"].includes(filterMode)}
      stale={typeChoice.rows.some(row => events[row.index] !== row.event)}
      onDismiss={()=>setTypeChoice(null)} onConvert={convertToHistory}/>
      : typeChoice && <EventTypeDialog current={typeChoice.action==="change" ? (isHistorical ? "history" : "rules") : null}
      onDismiss={()=>setTypeChoice(null)} onChoose={chooseType}/>}
  </div>;

  if (inline) return workspace;
  const manager = managerOpen && typeof document !== "undefined" ? createPortal(
    <div role="dialog" aria-modal="true" aria-label="Scripted Events manager" className="se-overlay"
      onMouseDown={e=>{if(e.currentTarget===e.target && !regionPicker) setManagerOpen(false);}}>
      <div className="se-manager">
        <header className="se-row">
          <h2>Scripted Events</h2>
          <button type="button" className="se-button" onClick={()=>setManagerOpen(false)}>Done</button>
        </header>
        {workspace}
      </div>
    </div>, document.body
  ) : null;
  return (
    <div data-no-translate style={{ minWidth: 0 }}>
      <div style={{ alignItems: "center", background: "rgba(255,255,255,0.025)", border: "1px solid rgba(255,255,255,0.08)", borderRadius: "12px", display: "flex", flexWrap: "wrap", gap: "0.7rem", justifyContent: "space-between", padding: "0.72rem 0.75rem" }}>
        <div style={{ minWidth: 0 }}>
          <div style={{ color: "rgba(255,255,255,0.9)", fontSize: "0.82rem", fontWeight: 800 }}>{events.length} scripted event{events.length === 1 ? "" : "s"}</div>
          <div style={{ color: "rgba(255,255,255,0.45)", fontSize: "0.68rem", marginTop: "0.18rem" }}>{rangeText}</div>
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: "0.4rem" }}>
          {isGame && overridden && (
            <button type="button" className="oh-tap-row" style={buttonStyle(styles)} onClick={onUseScenarioDefault}>Use scenario default</button>
          )}
          <button type="button" className="oh-tap-row" style={buttonStyle(styles, { background: "rgba(255,255,255,0.09)" })} onClick={() => setManagerOpen(true)}>Manage scripted events</button>
        </div>
      </div>
      {manager}
    </div>
  );
};

export default ScriptedEventsEditor;
