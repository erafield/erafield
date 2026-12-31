/*! erafield | Political illustration selection and portable vector data. AGPL-3.0-or-later */
import { gameDateYear, isCanonicalGameDate } from "./gameDates.js";

// Windows describe the elevation pictured here. A designer's explicit choice
// can deliberately place a building in an alternate history.
export const landmarks = [
  ["rada","Verkhovna Rada","Kyiv",1949,"UKR|Ukraine","Kyiv|Kiev|Київ"],
  ["sejm","Sejm","Warsaw",1947,"POL|Poland|Republic of Poland","Warsaw|Warszawa"],
  ["reichstag","Reichstag","Berlin",1894,"DEU|Germany|German Empire|German Reich|Federal Republic of Germany|German Republic","Berlin"],
  ["westminster","Palace of Westminster","London",1870,"GBR|United Kingdom|United Kingdom of Great Britain and Northern Ireland|United Kingdom of Great Britain and Ireland|British Empire","London"],
  ["capitol","United States Capitol","Washington",1866,"USA|United States of America|United States","Washington|Washington DC|Washington, D.C.|Washington, DC"],
  ["saeima","Saeima","Riga",1922,"LVA|Latvia|Republic of Latvia","Rīga|Riga"],
  ["bourbon","Palais Bourbon","Paris",1810,"FRA|France|French Republic|Kingdom of France|French Empire","Paris"],
  ["diet","National Diet Building","Tokyo",1936,"JPN|Japan|Empire of Japan","Tokyo|Tōkyō"],
  ["centre-block","Centre Block","Ottawa",1927,"CAN|Canada|Dominion of Canada","Ottawa"],
  ["orszaghaz","Hungarian Parliament","Budapest",1904,"HUN|Hungary|Kingdom of Hungary|Republic of Hungary","Budapest"],
].map(([id,label,city,from,aliases,capitals])=>({id,label,city,from,aliases:aliases.toLowerCase().split("|"),capitals:capitals.toLowerCase().split("|")}));

export const styles = {
  forum:"Classical assembly", fortress:"Medieval keep", guildhall:"Council hall",
  palazzo:"Renaissance palace", imperial:"Imperial palace", portico:"Neoclassical parliament",
  divan:"Ottoman council", court:"East Asian court", durbar:"South Asian palace",
  monument:"Monumental assembly", modern:"Modern parliament", glass:"Contemporary assembly",
  gathering:"Assembly grounds", command:"Military headquarters", sanctuary:"Religious complex",
  provisional:"Provisional headquarters", residence:"Diplomatic residence",
};
const known = new Set([...Object.keys(styles), ...landmarks.map(b=>b.id)]);
const norm = v=>typeof v==="string"?v.trim().toLowerCase():"";
const traditions = [
  ["court",/^(?:chn|china|republic of china|qing|qing empire|jpn|japan|empire of japan|kor|korea|joseon|republic of korea|vnm|vietnam)$/],
  ["durbar",/^(?:ind|india|republic of india|british raj|british india|pak|pakistan|mughal empire|bangladesh|bgd)$/],
  ["divan",/^(?:tur|türkiye|turkey|ottoman empire|ottoman state)$/],
  ["monument",/^(?:ussr|uss|soviet union|union of soviet socialist republics)$/],
];
export function chooseArchitecture({profile, date, code, name, capital, override}={}) {
  const year=isCanonicalGameDate(date) ? gameDateYear(date) : null;
  const keys=[profile?.polityKey,code,name].map(norm).filter(Boolean);
  const city=norm(capital);
  const type=profile?.politicalSystem?.type;
  const form=norm(profile?.government?.form || profile?.politicalSystem?.label);
  const traditional=traditions.find(([,re])=>keys.some(key=>re.test(key)))?.[0];
  const fixed=normalizeArtwork(override);
  if(fixed) return {id:fixed.id, drawing:fixed.drawing, year};
  let special;
  if (/\bin exile\b|\bin-exile\b/.test(form)) special="residence";
  else if(type==="military_regime" || /\bjunta\b/.test(form)) special="command";
  else if(type==="theocracy") special="sanctuary";
  else if(type==="revolutionary_government") special="provisional";
  else if(/\b(tribal|tribe|clan council)\b/.test(form)) special="gathering";
  else if(type==="absolute_monarchy") special=traditional && traditional!=="monument"?traditional:
    year!=null && year<500?"forum":year!=null && year<1450?"fortress":"imperial";
  if(special)return {id:special,year};
  if(year!=null){
    const building=landmarks.find(b=>year>=b.from && keys.some(key=>b.aliases.includes(key)) &&
      (!city||b.capitals.includes(city)) && !(b.id==="reichstag" && year>=1933 && year<1999) &&
      !(b.id==="saeima" && year>=1935 && year<1990));
    if(building)return {id:building.id,year};
  }
  if(traditional && (year==null || year<1950 || traditional==="monument"))return {id:traditional,year};
  const id=year==null?"portico":year<500?"forum":year<1450?"guildhall":year<1750?"palazzo":
    year<1950?"portico":year<2000?"modern":"glass";
  return {id,year};
}

