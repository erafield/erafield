/*! erafield | Country-specific starting and scripted military modifiers. AGPL-3.0-or-later (see LICENSE). */
import React, { useState } from "react";
import { MILITARY_EFFECTS as effectNames } from "../../runtime/militaryModifiers.js";
import { EFFECT_LABELS, ICON_LABELS, ModifierIcon, effectText, effectFactorText, effectUnit } from "./MilitaryModifierLabels.jsx";
import { modifierRatingPreview, newModifier } from "./designerModifierDraft.js";
import "./designerMilitaryModifiers.css";

const directHints = {
  attack: "Applies to land attacks in battle.",
  defence: "Applies to land defence in battle.",
  speed: "Changes how far units move each day. At -100% they stop until the penalty lifts.",
  reinforcement: "Changes how quickly replacements reach divisions, subject to available manpower.",
  supplyUse: "Changes upkeep for raised divisions. Positive values cost more.",
  deliveries: "Changes incoming deliveries of tracked ground equipment.",
};

function EffectHint({ field, value, profile, settings }) {
  const { mechanics, technologyWeight } = settings;
  if (Object.hasOwn(directHints, field)) return <small>
    {value !== "" && Number.isSafeInteger(Number(value)) && <b data-no-translate>{effectFactorText(Number(value))}</b>}
    {directHints[field]}
  </small>;
  if (field !== "readiness" && !mechanics.military) return <small>Warfare rules use common ratings for all countries.</small>;
  if (profile.error) return <small>Check the military profile to see a preview.</small>;
  const preview = modifierRatingPreview(profile.military, field, value);
  if (!preview) return null;
  if (preview.base === null) return <small>Set a readiness rating before applying this effect.</small>;
  if (!preview.base && ["land", "air", "sea"].includes(field)) return <small>A service rated zero stays unavailable.</small>;
  return <small>
    <b data-no-translate>{preview.base} → {preview.current}</b>
    {field === "readiness" ? "Readiness measures preparedness separately from military potential."
      : technologyWeight === 0 ? "Only manpower and war weariness count towards military potential in this scenario."
      : field === "air" && !mechanics.air ? "Air power is excluded from this ranking."
      : "This rating contributes to military potential."}
  </small>;
}

function Effects({ item, patch, profile, settings }) {
  const values = item.effects;
  const available = effectNames.filter(key => !Object.hasOwn(values, key));
  const change = (key, next, value) => {
    // Keep an edited row and its preview in place when changing the stat.
    const effects = {};
    for (const [field, amount] of Object.entries(values)) {
      if (field !== key) effects[field] = amount;
      else if (next) effects[next] = value;
    }
    if (!key && next) effects[next] = value;
    patch({ effects });
  };
  return <div className="oh-mod-effects">
    {Object.entries(values).map(([field, value]) => (
      <div key={field}>
        <select aria-label="Military effect" value={field} onChange={event => change(field, event.target.value, value)}>
          {effectNames.map(key => <option key={key} value={key} disabled={key !== field && !available.includes(key)}>{EFFECT_LABELS[key]}</option>)}
        </select>
        <input aria-label={EFFECT_LABELS[field]} type="number" step={1} value={value}
          onChange={event => change(field, field, event.target.value)} />
        <small data-no-translate>{effectUnit(field)}</small>
        <button type="button" aria-label="Remove effect" disabled={Object.keys(values).length === 1}
          onClick={() => change(field, "")}>×</button>
        <div className="oh-mod-preview" aria-live="polite"><EffectHint {...{ field, value, profile, settings }} /></div>
      </div>
    ))}
    {available.length > 0 && <button type="button" onClick={() => change("", available[0], -5)}>+ Add effect</button>}
  </div>;
}

export default function DesignerMilitaryModifiers({ draft, onChange, blocked, rulesChanged, profile, settings }) {
  const [opened, setOpened] = useState("");
  const change = rows => onChange({ ...draft, rows });
  const add = () => {
    const item = newModifier(draft.owner);
    change([...draft.rows, item]);
    setOpened(item.id);
  };
  return <section className="oh-military-card oh-mod-editor">
    <header><h2>Military modifiers</h2>
      <button type="button" disabled={blocked || rulesChanged} onClick={add}>+ Add modifier</button>
    </header>
    {rulesChanged && <p role="status">Save your changes to warfare rules before editing modifiers.</p>}
    {!draft.rows.length && <p>Give this country a bonus or penalty at campaign start or through a scripted event.</p>}
    {draft.rows.map(item => {
      const edit = opened === item.id;
      const patch = fields => change(draft.rows.map(row => row === item ? { ...item, ...fields } : row));
      return <article key={item.id}>
        <button type="button" className="oh-mod-summary" disabled={blocked} aria-expanded={edit}
          onClick={() => setOpened(edit ? "" : item.id)}>
          <ModifierIcon icon={item.icon} />
          <span><strong>{item.name ? <span data-no-translate>{item.name}</span> : "New modifier"}</strong>
            <small>{item.activation === "event" ? "Scripted event" : "Campaign start"} · {Number(item.durationDays) > 0
              ? <><span data-no-translate>{item.durationDays}</span> days</> : "No expiry"}</small>
          </span>
          <span>{edit ? "Close" : "Edit"}</span>
        </button>
        {!edit ? <div className="oh-mod-chips">{Object.entries(item.effects).map(([key, value]) =>
          <span key={key}>{EFFECT_LABELS[key]} <b data-no-translate>{effectText(key, value)}</b></span>)}</div>
          : <fieldset disabled={blocked || rulesChanged}>
            <div className="oh-mod-pair">
              <label>Name<input maxLength={80} value={item.name} onChange={e => patch({ name: e.target.value })} /></label>
              <label>Icon<select value={item.icon} onChange={e => patch({ icon: e.target.value })}>
                {Object.entries(ICON_LABELS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
              </select></label>
            </div>
            <label>Description<textarea rows={2} maxLength={500} value={item.description}
              onChange={e => patch({ description: e.target.value })} /></label>
            <div className="oh-mod-pair">
              <label>Activation<select value={item.activation} onChange={e => patch({ activation: e.target.value })}>
                <option value="start">Campaign start</option><option value="event">Scripted event</option>
              </select></label>
              <label>Days (0 for no expiry)<input type="number" min={0} step={1} value={item.durationDays}
                onChange={e => patch({ durationDays: e.target.value })} /></label>
            </div>
            <div className="oh-mod-guide">
              <strong>Effect preview</strong>
              <small>Points change ratings on a 0 to 100 scale. Percentages affect combat, movement or logistics directly.</small>
              <small>This preview shows one modifier. In play, bonuses and penalties add together. A total of -100% or less reduces the effect to zero.</small>
            </div>
            <Effects {...{ item, patch, profile, settings }} />
            <label>Removal project (optional)<textarea rows={2} maxLength={500} value={item.remedy}
              onChange={e => patch({ remedy: e.target.value })} /></label>
            <small>Describe the project that can end this modifier. Leave blank to disable project removal.</small>
            <button type="button" onClick={() => change(draft.rows.filter(row => row !== item))}>Delete modifier</button>
          </fieldset>}
      </article>;
    })}
  </section>;
}
