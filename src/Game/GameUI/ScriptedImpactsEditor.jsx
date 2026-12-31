/*! Open Historia — a scripted event's impacts, written as rows instead of prose © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
import ScriptedWarEditor from "./ScriptedWarEditor.jsx";
import { normalizeMilitaryModifiers } from "../../runtime/militaryModifiers.js";
import { EFFECT_LABELS, effectText } from "./MilitaryModifierLabels.jsx";
import ColorPicker from "../../runtime/ColorPicker.jsx";
import { ExpectedIncumbent } from "./ScriptedHistory.jsx";
import React, {useEffect,useState} from "react";
import { downloadScenarioJsonAsset } from "../../runtime/library.js";
import { capitalCityOptions } from "../../runtime/capitalSeats.js";
import {
  SCRIPTED_IMPACT_LIMIT,
  SCRIPTED_IMPACT_TYPES,
  scriptedImpactProblems,
  scriptedImpactType,
  isNativeScriptedImpact,
  isScriptedWarImpact, scriptedWarTransition,
} from "../../../server/scriptedImpacts.js";
import { scriptedMilitaryModifier, combineWarRows, warRowIssue, regionNameList, scriptedEventPartyOptions, scriptedEventPickerLabel, scriptedEventPickerValue } from "./scriptedEventAuthoring.js";

const array = (value) => (Array.isArray(value) ? value : []);
const optionStyle = { backgroundColor: "#1a1b1f", color: "#f8fafc" };

const TYPE_LABELS = {
  transfer: "Regions change hands",
  independence: "A new country gains regions",
  control: "Regions are occupied",
  contest: "Regions become contested",
  clear_contest: "Fighting over regions ends",
  claim: "A country claims regions",
  drop_claim: "A country drops its claim",
  clear_country_claims: "Remove all claims on a country's territory",
  annex: "A country is annexed",
  dissolve: "A country is dissolved",
  create: "A new country is founded",
  rename: "A country is renamed",
  leader: "New leader or government",
  appoint_officeholder: "Appoint officeholder",
  vacate_office: "Vacate office",
  set_party_seats: "Set party seats",
  set_party_support: "Set party support",
  dissolve_party: "Dissolve party",
  relocate_capital: "Change a polity capital",
  start_war: "Start a war",
  join_war: "Join an existing war",
  ceasefire_war: "Agree a ceasefire",
  resume_war: "Resume fighting",
  end_war: "Make peace",
  military_modifier: "Change a military modifier",
  install_puppet: "Make a polity subordinate",
};

const categories = [
  ["Territory", ["transfer","independence","control","contest","clear_contest","claim","drop_claim","clear_country_claims"]],
  ["Countries", ["create","rename","annex","dissolve","relocate_capital"]],
  ["War and diplomacy", ["start_war","join_war","ceasefire_war","resume_war","end_war","install_puppet","military_modifier"]],
  ["Government", ["leader","appoint_officeholder","vacate_office","set_party_seats","set_party_support","dissolve_party"]],
];

const fieldLabel = (type, field) => {
  if (field === "regions") return "Regions";
  if (field === "from") return "From (optional)";
  if (field === "color") return "Colour";
  if (field === "ally") return "Country to support";
  if (field === "days") return "Duration in days (optional)";
  if (field === "actor" && type === "resume_war") return "Country breaking the truce";
  if (field === "actor" && scriptedWarTransition(type)) return "First country";
  if (field === "actor" && type === "join_war") return "Joining country";
  if (field === "actor") return type === "start_war" ? "Declaring country" : "Attacker";
  if (field === "opponent") return "Opposing country";
  if (field === "cityId") return "New capital";
  if (field === "warTitle") return "War name (optional)";
  if (field === "overlord") return "Overlord";
  if (field === "kind") return "Relationship";
  if (field === "loyalty") return "Loyalty (0-100)";
  if (field === "secrecy") return "Visibility";
  if (field === "leader") return "New leader";
  if (field === "office") return "Office";
  if (field === "partyId") return "Party";
  if (field === "seats") return "Legislative seats";
  if (field === "percent") return "Popular support (%)";
  if (field === "government") return "New government";
  if (field === "to") {
    if (type === "control") return "Occupier";
    if (type === "annex") return "Annexed by";
    if (type === "dissolve") return "Its land goes to";
    return "New owner";
  }
  if (field === "claimant") {
    if (type === "clear_contest") return "Only this side (optional)";
    if (type === "clear_country_claims") return "Only this claimant (optional)";
    return "Claimant";
  }
  if (field === "polity") return type === "install_puppet" ? "Subordinate country" : "Country";
  if (field === "name") return type === "rename" ? "New name" : "New country's name";
  return field;
};

const PolityInput = ({ ariaLabel, listId, options, styles, value, onChange }) => (
  <input
    aria-label={ariaLabel}
    list={listId}
    placeholder="Search country"
    style={{ ...styles.inputStyle, boxSizing: "border-box", minWidth: 0, width: "100%" }}
    value={scriptedEventPickerLabel(value, options)}
    onChange={(event) => onChange(scriptedEventPickerValue(event.target.value, options))}
  />
);

const CapitalCityInput = ({ value, cityName, options, loading, failed, styles, onChange }) => {
  const [query, setQuery] = useState("");
  const matches = options.filter((c) => c.name.toLowerCase().includes(query.toLowerCase())).slice(0, 80);
  const selected = options.find((c) => c.id === value);
  const shown = selected && !matches.some((c) => c.id === selected.id) ? [selected, ...matches] : matches;
  return (
    <div style={{ display: "grid", gap: 4 }}>
      <input
        aria-label="Search map cities"
        placeholder="Search map cities"
        style={styles.inputStyle}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      <select
        aria-label="New capital"
        style={{ ...styles.inputStyle, width: "100%" }}
        value={value || ""}
        disabled={loading || failed}
        onChange={(e) => {
          const c = options.find((city) => city.id === e.target.value);
          onChange({ cityId: c?.id || "", cityName: c?.name || "" });
        }}
      >
        <option value="">{loading ? "Loading cities..." : failed ? "Scenario city layer required" : "Choose a city"}</option>
        {value && !selected && <option value={value}>{cityName || value} (unresolved)</option>}
        {shown.map((city) => (
          <option key={city.id} value={city.id} style={optionStyle}>
            {city.name} ({city.coordinates.map((n) => n.toFixed(2)).join(", ")})
          </option>
        ))}
      </select>
      <span style={{ fontSize: "0.62rem", color: "var(--oh-grey-muted, rgba(255,255,255,0.55))" }}>
        Uses the scenario map&apos;s city identity. Duplicate original names are not selectable.
      </span>
    </div>
  );
};

function ScriptedModifier({ row, world, polityOptions, onChange }) {
  const definitions = normalizeMilitaryModifiers(world.warSettings?.militaryModifiers);
  const selected = scriptedMilitaryModifier(row, world, definitions);
  const field = { display: "grid", gap: ".35rem", minWidth: 0 };
  return <>
    <div className="se-impact-fields">
      <label style={field}>Action
        <select aria-label="Modifier action" value={row.operation || ""} onChange={event => onChange({ operation: event.target.value })}>
          {!row.operation && <option value="">Select an action</option>}
          <option value="activate">Activate</option>
          <option value="remove">Remove</option>
        </select>
      </label>
      <label style={field}>Military modifier
        <select aria-label="Military modifier" value={selected?.id ?? ""} onChange={event => {
          const item = definitions.find(definition => definition.id === event.target.value);
          onChange({ polity: item?.owner ?? "", modifierId: item?.id ?? "" });
        }}>
          <option value="">Select a modifier</option>
          {definitions.map(item => <option data-no-translate key={item.id} value={item.id}>
            {scriptedEventPickerLabel(item.owner, polityOptions)} · {item.name}
          </option>)}
        </select>
      </label>
    </div>
    {!definitions.length ? <div className="se-help">Create a modifier under Military → Forces and save the profile first.</div>
      : !selected && row.modifierId ? <div className="se-warning">This country's modifier is unavailable. Choose a replacement.</div>
        : selected && <div className="se-help" style={{ display: "flex", flexWrap: "wrap", gap: ".25rem 1rem", marginTop: ".65rem" }}>{Object.entries(selected.effects).map(([field, value]) =>
          <span key={field}>{EFFECT_LABELS[field]} <b data-no-translate>{effectText(field, value)}</b>{" "}</span>)}</div>}
  </>;
}

const ScriptedImpactsEditor = ({ idPrefix, history = false, rows: rowsInput, inheritedWar = false, polityOptions = [], world = {}, citySource = {}, styles, onChange, onPickRegions }) => {
  const rows = array(rowsInput);
  const needsCities = rows.some((row) => row.type === "relocate_capital");
  const { scenarioId = "", renames } = citySource;
  const [cities, setCities] = useState({ options: [], loading: false, failed: false });
  useEffect(() => {
    if (!needsCities) return undefined;
    let cancelled = false;
    (async () => {
      setCities({ options: [], loading: true, failed: false });
      try {
        // Only the scenario-owned city layer is an authoritative runtime city
        // catalog. The global town seed includes cities not on this map.
        const data = scenarioId ? await downloadScenarioJsonAsset(scenarioId, "citiesGeojson") : null;
        if (!data) throw new Error("City map unavailable");
        if (!cancelled) setCities({ options: capitalCityOptions(data, renames), loading: false, failed: false });
      } catch {
        if (!cancelled) setCities({ options: [], loading: false, failed: true });
      }
    })();
    return () => { cancelled = true; };
  }, [needsCities, scenarioId, renames]);
  const problems = scriptedImpactProblems(rows);
  const hasWar = rows.some(row=>isScriptedWarImpact(row.type));
  const warTaken = inheritedWar || hasWar;
  const combined = combineWarRows(rows);
  const warIssue = inheritedWar && hasWar ? "The event already has a war impact. Move the other one to a separate event." : warRowIssue(rows, world);
  const options = current => categories.map(([group, types]) => (
    <optgroup key={group} label={group}>
      {types.map(type=><option key={type} value={type} style={optionStyle}
        disabled={isScriptedWarImpact(type) && !isScriptedWarImpact(current) && warTaken}>{TYPE_LABELS[type]}</option>)}
    </optgroup>
  ));
  const listId = `${idPrefix}-impact-polities`;
  const patchRow = (index, patch) => onChange(rows.map((row, at) => {
    if (at !== index) return row;
    const updated = { ...row, ...patch };
    if (row.type === "vacate_office" && (row.polity !== updated.polity || row.office !== updated.office))
      delete updated.expectedIncumbent;
    return updated;
  }));
  const setType = (index, type) => {
    const definition = scriptedImpactType(type);
    if (!definition) return;
    const current = rows[index] || {};
    const next = { type };
    for (const field of definition.fields) {
      if (field === "regions") next.regions = array(current.regions);
      else if (current[field] !== undefined) next[field] = current[field];
    }
    if (type === "military_modifier") Object.assign(next, { polity: "", modifierId: "", operation: "activate" });
    if (type === "start_war") Object.assign(next, {sides:[[],[]], rivalries:[[0,1]]});
    if (type === "install_puppet") {
      next.kind ||= "client";
      next.loyalty ||= "50";
      next.secrecy ||= "open";
    }
    onChange(index === rows.length ? [...rows, next] : rows.map((row, at) => (at === index ? next : row)));
  };
  const buttonStyle = { ...styles.actionButtonStyle, minHeight: "2rem", padding: "0 0.65rem" };

  return (
    <div className="se-impacts">
      <div className="se-add-impact">
        <select aria-label="Add impact" value="" disabled={rows.length >= SCRIPTED_IMPACT_LIMIT}
          onChange={event=>setType(rows.length, event.target.value)}>
          <option value="" disabled style={optionStyle}>+ Add impact</option>
          {options("")}
        </select>
        {!warTaken && rows.length < SCRIPTED_IMPACT_LIMIT && <button className="se-button" type="button"
          onClick={()=>setType(rows.length,"start_war")}>+ Start a war</button>}
        {rows.length >= SCRIPTED_IMPACT_LIMIT && <small>Impact limit reached</small>}
      </div>
      {warIssue && <div role="status" className="se-warning">
        {warIssue}
        {combined && !inheritedWar && <div>
          Each country stays independent. Only the listed pairs fight.
          <button type="button" className="se-button" onClick={()=>onChange(combined)}>Combine into one war</button>
        </div>}
      </div>}
      <datalist id={listId}>
        {polityOptions.map((option) => <option key={option.id} label={option.id} value={option.label} />)}
      </datalist>
      {rows.map((row, index) => {
        const definition = scriptedImpactType(row?.type) || SCRIPTED_IMPACT_TYPES[0];
        const { missing, repeated } = problems[index] || { missing: [], repeated: [] };
        const needed = missing.map((field) => fieldLabel(definition.type, field)).join(", ");
        return (
          <div key={idPrefix+"-impact-"+index+"-"+definition.type} data-scripted-impact-row="true" className="se-impact">
            <div className="se-impact-header">
              <select aria-label="Impact type" value={definition.type} onChange={(event) => setType(index, event.target.value)}>
                {options(definition.type)}
              </select>
              <button type="button" className="se-button se-remove" onClick={() => onChange(rows.filter((_, at) => at !== index))}>
                Remove
              </button>
            </div>
            {definition.type === "military_modifier" ? (
              <ScriptedModifier row={row} world={world} polityOptions={polityOptions} onChange={patch=>patchRow(index,patch)} />
            ) : definition.type === "start_war" ? (
              <ScriptedWarEditor row={row} options={polityOptions} onChange={patch=>patchRow(index,patch)}/>
            ) : <div className="se-impact-fields">
              {definition.fields.map((field) => {
                const label = fieldLabel(definition.type, field);
                if (field === "days") return (
                  <label key={field} style={{ ...styles.fieldLabelStyle, flex: "1 1 10rem", minWidth: 0 }}>
                    {label}
                    <input aria-label={label} inputMode="numeric" placeholder="Indefinite"
                      style={{ ...styles.inputStyle, boxSizing: "border-box", width: "100%" }} value={row.days ?? ""}
                      onChange={event => patchRow(index, {days: event.target.value})} />
                  </label>
                );
                if (field === "regions") {
                  const regions = array(row.regions);
                  return (
                    <div key={field} style={{ flex: "2 1 16rem", minWidth: 0 }}>
                      <label style={styles.fieldLabelStyle}>{label}</label>
                      <div style={{ alignItems: "center", display: "flex", gap: "0.38rem", minWidth: 0 }}>
                        <button type="button" className="oh-tap-row" style={{ ...buttonStyle, flex: "0 0 auto" }} onClick={() => onPickRegions(index)}>
                          {regions.length ? `Pick on map (${regions.length})` : "Pick on map"}
                        </button>
                        <span data-no-translate title={regionNameList(regions)} style={{ color: "rgba(255,255,255,0.62)", fontSize: "0.7rem", minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                          {regionNameList(regions)}
                        </span>
                      </div>
                    </div>
                  );
                }
                if (field === "color") {
                  return (
                    <div key={field} style={{ flex: "0 0 4.5rem" }}>
                      <label style={styles.fieldLabelStyle}>{label}</label>
                      <ColorPicker aria-label={label} style={{ ...styles.inputStyle, boxSizing: "border-box", cursor: "pointer", padding: "0.1rem", width: "100%" }} value={row.color || "#808080"} onChange={nextColor => patchRow(index, { color: nextColor })} />
                    </div>
                  );
                }
                if(field==="cityId")return (
                  <div key={field} style={{flex:"2 1 16rem",minWidth:0}}>
                    <label style={styles.fieldLabelStyle}>{label}</label>
                    <CapitalCityInput value={row.cityId} cityName={row.cityName} {...cities} styles={styles} onChange={patch=>patchRow(index,patch)}/>
                  </div>
                );
                if (field === "partyId") {
                  const parties = scriptedEventPartyOptions(world, row.polity);
                  return (
                    <div key={field} style={{flex:"2 1 12rem",minWidth:0}}>
                      <label style={styles.fieldLabelStyle}>{label}</label>
                      <select aria-label={label} style={{...styles.inputStyle,width:"100%"}} value={row.partyId || ""} onChange={event=>patchRow(index,{partyId:event.target.value})}>
                        <option value="">{parties.length ? "Choose a party" : "No known parties in this country"}</option>
                        {row.partyId && !parties.some(p=>p.id===row.partyId) && <option value={row.partyId}>{row.partyId} (unresolved)</option>}
                        {parties.map(p=><option key={p.id} value={p.id} style={optionStyle}>{p.label} ({p.id})</option>)}
                      </select>
                    </div>
                  );
                }
                if (field === "office" || field === "kind" || field === "secrecy") {
                  const values = field === "office"
                    ? [["headOfState","Head of state"],["headOfGovernment","Head of government"]]
                    : field === "kind"
                    ? [["client","Client state"],["protectorate","Protectorate"],["satellite","Puppet state"]]
                    : [["open","Public"],["covert","Covert"]];
                  return (
                    <div key={field} style={{ flex: "1 1 10rem", minWidth: 0 }}>
                      <label style={styles.fieldLabelStyle}>{label}</label>
                      <select aria-label={label} style={{...styles.inputStyle,width:"100%"}} value={row[field] || ""} onChange={event=>patchRow(index,{[field]:event.target.value})}>
                        <option value="">Select impact value</option>
                        {values.map(([value,name])=><option key={value} value={value} style={optionStyle}>{name}</option>)}
                      </select>
                    </div>
                  );
                }
                const polityField = ["to", "from", "actor", "claimant", "polity", "overlord", "opponent", "ally"].includes(field);
                return (
                  <div key={field} style={{ flex: "1 1 10rem", minWidth: 0 }}>
                    <label style={styles.fieldLabelStyle}>{label}</label>
                    {polityField ? (
                      <PolityInput ariaLabel={label} listId={listId} options={polityOptions} styles={styles} value={row[field] || ""} onChange={(value) => patchRow(index, { [field]: value, ...(field === "polity" && definition.fields.includes("partyId") && value !== row.polity ? {partyId:""} : {}) })} />
                    ) : (
                      <input aria-label={label} inputMode={field === "seats" ? "numeric" : field === "percent" ? "decimal" : undefined} maxLength={definition.type === "appoint_officeholder" && field === "leader" ? 160 : undefined} style={{ ...styles.inputStyle, boxSizing: "border-box", minWidth: 0, width: "100%" }} value={row[field] || ""} onChange={(event) => patchRow(index, { [field]: event.target.value })} />
                    )}
                  </div>
                );
              })}
            </div>}
            {history && definition.type === "vacate_office" && <ExpectedIncumbent
              row={row} world={world} onChange={expectedIncumbent => patchRow(index, { expectedIncumbent })} />}
            {missing.length > 0 && !isScriptedWarImpact(definition.type) && definition.type !== "military_modifier" && (
              <div style={{ color: "#fbbf24", fontSize: "0.62rem", lineHeight: 1.35, marginTop: "0.25rem" }}>
                {isNativeScriptedImpact(definition.type)
                  ? <>Required or invalid: {needed}. An incomplete native outcome blocks the scripted event's turn.</>
                  : <>Still needed: {needed}. This impact is left out until it is complete.</>}
              </div>
            )}
            {scriptedWarTransition(definition.type) && (
              <div className="se-help" style={{marginTop: ".5rem"}}>
                Choose one country from each of two opposing sides in a single war. Only those two sides are affected.{" "}
                {definition.type === "resume_war"
                  ? "Only an opponent can break a truce against a player. The player chooses when to break it themselves."
                  : "A player-controlled side must consent to a settlement. A settlement that would commit a player is skipped."}
              </div>
            )}
            {definition.type === "join_war" && (
              <div className="se-help" style={{marginTop: ".5rem"}}>The country you support and its opponent must be fighting each other in exactly one active war when the event fires.</div>
            )}
            {definition.type === "relocate_capital" && (
              <div style={{ color: "var(--oh-grey-muted, rgba(255,255,255,0.62))", fontSize: "0.67rem", marginTop: "0.25rem" }}>
                Moves the canonical capital and its map marker, not territory. The city must be held by the selected country when the event fires.
              </div>
            )}
            {definition.type === "install_puppet" && (
              <div style={{ color: "var(--oh-grey-muted, rgba(255,255,255,0.62))", fontSize: "0.67rem", marginTop: "0.25rem" }}>
                Creates a native subordination arrangement. Both countries must exist and the subordinate must retain land.
              </div>
            )}
            {repeated.length > 0 && (
              <div style={{ color: "#fbbf24", fontSize: "0.62rem", lineHeight: 1.35, marginTop: "0.25rem" }}>
                Already chosen in another impact: <span data-no-translate>{repeated.join(", ")}</span>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
};

export default ScriptedImpactsEditor;