// Imports are data, never markup. The native loader revalidates the same
// restricted shapes on restore, including files which bypassed the editor.
const shapes = new Set(["g","path","rect","circle","ellipse","line","polyline","polygon"]);
const numeric = new Set("x y x1 y1 x2 y2 width height cx cy r rx ry stroke-width opacity stroke-opacity fill-opacity".split(" "));
const numbers = /^[-+\d.eE,\s]+$/;
const paint = /^(?:none|currentColor|transparent|black|white|#[0-9a-f]{3,8})$/i;
function allowed(k,v) {
  if(typeof v!=="string"||!v||v.length>16384)return false;
  if(numeric.has(k))return v.length<=24 && Number.isFinite(Number(v)) && Math.abs(Number(v))<=100000;
  if(k==="stroke"||k==="fill")return paint.test(v);
  if(k==="d")return /^[MmZzLlHhVvCcSsQqTtAa0-9eE+.,\s-]+$/.test(v);
  if(k==="points")return numbers.test(v);
  if(k==="transform")return v.length<256 && /^(?:(?:matrix|scale|translate|rotate|skewX|skewY)\([-+\d.eE,\s]+\)[ ,]*)+$/.test(v);
  if(k==="stroke-linecap"||k==="stroke-linejoin")return /^(round|square|butt|bevel|miter)$/.test(v);
  return k==="fill-rule" && /^(evenodd|nonzero)$/.test(v);
}
export function normalizeArtwork(input) {
  if(!input || typeof input.id!=="string")return null;
  if(known.has(input.id))return {id:input.id};
  if(input.id!=="custom")return null;
  const raw=input.drawing;
  if(typeof raw?.viewBox!=="string" || raw.viewBox.length>100)return null;
  const box=raw.viewBox.trim().split(/[ ,\s]+/).map(Number);
  if(box.length!==4 || !box.every(n=>Number.isFinite(n)&&Math.abs(n)<=100000) || box[2]<=0 || box[3]<=0)return null;
  let count=0,size=0,geometry=0;
  function verify(node,depth) {
    if(++count>512 || depth>12 || !shapes.has(node?.tag) || !Array.isArray(node.children) ||
      !node.attrs || typeof node.attrs!=="object" || node.children.length>512)throw Error();
    if(node.tag!=="g")geometry++;
    const attrs={};
    for(const [k,v] of Object.entries(node.attrs)){
      if(!allowed(k,v) || (size+=k.length+v.length)>48000)throw Error();
      attrs[k]=v;
    }
    return {tag:node.tag,attrs,children:node.children.map(child=>verify(child,depth+1))};
  }
  try{
    const root=verify(raw.root,0);
    return geometry ? {id:"custom",drawing:{viewBox:box.join(" "),root}} : null;
  }catch{return null;}
}

export function importAssemblySvg(xml) {
  if(typeof xml!=="string"||xml.length>65536||/<!DOCTYPE|<!ENTITY|<\?xml-stylesheet/i.test(xml))return null;
  const doc=new DOMParser().parseFromString(xml,"image/svg+xml");
  const svg=doc.documentElement;
  if(svg.localName!=="svg"||doc.querySelector("parsererror"))return null;
  function convert(el,depth){
    if(depth>12)throw Error();
    const attrs={};
    for(const a of el.attributes){
      if(["id","class","xmlns","version","aria-label","role"].includes(a.name)||a.name.startsWith("xmlns:"))continue;
      if(el===svg && ["width","height","viewBox"].includes(a.name))continue;
      if(!allowed(a.name,a.value))throw Error();
      attrs[a.name]=a.value;
    }
    return {tag:el===svg?"g":el.tagName,attrs,children:[...el.children].filter(e=>!["title","desc","metadata"].includes(e.localName)).map(e=>convert(e,depth+1))};
  }
  try{
    const viewBox=svg.getAttribute("viewBox")||["0","0",svg.getAttribute("width"),svg.getAttribute("height")].join(" ");
    return normalizeArtwork({id:"custom",drawing:{viewBox,root:convert(svg,0)}});
  }catch{return null;}
}
