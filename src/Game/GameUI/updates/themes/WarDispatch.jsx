/*! erafield - the map table. AGPL-3.0-or-later (see LICENSE). */
import React from "react";
import UpdateEdition from "../UpdateEdition.jsx";
import { useStill } from "../updateKit.jsx";

const FieldMap = () => {
  const still = useStill();
  return <svg aria-hidden="true" viewBox="0 0 360 200" style={{ width: "100%", height: "100%", display: "block" }}>
    <path d="M0 0H360V200H0Z" fill="#192d34" />
    <path d="M0 150L60 100 113 108 146 84 219 131 300 71 360 86V200H0Z" fill="#603339" />
    {Array.from({ length: 10 }, (_, i) => <path key={i} d={"M"+(20+36*i)+" 0v200M0 "+20*i+"h360"} stroke="#f3edc6" opacity="0.08"/>)}
    <path d="M0 150L60 100 113 108 146 84 219 131 300 71 360 86" fill="none" stroke="#f5d399" strokeWidth="3" />
    {[[36,58],[112,33],[184,60],[267,19]].map(([x,y]) => <g key={x} transform={"translate("+x+" "+y+")"}>
      <path d="M0 0h32v20H0ZM0 0l32 20M0 20L32 0" fill="#16292b" stroke="#8bded7" strokeWidth="2" />
      <path d="M16 24q0 45 30 55" stroke="#ffd574" strokeWidth="4" fill="none" strokeDasharray="7 3">
        {!still && <animate attributeName="stroke-dashoffset" from="20" to="0" dur="1.6s" repeatCount="indefinite" />}
      </path>
      <path d="M50 82l-16 0 7 -14Z" fill="#ffd574"/>
    </g>)}
    {[[96,151],[224,158],[275,130]].map(([x,y]) => <g key={x} transform={"translate("+x+" "+y+")"}>
      <rect width="29" height="18" stroke="#ffafa0" strokeWidth="2" fill="#41282b"/>
      <ellipse cx="14.5" cy="9" rx="9" ry="5" stroke="#ffafa0" strokeWidth="2" fill="none"/>
    </g>)}
  </svg>;
};
export default function WarDispatch(props) {
  return <UpdateEdition {...props} art={<FieldMap />} />;
}
