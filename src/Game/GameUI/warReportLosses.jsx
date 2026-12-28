/*! erafield | Ground combat reports. AGPL-3.0-or-later (see LICENSE). */
import React from "react";
import { dailyCasualties } from "./warReport.js";

const number = new Intl.NumberFormat("en-US");
const Count = ({ n, color }) => <b data-no-translate="" style={{ color, fontVariantNumeric: "tabular-nums" }}>
  {number.format(n)}
</b>;

export const BattleLosses = ({ force, color }) => Number.isSafeInteger(force?.casualties) ? (
  <span data-ef-casualties={force.casualties}>Casualties <Count n={force.casualties} color={color} /></span>
) : null;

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
  const values = dailyCasualties(record, span, day);
  if (!values || (side !== 0 && side !== 1)) return null;
  return <div data-ef-front-losses="" style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", gap: ".2em .6em", marginTop: ".65em" }}>
    <span>Front casualties today</span>
    <span><Pair ours={values[side]} enemy={values[1 - side]} /></span>
  </div>;
};
