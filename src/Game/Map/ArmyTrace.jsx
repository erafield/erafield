/*! erafield | Live army plan trace. AGPL-3.0-or-later (see LICENSE). */
import React,{useEffect,useReducer} from "react";
import {armyTipPosition,projectArmyStroke} from "./armySketch.js";

function Stroke({points,color,dashed=false}) {
  if (!points.length) return null;
  const [x,y] = points[0];
  if (points.length === 1) return <circle cx={x} cy={y} r={5} fill={color} stroke="#0a1c20" strokeWidth="2"/>;
  const path = points.map(pair=>pair.join(",")).join(" ");
  return <g fill="none" strokeLinecap="round" strokeLinejoin="round">
    <polyline points={path} stroke="#0a1c20" strokeWidth={7} strokeDasharray={dashed?"8 5":undefined}/>
    <polyline points={path} stroke={color} strokeWidth={3.5} strokeDasharray={dashed?"8 5":undefined}/>
  </g>;
}

export default function ArmyTrace({stroke,map,cover,final}) {
  const [,repaint] = useReducer(v=>v+1,0);
  useEffect(()=>{
    if (!final) return;
    map.on("move",repaint);
    map.on("resize",repaint);
    return ()=>{map.off("move",repaint);map.off("resize",repaint);};
  },[map,final]);
  const {path,front,invalid,anchor} = projectArmyStroke(map,stroke);
  const {clientWidth:w,clientHeight:h} = map.getContainer();
  const first = invalid[0];
  const tip = armyTipPosition(anchor,w,h,cover);
  const join = front.length && path.length ? [front[Math.floor(front.length/2)],path[Math.floor(path.length/2)]] : [];
  return <>
    <svg data-ef-plan-trace={stroke.op.kind} width="100%" height="100%" style={{position:"absolute",inset:0,pointerEvents:"none"}} aria-hidden="true">
      <Stroke points={front} color="#ffdb7f"/>
      <Stroke points={join} color="#ffdb7f" dashed/>
      <Stroke points={path} color="#ffdb7f"/>
      {first && <>
        <Stroke points={invalid} color="#ff8175"/>
        <g transform={`translate(${first[0]},${first[1]})`}>
          <circle r="8" fill="#331c1f" stroke="#ff8175" strokeWidth="1.8"/>
          <path d="M-3 -3L3 3 M-3 3L3 -3" stroke="#fff1cd" strokeWidth="1.8" strokeLinecap="round"/>
        </g>
      </>}
    </svg>
    {stroke.error && <div role={final?"alert":undefined} data-ef-plan-error="" style={tip}>{stroke.error}</div>}
  </>;
}
