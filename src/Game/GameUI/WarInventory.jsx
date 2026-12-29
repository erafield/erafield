/*! erafield | Own-country ground stocks in the live War Room. AGPL-3.0-or-later. */
import React from "react";
import { diffGameDays, formatGameDateReadable, isCanonicalGameDate } from "../../runtime/gameDates.js";
import { normalizeGroundEquipment, normalizeGroundRules } from "../../runtime/fronts/groundEquipment.js";
import { groundLabels } from "./warReport.js";
import "./warInventory.css";

const format = new Intl.NumberFormat("en-US");
const name = value => typeof value === "string" ? value.trim().toLowerCase() : "";
const partial = b => Number.isFinite(b?.replay?.until) && b.replay.until < b.replay.n;

// A restored partial turn may still contain the end-of-turn national ledger.
// Front replay uses its own dated reports. Opening stock is a national total
// and cannot say how much equipment has yet been issued.
function WarInventory({ world, game }) {
  const owner = name(game?.country);
  const date = game?.gameDate;
  if (!owner || !isCanonicalGameDate(date) || world?.battlefields?.some(partial)) return null;
  const { asOf, stocks } = world?.groundEquipment ?? {};
  const initial = !asOf && !stocks?.length && game.round === 1 && (!game.startDate || game.startDate === date);
  if (!initial && (!isCanonicalGameDate(asOf) || diffGameDays(asOf, date) < 0)) return null;
  const rows = initial ? [] : normalizeGroundEquipment({ asOf, stocks }).stocks.filter(r => name(r.owner) === owner);
  const opening = initial ? normalizeGroundRules(world?.warSettings?.groundEquipment).find(r => name(r.owner) === owner)?.stock : null;
  if (!rows.length && !opening) return null;
  return <section className="ef-war-stock" data-ef-ground-equipment={initial ? "opening" : "national"}>
    <h2>National ground equipment</h2>
    <div data-no-translate="">{game.country} · {formatGameDateReadable(asOf || date, "D MMM YYYY")}</div>
    <table aria-label="National ground equipment">
      <thead><tr>{initial ? <><th>Equipment</th><th>Opening stock</th></> : <>
        <th>Issued / needed</th><th>Reserve</th><th>In repair</th><th>Written off</th>
      </>}</tr></thead>
      <tbody>{Object.entries(groundLabels).map(([kind, label]) => {
        if (initial) return opening[kind] != null ? <tr key={kind}>
          <th scope="row">{label}</th><td data-no-translate="">{format.format(opening[kind])}</td>
        </tr> : null;
        const row = rows.find(r => r.kind === kind);
        if (!row) return null;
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
    {!initial && <small>Figures cover all fronts. Write-offs include captured equipment.</small>}
  </section>;
}
export default React.memo(WarInventory);
