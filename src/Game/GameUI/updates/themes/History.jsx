/*! erafield - campaign history notice. AGPL-3.0-or-later (see LICENSE). */
import React from "react";
import { Brackets, FeatureCards, Plate, Reveal, motion, noticeDate, useNarrow, useStill } from "../updateKit.jsx";

const brass = "#ffd295";
const ink = "#102927";

// A dispatch crosses a timeline that forks around parliament. The alternate
// routes stay visible in the final frame, including with reduced motion.
function Dispatch({ still }) {
  return <svg viewBox="0 0 720 148" aria-hidden="true" className="oh-upd-svg"
    style={{ display: "block", width: "100%", marginBlock: ".7rem" }}>
    <rect width="720" height="148" rx="8" fill="#163a37"/>
    <path d="M0 74H720M360 0V148" stroke="#59847c" strokeDasharray="2 6" />
    {Array.from({ length: 60 }, (_, i) => <path key={i} stroke="#59847c"
      d={"M" + (6 + i * 12) + " 6v" + (i % 5 ? 4 : 9) + "M" + (6 + i * 12) + " 142v-" + (i % 5 ? 4 : 9)} />)}
    {["M62 74H215Q245 74 260 48T303 23H650", "M215 74Q245 74 260 100T303 125H650"].map((d, i) =>
      <path key={i} d={d} fill="none" stroke={i ? "#83c7b1" : brass} strokeWidth="2.5"
        strokeDasharray="700" style={{ "--oh-upd-length": 700, ...motion(still, "ohUpdDraw", 1200, i * 180) }} />)}
    {[62, 215, 650, 650].map((x, i) => <circle key={i} cx={x} cy={[74,74,23,125][i]} r="6"
      stroke={i === 3 ? "#83c7b1" : brass} strokeWidth="3" fill={ink} />)}
    <g transform="translate(145 74) rotate(-8)">
      <rect x="-40" y="-27" width="80" height="54" rx="3" fill="#edddb8"/>
      <path d="M-39 25L0 -5L39 25M-39 -25L0 5L39 -25" fill="none" stroke="#99734d" strokeWidth="2"/>
      <circle cy="4" r="10" fill="#a74531"/><path d="M-5 4H5M0 -1V9" stroke={brass} strokeWidth="2"/>
    </g>
    <g transform="translate(368 74)" fill={brass}>
      <circle r="65" fill={ink} stroke="#568579" strokeWidth="2"/>
      <circle r="59" stroke={brass} strokeDasharray="2 4" fill="none"/>
      <path d="M-46 -14L0 -39L46 -14ZM-41 -11H41V-6H-41ZM-42 26H42V31H-42ZM-46 34H46V38H-46Z"/>
      {[-34,-17,0,17,34].map(x => <rect key={x} x={x-4} y="-3" width="8" height="26" />)}
      <circle cy="-23" r="5" fill={ink}/>
    </g>
    <g transform="translate(548 74) rotate(7)" style={motion(still, "ohUpdFade", 600, 450)}>
      <rect x="-31" y="-36" width="62" height="76" rx="2" fill="#b09a73"/>
      <rect x="-36" y="-41" width="62" height="76" rx="2" fill="#edddb8"/>
      <path d="M-26 -28H-5M-26 -17H16M-26 -10H16M-26 -3H9M-26 4H16M-26 11H2" stroke="#72593e" strokeWidth="3"/>
      <path d="M-10 24Q0 7 0 22L5 19L6 23L16 20" fill="none" stroke="#a74531" strokeWidth="2"/>
    </g>
  </svg>;
}

export default function History({ banner, update }) {
  const narrow = useNarrow();
  const still = useStill();
  return <Plate surface={{ background: ink, border: "1px solid #59847c" }}>
    <Brackets colour={brass}/>
    <div style={{ padding: narrow ? "1.45rem" : "1.65rem", color: "#f7edd6", overflowWrap: "anywhere" }}>
      <Reveal delay={90}>
        <small style={{ color: brass, letterSpacing: ".1em" }}>{noticeDate(update.date)}</small>
        <h2 style={{ margin: ".35rem 0", fontFamily: "Georgia, serif", fontSize: narrow ? "1.6rem" : "2.3rem" }}>{banner.title}</h2>
        <div style={{ lineHeight: 1.5 }}>{banner.lead}</div>
      </Reveal>
      <Dispatch still={still}/>
      <FeatureCards accent={brass} soft="#d6e8df" caps={false} delay={300} sections={banner.sections}
        columns={narrow ? "minmax(0, 1fr)" : "repeat(auto-fit, minmax(min(14rem, 100%), 1fr))"} />
    </div>
  </Plate>;
}
