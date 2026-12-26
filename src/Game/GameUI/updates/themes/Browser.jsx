/*! erafield | Original browser edition artwork. AGPL-3.0-or-later. */
import React from "react";
import UpdateEdition from "../UpdateEdition.jsx";

function BrowserArtwork() {
  return <svg viewBox="0 0 570 338" fill="none" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
    <path d="M0 0h570v338H0z" fill="#162c32" />
    <g stroke="#53746d" opacity=".58">
      <path d="M0 10h570M0 62h570M0 114h570M0 166h570M0 218h570M0 270h570M0 322h570" />
      <path d="M39 0v338M97 0v338M155 0v338M213 0v338M271 0v338M329 0v338M387 0v338M445 0v338M503 0v338M561 0v338" />
    </g>
    <g stroke="#d4b46a" opacity=".55">
      <path d="M35 86V33h54m386 0h61v53m0 166v53h-61m-386 0H35v-53" />
      <path d="M20 169h30m-15-15v30m486-15h30m-15-15v30M285 18v30m-15-15h30m-15 257v30m-15-15h30" />
    </g>
    <rect x="107" y="71" width="370" height="211" rx="8" fill="#0d2024" opacity=".75" />
    <rect x="96" y="59" width="370" height="211" rx="8" fill="#133034" stroke="#d4b46a" strokeWidth="2" />
    <path d="M96 96h370m-87 0v174" stroke="#7b998b" />
    <circle cx="117" cy="78" r="3" fill="#d4b46a" />
    <circle cx="130" cy="78" r="3" fill="#a16b52" />
    <circle cx="143" cy="78" r="3" fill="#8caf9c" />
    <rect x="175" y="72" width="190" height="12" rx="3" fill="#24484a" stroke="#3b6461" />
    <path d="M184 78h96m9 0h30" stroke="#9ab4ab" strokeWidth="1.5" />
    <circle cx="237" cy="183" r="66" fill="#254748" stroke="#b89961" strokeWidth="1.3" />
    <g stroke="#87aa9d" opacity=".75">
      <ellipse cx="237" cy="183" rx="45" ry="66" />
      <ellipse cx="237" cy="183" rx="22" ry="66" />
      <path d="M171 183h132m-122-34c30 17 82 17 112 0m-112 68c30-17 82-17 112 0m-56-100v132" />
    </g>
    <path d="M193 202c20-54 57-66 89-47m-62 16c21 3 39 15 51 35m-78-4c22 18 53 24 78 4" stroke="#d4b46a" strokeDasharray="3 4" strokeWidth="1.8" />
    <g fill="#e9e1d2" stroke="#d4b46a" strokeWidth="1.7">
      <circle cx="193" cy="202" r="4" />
      <circle cx="220" cy="171" r="4" />
      <circle cx="271" cy="206" r="4" />
      <circle cx="282" cy="155" r="4" />
    </g>
    <path d="M393 115h50m-50 13h32m-32 19h41m-41 13h26m-26 13h47m-47 56h49m-49 14h35" stroke="#84a89a" strokeWidth="2" />
    <path d="m406 190-7 7 7 7m17-14 7 7-7 7m-6-17-5 20" stroke="#d4b46a" strokeLinecap="round" strokeWidth="1.8" />
  </svg>;
}

export default function Browser(props) {
  return <UpdateEdition {...props} art={<BrowserArtwork />} />;
}
