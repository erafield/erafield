/*! erafield | The Living Atlas, Riga frontispiece. AGPL-3.0-or-later (see LICENSE). */
import React from "react";
import UpdateEdition from "../UpdateEdition.jsx";
import { pathArtSource } from "../../livingAtlas/atlasPlates.js";

const gold = "#f4ce81";
const ink = "#10272c";

function Compass() {
  return <g transform="translate(463 317) rotate(-13)">
    <circle r="102" fill={ink} stroke={gold} strokeWidth="2"/>
    {[96, 83, 80, 57].map(r => <circle key={r} r={r} fill="none" stroke="#ad966b"/>)}
    {Array.from({ length: 72 }, (_, i) =>
      <path key={i} d={i % 3 ? "M0-94v5" : "M0-94v10"} stroke={gold}
        strokeWidth={i % 3 ? 1 : 2} transform={"rotate(" + i * 5 + ")"}/>)}
    {[1, 3, 5, 7, 0, 2, 4, 6].map(i =>
      <g key={i} transform={"rotate(" + i * 45 + ") scale(" + (i % 2 ? .69 : 1) + ")"}>
        <path d="M0-77L15 0H-15Z" fill="#578483" stroke={gold}/>
        <path d="M0-77L15 0H0Z" fill={gold}/>
      </g>)}
    <circle r="13" fill={ink} stroke={gold} strokeWidth="2"/>
    <circle r="7" fill="#d97849"/>
  </g>;
}

// The same Riga woodcut as the Play path. Keep the clock tower, sun and
// navigator's compass within the central band of the stacked phone crop.
function Riga() {
  return <svg viewBox="0 0 760 484" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
    <rect width="760" height="484" fill={ink}/>
    <image href={pathArtSource(0)} width="760" height="426" y="29" preserveAspectRatio="xMidYMid slice"/>
    <path d="M0 24H760M0 460H760" stroke={gold}/>
    <path d="M0 404Q353 449 520 248T845 34V500H0Z" fill={ink}/>
    <g fill="none" stroke="#54817f" strokeWidth="1">
      {[142, 175, 206, 230, 268, 303, 358].map(r =>
        <circle key={r} cx="616" cy="374" r={r} strokeDasharray={r === 230 ? "4 5" : undefined}/>)}
      <path d="M437 465L760 184M465 435L760 314M395 363L760 381M610 484L661 130"/>
    </g>
    <path d="M0 404Q353 449 520 248T845 34" fill="none" stroke={gold} strokeWidth="3"/>
    <g className="ef-ed-routes" fill="none" stroke={gold} strokeWidth="2.5">
      <path d="M395 276Q581 426 627 273T802 200" strokeDasharray="4 7" strokeLinecap="round"/>
      <circle cx="627" cy="273" r="13"/>
      <circle cx="627" cy="273" r="5" fill={gold}/>
    </g>
    <Compass/>
  </svg>;
}

export default function LivingAtlas(props) {
  return <UpdateEdition {...props} art={<Riga/>}/>;
}
