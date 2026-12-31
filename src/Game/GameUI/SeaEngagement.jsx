/*! erafield | Dated combat report at sea. AGPL-3.0-or-later. */
import React from "react";
import { normalizeSeaBattle } from "../../runtime/naval/record.js";
import { formatGameDateShort } from "../../runtime/gameDates.js";
import "./warSea.css";

const fold = text => String(text ?? "").trim().toLowerCase();

// Both sides come from the battle itself. Never join these names to a
// present-day hull or expose live plans and operational refit clocks.
export function SeaEngagement({ battle, country }) {
  const b = normalizeSeaBattle(battle);
  if (!b) return null;
  const home = b.sides.findIndex(names => names.some(name => fold(name) === fold(country)));
  const order = home === 1 ? [1, 0] : [0, 1];
  return (
    <article data-ef-sea-battle={b.id} className="ef-sea-combat">
      <header>
        <span data-no-translate>{formatGameDateShort(b.date)}</span>
        <strong>{b.winner < 0 ? <>Inconclusive</> : home < 0 ? <>Naval engagement</> :
          b.winner === home ? <>Naval victory</> : <>Naval defeat</>}</strong>
      </header>
      <h3 data-no-translate>{b.place}</h3>
      {order.map(side => (
        <section key={side} data-result={b.winner < 0 ? "draw" : side === b.winner ? "won" : "lost"}>
          <div className="ef-sea-side">
            <strong data-no-translate>{b.sides[side].join(", ")}</strong>
            <span>{b.winner < 0 ? <>Draw</> : side === b.winner ? <>Won</> : <>Lost</>}</span>
          </div>
          {b.fleets[side].map((fleet, i) => (
            <div className="ef-sea-hull" key={i}>
              <div className="ef-sea-line">
                <span data-no-translate>{fleet.name}</span>
                <span title="Fleet strength">{fleet.before}% → {fleet.after}%</span>
              </div>
              <div className="ef-sea-bar" aria-hidden="true">
                <span style={{ width: fleet.after + "%" }} />
                <span style={{ width: Math.max(0, fleet.before - fleet.after) + "%" }} />
              </div>
              <small>{fleet.sunk ? <>Sunk</> : fleet.broke ? <>Broke off</> : <>Afloat</>}</small>
            </div>
          ))}
        </section>
      ))}
    </article>
  );
}
