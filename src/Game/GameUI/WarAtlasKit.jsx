import React, { useContext, useEffect, useState } from "react";
import AtlasIcon from "./AtlasIcon.jsx";
import { warArmyColor } from "../Map/warInkPalette.js";
import { getNationFlags } from "../../runtime/assets.js";
import { resolvePolityFlag } from "../../runtime/polityFlags.js";
import { bundledFlagUrl } from "../../runtime/countryFlags.js";

// i18n-ignore: local artwork
const marks = {
  expand:'M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5',target:'M3 12a9 9 0 1 1 18 0 9 9 0 1 1-18 0M12 1v5m0 12v5M1 12h5m12 0h5M10 12a2 2 0 1 1 4 0 2 2 0 0 1-4 0',
  layers:'M2 8l10-5 10 5-10 5ZM2 12.5l10 5 10-5M2 17l10 5 10-5', land:'M3 6h18v12H3zM3 6l18 12M21 6 3 18',
  air:'M11 4Q12 0 13 4l1 6 8 5v2l-8-2-.5 4 2.5 2v1l-4-1-4 1v-1l2.5-2-.5-4-8 2v-2l8-5Z',
  navy:'M12 9V21M8 11h8M3 14c1 4 4 6 9 7 5-1 8-3 9-7M3 18v-4h3m12 0h3v4M9 6a3 3 0 1 1 6 0 3 3 0 0 1-6 0',
  box:'M3 7l9-4 9 4v10l-9 4-9-4ZM3 7l9 4 9-4M12 11v10M7.5 5 17 9v4',
  sword:'m3 3 4 1 12 13-2 2L4 7ZM14 20l6-6m-2 4 3 3M3 21l3-3m-2-4 6 6M4 17l5-5m6-3 3-5 3-1-1 4-4 5m-4 3-5 5',
  shield:'M12 2l8 3v6q0 7-8 11-8-4-8-11V5Z', fort:'M3 20V4h4v4h3V4h4v4h3V4h4v16h-7v-4a2 2 0 1 0-4 0v4Z',
  move:'M5 18a2 2 0 1 1 0 4 2 2 0 1 1 0-4Zm1-3 2-4 5 1 5-8M12 5l7-2 2 7',withdraw:'M4 4v16m6-8h11m-6-5-5 5 5 5',
  eye:'M2 12q10-14 20 0-10 14-20 0ZM8.5 12a3.5 3.5 0 1 1 7 0 3.5 3.5 0 1 1-7 0Z',
  send:'M3 4l18 8-18 8 3-8Zm3 8h14',flag:'M5 22V3q4-2 8 0t7 0v11q-3 2-7 0t-8 0',
  arrow:'M3 12h17m-7-7 7 7-7 7', plus:'M4 12h16M12 4v16',minus:'M4 12h16',rewind:'M5 5v14l11-7zM20 5v14',back:'M19 5v14L8 12zM4 5v14',
  clock:'M3 12a9 9 0 1 1 18 0 9 9 0 1 1-18 0Zm9-5v6l4 2',loc:'M19 10q0 5-7 12Q5 15 5 10a7 7 0 1 1 14 0ZM9.5 10a2.5 2.5 0 1 1 5 0 2.5 2.5 0 0 1-5 0',
  line:'M3 18l6-7 5 2 7-9M4 12l-2-2m6-3L6 4m9 5-1-3M20 16l2 2m-11-1 1 3',
  orders:'M7 5H4v16h16V5h-3M8 3h8v4H8ZM8 12h8m-8 4h6',
  caret:'M5 9l7 7 7-7', rise:'M4 17l6-7 4 4 7-9m-6 0h6v6',north:'M4 17l8-14 8 14-8-3z',
  route2:'M3 18a2 2 0 1 0 4 0 2 2 0 0 0-4 0ZM7 18h10q4 0 4-3t-4-3H8q-5 0-5-3t5-3h12M16 2l4 4-4 4',
  pause: "M8 5v14m8-14v14", play: "M6 4v16l13-8Z",
  undo: "M9 5l-6 6 6 6M4 11h10a6 6 0 0 1 0 12",
};

export function WarIcon({ name, size = 24, color = "currentColor", style, ...rest }) {
  const box = { width: size, height: size, flexShrink: 0, color, ...style };
  return marks[name] ? <svg viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"
    style={box} {...rest}><path d={marks[name]} /></svg>
    : <span aria-hidden="true" style={{ ...box, display: "inline-flex", fontSize: size }} {...rest}><AtlasIcon name={name} /></span>;
}

const Heraldry = React.createContext({});
export function WarFlags({ world, front, children }) {
  const [flags, setFlags] = useState(null);
  useEffect(() => {
    let current = true;
    setFlags(null);
    if (front) getNationFlags().then((catalog) => { if (current) setFlags(catalog); }).catch(() => {});
    return () => { current = false; };
  }, [front]);
  return <Heraldry.Provider value={{ world, flags }}>{children}</Heraldry.Provider>;
}

export function WarFlag({ name, width = 40 }) {
  const { world, flags } = useContext(Heraldry);
  const [failed, setFailed] = useState(null);
  const url = name && resolvePolityFlag({ polity: { polityKey: name, name }, world: world || {}, flags: flags || {} })?.imageUrl;
  return url && failed !== url ? <img alt="" style={{ width, aspectRatio: "5/3", objectFit: "fill", flexShrink: 0,
    borderRadius: 2, boxShadow: "0 0 0 1px #ffffff38" }} src={bundledFlagUrl(url)} onError={() => setFailed(url)} />
    : <WarIcon name="flag" size="1.4em" color="var(--ef-sage)" />;
}

function roman(n) {
  if (!Number.isInteger(n) || n < 1 || n > 39) return n;
  return "X".repeat(Math.floor(n / 10)) + ["","I","II","III","IV","V","VI","VII","VIII","IX"][n % 10];
}

export function WarBadge({ number, size = 48, badge }) {
  const label = badge?.insignia ?? String(roman(number));
  return <svg viewBox="0 0 56 64" aria-hidden="true" style={{ width: size, flexShrink: 0, color: badge?.colour ?? warArmyColor(number - 1) }}>
    <path d="M2 2H54V35Q54 49 28 62Q2 49 2 35Z" fill="#162C32" stroke="currentColor" strokeWidth="2"/>
    <path d="M7 7H49V34Q49 46 28 56Q7 46 7 34Z" fill="currentColor" fillOpacity=".08" stroke="currentColor" />
    <path d="M8 36Q28 56 48 36Q44 47 28 55Q13 48 8 36" fill="currentColor" opacity=".48"/>
    <text x="28" y="37" textAnchor="middle" fill="currentColor" fontFamily="Crimson Text, serif" fontWeight="600"
      fontSize={Math.min(27, 62 / label.length)}>{label}</text>
  </svg>;
}

export const warCamera = (action, point) => window.dispatchEvent(new CustomEvent("ef-war-camera", { detail: { action, point } }));
export const focusWarPoint = (lng, lat) => warCamera("focus", [lng, lat]);
