/*! erafield | Scenario ground equipment. AGPL-3.0-or-later (see LICENSE). */
import React, { useState } from "react";
import { uiString } from "../../runtime/translator.js";
import { GROUND_KINDS, normalizeGroundRules } from "../../runtime/fronts/groundEquipment.js";
import { AcceptedNumber, CountryPicker } from "./DesignerMilitaryControls.jsx";
import DisclosureChevron from "./DisclosureChevron.jsx";

const names = { armour: "Armour", artillery: "Artillery", transport: "Transport", airDefence: "Air defence" };
const roles = [["infantry", "Infantry"], ["armour", "Armoured"], ["artillery", "Artillery"]];
const fold = owner => owner.trim().toLowerCase();
const ruleFor = (rows, owner) => rows.find(r => fold(r.owner) === fold(owner));
const limit = key => key === "stock" ? 100000000 : 10000;
const grid = { display: "grid", gap: ".4rem", gridTemplateColumns: "repeat(auto-fit,minmax(min(100%,7rem),1fr))" };

function figures(rule, kind) {
  const values = { stock: rule?.stock[kind] ?? "" };
  for (const [base] of roles) values[base] = rule?.templates[base]?.[kind] ?? "";
  return values;
}

// Incomplete inputs stay in the local draft. Only a complete category, or
// an explicit reset, may replace something already in the scenario.
export function changeGroundCategory(rows, owner, kind, values) {
  if (!owner.trim() || !GROUND_KINDS.includes(kind)) return null;
  const prior = ruleFor(rows, owner);
  if (!prior && rows.length >= 512) return null;
  if (values !== null) {
    for (const key of ["stock", ...roles.map(([base]) => base)]) {
      const n = values[key];
      if (key !== "stock" && n === "") continue;
      if (!Number.isSafeInteger(n) || n < 0 || n > limit(key)) return null;
    }
    if (!roles.some(([base]) => values[base] > 0)) return null;
  }
  const stock = { ...prior?.stock }, templates = {};
  if (values) stock[kind] = values.stock;
  else delete stock[kind];
  for (const [base] of roles) {
    const row = { ...prior?.templates[base] };
    if (values?.[base]) row[kind] = values[base];
    else delete row[kind];
    if (Object.keys(row).length) templates[base] = row;
  }
  const next = { owner: prior?.owner ?? owner, stock, templates };
  return normalizeGroundRules(prior ? rows.map(r => r === prior ? next : r) : [...rows, next]);
}

export default function GroundEquipmentEditor({ settings, countries = [], flags, patch, busy }) {
  const rows = settings.groundEquipment ?? [];
  const [owner, select] = useState(rows[0]?.owner ?? "");
  const [kind, choose] = useState(Object.keys(rows[0]?.stock ?? {})[0] ?? "armour");
  const [pending, setPending] = useState(null);
  const known = ruleFor(rows, owner);
  const locked = !known && rows.length >= 512;
  const values = pending ?? figures(known, kind);
  const configured = known?.stock[kind] != null;
  const options = countries.slice();
  const ids = new Set(countries.map(c => fold(c.code)));
  for (const { owner: code } of rows) if (!ids.has(fold(code))) options.push({ code, name: code });

  const accept = (key, raw) => {
    const value = raw.trim() === "" ? "" : Number(raw);
    if (value !== "" && (!Number.isSafeInteger(value) || value < 0 || value > limit(key))) return false;
    const updated = { ...values, [key]: value };
    const next = changeGroundCategory(rows, owner, kind, updated);
    if (next) patch({ groundEquipment: next });
    setPending(next || (!configured && Object.values(updated).every(n => n === "")) ? null : updated);
    return true;
  };
  const reset = () => {
    if (!pending) patch({ groundEquipment: changeGroundCategory(rows, owner, kind, null) });
    setPending(null);
  };
  const control = (key, label) => <div key={key} style={{ minWidth: 0 }}>
    <small className="oh-war-muted">{uiString(label)}</small>
    <AcceptedNumber aria-label={uiString(names[kind]) + " · " + uiString(label)}
      disabled={busy || locked} value={values[key]} min={0} max={limit(key)} step={1}
      placeholder={key === "stock" ? uiString("Unknown") : "—"} onAccept={raw => accept(key, raw)} />
  </div>;

  return <details className="oh-military-card oh-war-outcomes">
    <summary><span><strong>Ground equipment</strong>
      <small>{rows.length ? uiString("Countries configured · {{count}}", { count: rows.length }) :
        uiString("National stocks and requirements per formation")}</small>
    </span><DisclosureChevron className="oh-war-disclosure" /></summary>
    <p>Starting stock includes equipment already in the field. Leave a category blank for unknown counts. Zero means the country starts with none.</p>
    <CountryPicker label="Choose a country for ground equipment" value={owner} countries={options} flags={flags}
      disabled={busy || !!pending} allowCustom={false} onChange={code => {
        select(code);
        choose(Object.keys(ruleFor(rows, code)?.stock ?? {})[0] ?? "armour");
      }} />
    {owner && <div key={JSON.stringify([owner, kind])} style={{ display: "grid", gap: ".5rem", marginTop: ".5rem" }}>
      <div className="oh-war-era" style={{ gridTemplateColumns: "repeat(4,minmax(0,1fr))" }}
        role="group" aria-label={uiString("Equipment category")}>
        {GROUND_KINDS.map(k => <button key={k} type="button" disabled={busy || !!pending}
          aria-pressed={kind === k} onClick={() => choose(k)}>
          {uiString(names[k])}<small data-no-translate style={{ display: "block", marginTop: ".2rem" }}>
            {known?.stock[k] ?? "—"}</small>
        </button>)}
      </div>
      {locked ? <p role="alert">Remove a country's existing settings before adding another country.</p> :
        <div className="oh-war-metric">
          {control("stock", "Starting stock")}
          <strong className="oh-war-label">Units per full formation</strong>
          <div style={grid}>{roles.map(([base, label]) => control(base, label))}</div>
          <div className="oh-war-metric-footer">
            {pending ? <small role="status">Enter stock and at least one positive requirement to update the scenario.</small> :
              <small>Blank requirements mean the formation uses none.</small>}
            <button type="button" disabled={busy || (!pending && !configured)} onClick={reset}>
              {pending ? uiString("Cancel") : uiString("Reset category")}
            </button>
          </div>
        </div>}
    </div>}
  </details>;
}
