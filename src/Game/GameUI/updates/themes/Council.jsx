/*! erafield | The Council chamber. Original vector illustration. AGPL-3.0-or-later.
 * Replaces the Open Historia banner template © 2026 Nicholas Krol. */
import React, { useId } from "react";
import UpdateEdition from "../UpdateEdition.jsx";

function Delegate({x,y,scale=1,reverse=false,coat="#122b30",face="#b18c60",variant}) {
  return <g transform={`translate(${x} ${y}) scale(${reverse ? -scale : scale} ${scale})`}>
    <path d="M-21 1l2-20 4-5 11-4 9 1 11 5 3 6 2 17" fill={coat}/>
    <path d="M-6-28l2-6 10-1 1 10-2 7z" fill={face}/>
    <path d="M-6-42q1-8 9-7t8 9l2 5-2 1-1 5-6 1-8-4z" fill={face}/>
    <path d={variant%3===0?"M-10-25l1-17q0-11 11-10 9 0 9 11L7-45 3-37l1 11z":"M-5-31q-9-11-3-17t18-1l2 4-8 1-2 8-3-2 1 5z"} fill="#101f24"/>
    <path d="M-6-30l10 5 3-1-2 16z" fill="#d2c699"/>
    <path d="M-5-29l-4 3 2 4-3 2L5-6zM7-26l4 4-6 16z" fill="#355354"/>
    <path d="M-19-2v-12l6-3h14l4 3v12" fill="#1e3b3e" stroke="#48615a"/>
  </g>;
}

