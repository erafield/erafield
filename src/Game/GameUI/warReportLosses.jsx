/*! erafield | Ground combat reports. AGPL-3.0-or-later (see LICENSE). */
import React from "react";
import { frontPersonnel } from "../../runtime/fronts/casualties.js";
import { dailyCasualties, dailyMateriel, materielGroups } from "./warReport.js";

const number = new Intl.NumberFormat("en-US");
const Count = ({ n, color }) => <b data-no-translate="" style={{ color, fontVariantNumeric: "tabular-nums" }}>
  {number.format(n)}
</b>;

export const BattleLosses = ({ force, color }) => {
  const groups = materielGroups([force?.materiel]);
  const casualties = Number.isSafeInteger(force?.casualties);
  if (!casualties && !groups.length) return null;
  return <div className="ef-battle-losses">
    {casualties && <span data-ef-casualties={force.casualties}>Casualties <Count n={force.casualties} color={color} /></span>}
    {groups.map(group => <React.Fragment key={group.id}>
      {group.title && <strong>{group.title}</strong>}
      {group.rows.map(({ type, label, values }) => <span key={type}>
        {label} <Count n={values[0]} color={color} />
      </span>)}
    </React.Fragment>)}
  </div>;
};

// Overview and replay share the same side order supplied by their parent.
// Preserve a missing side of a row even if its opponent recorded a value.
export const MaterielRows = ({ groups }) => groups.map(({ id, title, rows }) => (
  <React.Fragment key={id}>
    {title && <tr className="ewh-heading"><th colSpan="3">{title}</th></tr>}
    {rows.map(({ type, label, values }) => <tr key={type} data-ef-materiel={id + "-" + type}>
      <th scope="row">{label}</th>
      {values.map((n, i) => <td data-no-translate="" key={i}>{n === null ? "–" : number.format(n)}</td>)}
    </tr>)}
  </React.Fragment>
));

function FrontLedger({ title, side, casualties, materiel }) {
  const order = [side, 1 - side];
  const groups = materielGroups(order.map(s => materiel?.[s]));
  if (!groups.length) return null;
  return <div className="ef-front-ledger" data-ef-front-losses="">
    <table aria-label={title}>
      <thead><tr><th scope="col">{title}</th><th scope="col">Ours</th><th scope="col">Enemy</th></tr></thead>
      <tbody>
        {casualties?.some(Number.isSafeInteger) && <tr>
          <th scope="row">Casualties</th>
          {order.map(s => <td key={s} data-no-translate="">{Number.isSafeInteger(casualties[s]) ? number.format(casualties[s]) : "–"}</td>)}
        </tr>}
        <MaterielRows groups={groups} />
      </tbody>
    </table>
    {groups.some(g => g.id === "destroyed") && <small>Ground equipment losses include captures.</small>}
  </div>;
}

export function FrontTotals({ record, side, date }) {
  if (!date || date !== record?.asOf || (side !== 0 && side !== 1)) return null;
  const totals = frontPersonnel(record, date);
  if (!totals.some(t => t.materiel)) return null;
  return <details className="ef-front-totals">
    <summary>Front totals</summary>
    <FrontLedger title="Cumulative" side={side} casualties={totals.map(t => t.casualties)} materiel={totals.map(t => t.materiel)} />
  </details>;
}

export const BattleNote = ({ entry }) => <>
  {entry.attacker.casualties != null && <>Casualties count combat losses before replacements. </>}
  Strength compares first contact with the end of the day, including replacements.
  {(entry.attacker.materiel || entry.defender.materiel) && <> A formation’s daily replacements are split across its engagements.</>}
  {(entry.attacker.materiel?.destroyed || entry.defender.materiel?.destroyed) && <> Equipment losses include captures and are also split across engagements.</>}
</>;

const Pair = ({ ours, enemy }) => (
  <>Ours <Count n={ours} color="#99dacf" /> · Enemy <Count n={enemy} color="#ffad98" /></>
);

export const ContactLosses = ({ entry }) => {
  const values = [entry.attacker.casualties, entry.defender.casualties];
  if (!values.every(Number.isSafeInteger)) return null;
  const side = entry.ours === "attacker" ? 0 : 1;
  return <span style={{ display: "block" }}>Casualties · <Pair ours={values[side]} enemy={values[1 - side]} /></span>;
};

export const DailyLosses = ({ record, span, day, side }) => {
  if (side !== 0 && side !== 1) return null;
  const values = dailyCasualties(record, span, day);
  const materiel = dailyMateriel(record, span, day);
  if (materiel?.some(Boolean)) return <FrontLedger title="Front today" side={side} casualties={values} materiel={materiel} />;
  if (!values) return null;
  return <div data-ef-front-losses="" style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", gap: ".2em .6em", marginTop: ".65em" }}>
    <span>Front casualties today</span>
    <span><Pair ours={values[side]} enemy={values[1 - side]} /></span>
  </div>;
};
