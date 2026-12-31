/*! erafield | Election night. Original vector artwork. AGPL-3.0-or-later. */
import React from "react";
import UpdateEdition from "../UpdateEdition.jsx";

const seats = [12,16,20,24,28,32,36];
const colours = ["#d27753","#edbc67","#e1d6ac","#6caeaa","#3a787b"];

// The arcs form a decorative chamber, independent of any campaign's results.
function Gallery() {
  return <g transform="translate(308 255) scale(1 .9)">
    {seats.map((count,i) => {
      const radius = 94 + i*24;
      return <g key={i}>
        <path d={`M-${radius} 0a${radius} ${radius} 0 0 1 ${2*radius} 0`}
          stroke="#3b5551" strokeWidth="17"/>
        {Array.from({length:count},(_,j) => {
          const fraction = (j+.5)/count;
          const angle = -90 + 180*fraction;
          const colour = colours[fraction<.23 ? 0 : fraction<.43 ? 1 : fraction<.58 ? 2 : fraction<.82 ? 3 : 4];
          return <g key={j} transform={`rotate(${angle}) translate(0 -${radius})`}>
            <rect x="-7" y="-8" width="14" height="16" rx="3" fill="#112529"/>
            <rect x="-6" y="-7" width="12" height="12" rx="2" fill={colour}/>
            <path d="M-5 2H5" stroke="#fff4cc" strokeOpacity=".38"/>
          </g>;
        })}
      </g>;
    })}
    {[-50,-12,14,57].map(angle=><path key={angle} transform={`rotate(${angle})`}
      d="M-3-80L-8-251H8L3-80Z" fill="#10272b" stroke="#57716a"/>)}
  </g>;
}

function ElectionNight() {
  return <svg viewBox="0 0 570 338" fill="none" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
    <path fill="#10272b" d="M0 0H570V338H0z"/>
    <path d="M35 258a273 245 0 1 1 546 0M42 258a266 238 0 1 1 532 0" stroke="#97805b" strokeWidth="2"/>
    <Gallery/>
    <path d="M0 265H570V338H0z" fill="#19383a"/>
    <path d="M0 265H570M0 272H570M110 338l75-66m315 66-75-66" stroke="#a88a5b" strokeWidth="2"/>
    <ellipse cx="314" cy="320" rx="182" ry="12" fill="#0b1c20"/>
    {/* Brass-bound ballot box and a folded voting slip. */}
    <path d="M186 221H428V318H186z" fill="#285153" stroke="#0a2227" strokeWidth="5"/>
    <path d="M196 239H418V309H196z" stroke="#c3a369" strokeWidth="2"/>
    <path d="M179 217l29-28h199l29 28v12H179z" fill="#a47742" stroke="#10272b" strokeWidth="4"/>
    <path d="M181 215l27-26h199l27 26z" fill="#d5aa64"/>
    <path d="M220 206l6-8h168l5 8z" fill="#15292a"/>
    <path d="M264 202l-31-102 107-32 31 102 7 32Z" fill="#1a2c2e" opacity=".8"/>
    <path d="M254 202l-30-102 106-31 34 113 6 20z" fill="#f3e5bf"/>
    <path d="M224 100l106-31 4 14-106 31z" fill="#cfaa6c"/>
    <g transform="translate(252 132) rotate(-16)" strokeWidth="4">
      <path d="M0 0H28V28H0zM40 5h40M40 17h32M0 42h71" stroke="#576d68"/>
      <path d="M5 10l9 9L34-6" stroke="#b65539" strokeWidth="6"/>
    </g>
    <path d="M288 229H326V258L307 269L288 258z" fill="#debb78" stroke="#142c2f" strokeWidth="3"/>
    <circle cx="307" cy="246" r="5" fill="#142c2f"/>
    <path d="M307 249v6" stroke="#142c2f" strokeWidth="4"/>
    <path d="M278 286h58M286 293h42" stroke="#c3a369" strokeWidth="2"/>
  </svg>;
}

export default function PoliticalWorld(props) {
  return <UpdateEdition {...props} art={<ElectionNight/>}/>;
}