function Chamber() {
  const globe = useId();
  return <svg className="oh-upd-svg" viewBox="0 0 570 338" fill="none" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
    <defs><clipPath id={globe}><circle cx="298" cy="99" r="118"/></clipPath></defs>
    <path fill="#19383d" d="M0 0h570v338H0z"/>
    {/* Stepped window bays and mullions framing the mural. */}
    {[0,1].map(side=><g key={side} transform={side?"translate(596 0) scale(-1 1)":undefined}>
      {Array.from({length:6},(_,i)=><g key={i} transform={`translate(${i*32} 0)`}>
        <rect x="1" y="0" width="27" height="196" fill={["#1b3d42","#204449","#284d51","#365a59","#49675c","#62745e"][i]}/>
        <path d="M3 0v171m21-171v171M3 24h21M3 76h21M3 128h21" stroke="#9eaa82" opacity=".27"/>
        <path d="M29 0v170" stroke="#11262b" strokeWidth="5"/>
        <path d="M31 0v170" stroke="#be995a"/>
      </g>)}
      <path d="M0 115l169 35v55H0z" fill="#193033"/>
      <path d="M0 114l169 35M0 119l169 35" stroke="#90744d" strokeWidth="2"/>
    </g>)}
    <circle cx="298" cy="99" r="136" fill="#163238" stroke="#657862" strokeWidth="2"/>
    <circle cx="298" cy="99" r="129" stroke="#caaa69" strokeWidth="3" strokeDasharray="1 5"/>
    <circle cx="298" cy="99" r="121" fill="#345c5b" stroke="#c8aa6a" strokeWidth="2"/>
    <g clipPath={`url(#${globe})`}>
      {/* Stylised continental inlay, unrelated to playable boundaries. */}
      <g fill="#d0b672" stroke="#e1c88c" strokeWidth="1.1" strokeLinejoin="round">
        <path d="M157 44l22-23 27 3 5-8 17-1 8 8 18 2 13 14-8 4 2 9-10 2-7 12-10 3-11 13-1 9-5-1-3-8-7 2 3 11 15 11 5 7-5 1-19-14-6-11-7-5-10-16-16-5zM241 7l13-10 30 2-1 16-10 6-7 13-10-7-3-14zM231 112l12-3 10 5 5 9 16 6-4 12-10 6-6 14-8 5-4 18-6-10 2-21-9-12-5-10z"/>
        <path d="M289 78l8-6 2-8 10-5-4-7 9-17 13-8 3 8-10 13 4 5 9-11 8-2 3-9 13-1 15-12 26 2 8-7 25 6 1 34-21 21-12-3-6 8 2 10-10 5-4 7-6-1-9-13-7-1-10 19-9-18-8-4 2 10-10 6-10-19-9-2-4-6-5 3-1 7-8 2zM291 83l19 2 7 9 11 9 9 1-12 14-1 15-13 18-7-3-4-23-8-13-11-1-8-9 6-12zM373 137l17-10 5 5 5-10 11 16-1 14-11 4-13-8-17 3z"/>
        <path d="M289 56l5 8-6 2-2-5zM277 41l6 1-3 4-6-1zM331 133l4-7-2 11-4 3zM370 111l17 5 2 6-10-2z"/>
      </g>
      <g stroke="#d7cc96" strokeWidth=".8" opacity=".53">
        {[34,68,95,111].map(r=><ellipse key={r} cx="298" cy="99" rx={r} ry="118"/>)}
        {[-85,-56,-28,0,28,56,85].map(y=><path key={y} d={`M164 ${99+y}Q298 ${99+1.4*y} 432 ${99+y}`}/>)}
        <path d="M298-22v242"/>
      </g>
      <g className="ef-ed-routes" stroke="#f8e6ab" strokeWidth="1.6" strokeDasharray="3 4">
        <path d="M232 72Q264 26 302 66T380 86M302 66Q279 119 247 131M302 66Q340 74 308 110"/>
      </g>
      {[[232,72],[302,66],[380,86],[247,131],[308,110]].map(([x,y])=><circle key={x} cx={x} cy={y} r="3" fill="#fff5ce" stroke="#785934"/>)}
    </g>
    {/* Six standards on each side, in the colours of the mosaic. */}
    {[0,1].map(side=><g key={side} transform={side?"translate(596 0) scale(-1 1)":undefined}>
      {["#b56041","#609388","#dfbc72","#b05d43","#80a694","#d5a159"].map((fill,i)=><g key={i} transform={`translate(${164-i*23} ${86-i*7})`}>
        <path d="M0 0v136" stroke="#c29959" strokeWidth="2"/>
        <path d="M0-5l3 5-3 4-3-4z" fill="#f3d48f"/>
        <path d="M2 5l16 7 1 64-9-6-9 3z" fill={fill}/>
        <path d="M2 5l8 6v59l-9 3z" fill="#142b30" opacity=".28"/>
        <path d="M2 18l16 7v7L2 25z" fill="#ebd7aa" opacity=".75"/>
      </g>)}
    </g>)}
    <path d="M0 193q279-79 570-4v149H0z" fill="#132d32"/>
    <path d="M0 202q279-70 570-4" stroke="#997c52" strokeWidth="6"/>
    {Array.from({length:15},(_,i)=><Delegate key={i} x={51+i*35.2} y={171+(i-7)**2*.54} scale={.65+Math.abs(i-7)*.025} variant={i} reverse={i>7} face={["#a77148","#cd9965","#805239"][i%3]}/>)}
    <ellipse cx="298" cy="264" rx="283" ry="106" fill="#0c2024" stroke="#bf985e" strokeWidth="5"/>
    <ellipse cx="298" cy="248" rx="282" ry="96" fill="#895a39" stroke="#dbb376" strokeWidth="3"/>
    <ellipse cx="298" cy="246" rx="267" ry="87" fill="#ac7745" stroke="#664531" strokeWidth="1.5"/>
    <ellipse cx="298" cy="246" rx="234" ry="73" fill="#6c4830" stroke="#e0b778" strokeWidth="3"/>
    <ellipse cx="298" cy="250" rx="222" ry="68" fill="#183639" stroke="#412f25" strokeWidth="6"/>
    <g transform="translate(298 245) scale(1 .36)" stroke="#b09a60" strokeWidth="2">
      {[76,99,151,192].map(r=><circle r={r} key={r}/>)}
      {Array.from({length:24},(_,i)=><path key={i} transform={`rotate(${i*15})`} d="M0-192v40M0-135v15"/>)}
      <path d="M0-138L17-22 115 0 17 22 0 138-17 22-115 0-17-22z" fill="#a79159"/>
      <path d="M0-138V0L17-22M115 0H0L17 22M0 138V0L-17 22M-115 0H0L-17-22" fill="#e1cb8c"/>
    </g>
    {Array.from({length:19},(_,i)=>{
      const theta=(i-9)*.239, x=298+252*Math.sin(theta), y=247-80*Math.cos(theta);
      return <g key={i} transform={`translate(${x} ${y}) scale(${.82+Math.abs(i-9)*.04})`}>
        <path d="M-13 1h21l5 7h-22z" fill="#e7d5ab"/>
        <path d="M-8 3H5M-6 5H1" stroke="#967c52" strokeWidth=".75"/>
        <path d="M-12 1l1-6H9l2 6z" fill="#1a3134" stroke="#e2bb72"/>
        <path d="M14 2v-9l-3-3" stroke="#142b2e" strokeWidth="1.7"/>
        <circle cx="11" cy="-10" r="1.7" fill={i===7?"#fbe3a1":"#142b2e"}/>
      </g>;
    })}
    {[0,1].map(side=><g transform={side?"translate(596 0) scale(-1 1)":undefined} key={side}>
      <Delegate x={38} y={256} scale={1.85} variant={side+1}/>
      <Delegate x={103} y={326} scale={2.25} variant={side+2} face="#ab754f"/>
      <Delegate x={201} y={380} scale={2.65} variant={side} face="#856043"/>
    </g>)}
    <path d="M0 0h26v338H0z" fill="#10262a"/>
  </svg>;
}

export default function Council(props) {
  return <UpdateEdition {...props} art={<Chamber/>}/>;
}
