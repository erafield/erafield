/*! erafield | Live army plan trace. AGPL-3.0-or-later (see LICENSE). */
import React,{useLayoutEffect,useRef} from "react";
import {armyStrokePaths,bindArmyTrace} from "./armySketch.js";

function Stroke({layer,points,color,dashed=false}) {
  if (!points.length) return null;
  if (points.length === 1) return <circle ref={layer} r={5} fill={color} stroke="#0a1c20" strokeWidth="2"/>;
  return <g ref={layer} fill="none" strokeLinecap="round" strokeLinejoin="round">
    <polyline stroke="#0a1c20" strokeWidth={7} strokeDasharray={dashed?"8 5":undefined}/>
    <polyline stroke={color} strokeWidth={3.5} strokeDasharray={dashed?"8 5":undefined}/>
  </g>;
}

export default function ArmyTrace({stroke,map,cover,final}) {
  const base=useRef(null), link=useRef(null), line=useRef(null), rejected=useRef(null);
  const marker=useRef(null), tip=useRef(null);
  const {path,front,join,invalid} = armyStrokePaths(stroke);
  // React owns which shapes exist. Only the map writes their screen coordinates.
  useLayoutEffect(()=>bindArmyTrace(map,stroke,cover,{
    front:base.current,join:link.current,path:line.current,invalid:rejected.current,
    marker:marker.current,tip:tip.current
  }),[map,stroke,cover]);
  return <>
    <svg data-ef-plan-trace={stroke.op.kind} data-oh-no-motion="" width="100%" height="100%" style={{position:"absolute",inset:0,pointerEvents:"none"}} aria-hidden="true">
      <Stroke layer={base} points={front} color="#ffdb7f"/>
      <Stroke layer={link} points={join} color="#ffdb7f" dashed/>
      <Stroke layer={line} points={path} color="#ffdb7f"/>
      {invalid.length>0 && <>
        <Stroke layer={rejected} points={invalid} color="#ff8175"/>
        <g ref={marker}>
          <circle r="8" fill="#331c1f" stroke="#ff8175" strokeWidth="1.8"/>
          <path d="M-3 -3L3 3 M-3 3L3 -3" stroke="#fff1cd" strokeWidth="1.8" strokeLinecap="round"/>
        </g>
      </>}
    </svg>
    {stroke.error && <div ref={tip} role={final?"alert":undefined} data-ef-plan-error="">{stroke.error}</div>}
  </>;
}
