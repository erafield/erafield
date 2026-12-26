// Visual only. Leave both existing paint definitions untouched on old maps.
export const borderPresets = {
  Modern: { style:"solid", colour:"#05080d", width:1, opacity:94 },
  Ancient: { style:"national", colour:"#705836", width:3, opacity:74 },
  Medieval: { style:"dotted", colour:"#412919", width:1.6, opacity:90 },
  Imperial: { style:"dashed", colour:"#332419", width:1.3, opacity:95 },
  Minimalist: { style:"solid", colour:"#303735", width:.55, opacity:65 },
};
export const styles = ["solid","dashed","dotted","soft","national","hidden"];
export function borderStyle(raw) {
  if (typeof raw==="string" && raw.length<=256) {
    try {raw=JSON.parse(raw);} catch {return null;}
  }
  if (!raw || !styles.includes(raw.style) || typeof raw.colour!=="string" || !/^#[a-f0-9]{6}$/i.test(raw.colour)
    || !Number.isFinite(raw.width) || raw.width<.25 || raw.width>5
    || !Number.isFinite(raw.opacity) || raw.opacity<0 || raw.opacity>100) return null;
  const {style,colour,width,opacity}=raw;
  return {style,colour,width,opacity};
}
export function borderPaint(value, visible, widths, owners=[]) {
  const {style,colour,width,opacity}=value;
  const soft=style==="soft"||style==="national";
  const alpha=visible&&style!=="hidden"?opacity/100:0;
  const lineWidth=["interpolate",["linear"],["zoom"],...widths.flatMap(([z,w])=>[z,w*width])];
  const byCountry=key=>style==="national" && owners.length
    ? ["match",["get",key],...owners.flat(),colour] : colour;
  const line={
    "line-color":byCountry("owner0"),
    "line-width":lineWidth,
    "line-opacity":alpha,
    "line-blur":soft?width*1.6:0,
    ...(style==="dashed"?{"line-dasharray":[4,3]}:style==="dotted"?{"line-dasharray":[.1,2.4]}:{}),
  };
  return {line,shadow:{
    ...line,"line-color":style==="national"?byCountry("owner1"):"#010408",
    "line-opacity":soft?alpha*.8:style==="solid"?alpha*.4:0,
    "line-width":["interpolate",["linear"],["zoom"],...widths.flatMap(([z,w])=>[z,w*width*(soft?2.3:1.9)])],
    "line-blur":soft?width*3:width,
  }};
}
