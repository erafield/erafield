/*! Open Historia — a major update's banner: the template to copy © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
import React from "react";
import { Brackets, FeatureCards, Plate, Reveal, Rule, noticeDate } from "../updateKit.jsx";

const brass = "#e7bb72";

export default function Council({ banner, update }) {
  return (
    <Plate surface={{ background: "#102a2e" }}>
      <Brackets colour={brass} />
      <div style={{ padding: "clamp(1rem, 4vw, 2.25rem)", color: "#f7f1df" }}>
        <Reveal delay={90} style={{ display: "flex", alignItems: "center", gap: "1rem" }}>
          <svg width="96" viewBox="0 0 100 100" aria-hidden="true" style={{ flex: "0 0 min(21vw, 96px)" }}>
            <circle cx="50" cy="50" r="48" stroke={brass} fill="#183c3e" />
            <circle cx="50" cy="50" r="29" stroke="#719793" strokeWidth="9" fill="#122d31" />
            {Array.from({ length: 12 }, (_, i) => <g key={i} transform={"rotate(" + i * 30 + " 50 50)"}>
              <rect x="44" y="9" width="12" height="9" rx="2" fill={i === 6 ? brass : "#c7ddd4"} />
              <rect x="46" y="21" width="8" height="5" fill="#f3e5c7" />
            </g>)}
            <path d="M50 34L54 46 66 50 54 54 50 66 46 54 34 50 46 46Z" fill={brass}/>
          </svg>
          <div>
            <div style={{ color: brass, letterSpacing: ".13em", textTransform: "uppercase", fontSize: ".8rem" }}>{noticeDate(update.date)}</div>
            <div style={{ font: "bold clamp(1.5rem, 5vw, 2.7rem) Georgia, serif", margin: ".35rem 0" }}>{banner.title}</div>
            <div style={{ lineHeight: 1.45 }}>{banner.lead}</div>
          </div>
        </Reveal>
        <Rule colour={brass} />
        <FeatureCards accent={brass} delay={200} sections={banner.sections} columns="repeat(auto-fit, minmax(min(100%, 14rem), 1fr))" />
      </div>
    </Plate>
  );
}
