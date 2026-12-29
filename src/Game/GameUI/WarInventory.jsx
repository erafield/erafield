/*! erafield | Own-country ground stocks in the live War Room. AGPL-3.0-or-later. */
import React from "react";
import { formatGameDateReadable } from "../../runtime/gameDates.js";
import { nationalEquipment } from "../../runtime/nationalEquipment.js";
import { groundLabels } from "./warReport.js";
import "./warInventory.css";

const format = new Intl.NumberFormat("en-US");

function WarInventory({ world, game }) {
  const view = nationalEquipment(world, {
    country: game?.country, date: game?.gameDate, startDate: game?.startDate, round: game?.round,
  });
  if (!view?.rows.length) return null;
  const { rows, date: asOf } = view;
  const initial = view.stage === "opening";
  return <section className="ef-war-stock" data-ef-ground-equipment={initial ? "opening" : "national"}>
    <h2>National ground equipment</h2>
    <div data-no-translate="">{game.country} · {formatGameDateReadable(asOf, "D MMM YYYY")}</div>
    <table aria-label="National ground equipment">
      <thead><tr>{initial ? <><th>Equipment</th><th>Opening stock</th></> : <>
        <th>Issued / needed</th><th>Spare</th><th>In repair</th><th>Written off</th>
      </>}</tr></thead>
      <tbody>{Object.entries(groundLabels).map(([kind, label]) => {
        const row = rows.find(r => r.kind === kind);
        if (!row) return null;
        if (initial) return <tr key={kind}>
          <th scope="row">{label}</th><td data-no-translate="">{format.format(row.initial)}</td>
        </tr>;
        return <tr key={kind}>
          <th scope="row">{label}<b data-no-translate="" data-short={row.serviceable < row.required}>
            {format.format(row.serviceable)} / {format.format(row.required)}
          </b></th>
          <td data-no-translate="">{format.format(row.stock)}</td>
          <td data-no-translate="">{format.format(row.damaged)}</td>
          <td data-no-translate="">{format.format(row.destroyed)}</td>
        </tr>;
      })}</tbody>
    </table>
    {initial ? <small>These totals include equipment for existing troops. Spares are counted after issue.</small>
      : <small>Spares replace losses across all fronts. Repaired equipment returns to stock. Write-offs include captures.</small>}
  </section>;
}
export default React.memo(WarInventory);
