/*! erafield | The same military terms in a deal and on day one. AGPL-3.0-or-later. */
import React from "react";
import { uiString } from "../../runtime/translator.js";
import { volunteerLimitOf } from "../../runtime/warfareLimits.js";
import { MAX_POSTING } from "../../runtime/defenceAgreements.js";

const field = {
  color: "var(--oh-ui-text, #e7e9ea)", background: "var(--oh-ui-bg, rgba(0,0,0,.35))",
  font: "inherit", minWidth: 0, border: "1px solid var(--oh-ui-line, rgba(255,255,255,.16))",
  borderRadius: 6, padding: ".35rem",
};

export default function DefenceTerms({ value, onChange, disabled, world, wars = [], sender, host, guarantee = false,
  reverse, onReverse, air = true, navy = true, hostile = false }) {
  const grant = value || {};
  const limit = volunteerLimitOf(world);
  const write = (k, v) => {
    const next = { ...grant };
    if (v) next[k] = v;
    else delete next[k];
    if (!next.air) delete next.strikes;
    if (!next.volunteers) delete next.warId;
    if (guarantee && Object.keys(next).length) next.guarantee = true;
    onChange(Object.keys(next).length ? next : undefined);
  };
  const quantity = (label, k, max) => <label style={{ display: "grid", gridTemplateColumns: "1fr 4rem", alignItems: "center" }}>
    <span>{label}</span>
    <input type="number" min={0} step={1} max={max} style={field} disabled={disabled}
      value={grant[k] ?? ""} placeholder="0" onChange={event => write(k, Number(event.target.value))} />
  </label>;
  const flag = (k, label, lock = false) => <label style={{ display: "flex", gap: ".3rem", alignItems: "center" }}>
    <input type="checkbox" disabled={disabled || lock} checked={Boolean(grant[k])} onChange={event => write(k, event.target.checked)} />
    {label}
  </label>;
  const volunteers = <>
    {!limit ? <small>Volunteers are disabled in this scenario.</small>
      : wars.length > 0 || grant.volunteers > 0 ? quantity(uiString("Volunteer divisions (max {{limit}})",{limit}), "volunteers", limit)
      : <small>Volunteers require a war involving the host and a neutral sender.</small>}
    {limit > 0 && (wars.length > 0 || grant.volunteers > 0) && <small>The sender shares this limit across all hosts, including divisions on their way home.</small>}
    {grant.volunteers > limit && <button type="button" disabled={disabled} onClick={()=>write("volunteers",0)}>Remove excess volunteer terms</button>}
    {grant.volunteers > 0 && limit > 0 && <label>Volunteer assignment
      <select style={{ ...field, width: "100%" }} value={grant.warId || ""} disabled={disabled} onChange={e => write("warId", e.target.value)}>
        <option value="">Select an active war</option>
        {wars.map(w => <option data-no-translate key={w.id} value={w.id}>{w.title || [w.sideA?.[0],w.sideB?.[0]].filter(Boolean).join(" / ") || "Active war"}</option>)}
      </select>
    </label>}
  </>;
  const access = <>
    {flag("transit", "Allow transit to and from other postings")}
    {air && flag("air", "Host airfields for defensive missions")}
    {air && grant.air && flag("strikes", "Allow strikes from host airfields")}
    {navy && flag("naval", "Use host naval bases")}
  </>;
  const maritime = navy && <>
    {flag("passage", "Protect the beneficiary's shipping")}
    {flag("liftBlockade", "Suspend the sender's blockade of the beneficiary")}
  </>;
  if (onReverse) return hostile && !navy ? null : <section className="ef-proposal-defence">
    <h3>Military terms</h3>
    {flagDirection()}
    <div className="ef-proposal-roles">
      <span>Sender<strong data-no-translate>{sender}</strong></span>
      <span>Beneficiary<strong data-no-translate>{host}</strong></span>
    </div>
    {!hostile && <>
      <details open={!!(grant.volunteers || grant.posting)}>
        <summary>Volunteers and stationed troops</summary>
        {volunteers}
        {quantity("Stationed formations", "posting", MAX_POSTING)}
      </details>
      <details open={!!(grant.guarantee || grant.transit || grant.air || grant.naval)}>
        <summary>Defence and access</summary>
        {flag("guarantee", "Join automatically if the host is attacked")}
        {access}
      </details>
    </>}
    {navy && <details open={!!(grant.passage || grant.liftBlockade)}>
      <summary>Shipping and blockades</summary>
      {maritime}
    </details>}
    {value && <button type="button" disabled={disabled} onClick={() => onChange(undefined)}>Clear military terms</button>}
  </section>;
  return <details style={{ color: "var(--oh-ui-text, #e7e9ea)", fontSize: ".7rem", lineHeight: 1.45 }}>
    <summary style={{ cursor: "pointer", fontWeight: 700, color: "var(--oh-ui-accent, #dec582)" }}>Military terms</summary>
    <div style={{ display: "grid", gap: ".28rem", padding: ".45rem 0" }}>
      <span style={{ opacity: .8 }}>Sending country · <strong data-no-translate>{sender || "—"}</strong></span>
      <span style={{ opacity: .8 }}>Host or beneficiary · <strong data-no-translate>{host || "—"}</strong></span>
      {!hostile && <>
        {flag("guarantee", "Join automatically if the host is attacked", guarantee && Object.keys(grant).some(k => k !== "guarantee"))}
        {quantity("Stationed formations", "posting", MAX_POSTING)}
        {(wars.length > 0 || grant.volunteers > 0) && volunteers}
        {access}
      </>}
      {maritime}
      {value && <button type="button" className="oh-tap-row" style={{ ...field, cursor: "pointer" }}
        disabled={disabled} onClick={() => onChange(undefined)}>Clear military terms</button>}
    </div>
  </details>;

  function flagDirection() {
    return <div className="ef-deal-switch" role="group" aria-label="Direction of support">
      <button type="button" disabled={disabled} aria-pressed={!reverse} onClick={()=>{if(reverse) onReverse(false);}}>Offer support</button>
      <button type="button" disabled={disabled} aria-pressed={reverse} onClick={()=>{if(!reverse) onReverse(true);}}>Request their support</button>
    </div>;
  }
}
