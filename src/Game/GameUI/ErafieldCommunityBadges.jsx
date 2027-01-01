import {createContext, useCallback, useContext, useEffect, useMemo, useState} from "react";
import {communityBadgeCache} from "../../runtime/communityBadgeCache.js";
import "./erafieldCommunityBadges.css";

// Only the server's staffRole may supply the two office insignia.
export const recognition = Object.freeze(["developer","verified_designer","closed_beta_tester"]);
export const badgeNames = Object.freeze({
  developer:"Developer", moderator:"Moderator", administrator:"Administrator",
  verified_designer:"Verified Designer", closed_beta_tester:"Closed Beta Tester"
});

// Painted as paths at both sizes so list rows do not need a font, sprite URL or SVG ids.
function Device({kind}) {
  switch (kind) {
    case "developer":
      return <>
        <path fill="#116854" d="M32 2 58 17v30L32 62 6 47V17Z"/>
        <path fill="#66e5c4" d="M32 2 58 17l-5 3L32 8 11 20l-5-3Z"/>
        <path fill="#b5ffe4" d="M32 2v6L11 20l-5-3Z"/>
        <path fill="#2ab99d" d="m6 17 6 3v24l20 12v6L6 47Zm52 0v30l-6-3V20Z"/>
        <path fill="#6de6bf" d="m32 62 26-15-6-3-20 12Z"/>
        <path fill="#103f3c" d="M32 9 52 21v22L32 55 12 43V21Z"/>
        <path fill="#19564b" d="M12 21 32 9l20 12-40 20Z"/>
        <path fill="none" stroke="#c7ffeb" strokeWidth="4.3" strokeLinejoin="miter" d="m24 25-8 7 8 7m16-14 8 7-8 7"/>
        <path stroke="#55f7bc" strokeWidth="4" d="m36 20-8 24"/>
      </>;
    case "moderator":
      return <>
        <path fill="#508dd6" d="M32 2Q44 9 57 10v19Q57 49 32 62 7 49 7 29V10Q20 9 32 2Z"/>
        <path fill="#bbeaff" d="M32 2Q44 9 57 10l-5 5Q42 14 32 8q-10 6-20 7L7 10Q20 9 32 2Z"/>
        <path fill="#83d1ff" d="M7 10l5 5v14q0 17 20 27v6Q7 49 7 29Z"/>
        <path fill="#102f59" d="M32 8q10 6 20 7v14q0 16-20 27Q12 45 12 29V15q10-1 20-7Z"/>
        <path fill="#2360a4" d="M32 12q9 5 17 6v11q0 14-17 24Q15 43 15 29V18q8-1 17-6Z"/>
        <path fill="#173e7a" d="M32 12q9 5 17 6v11q0 14-17 24Z"/>
        <path fill="none" stroke="#e3f7ff" strokeWidth="5.6" d="m20 30 9 9 16-17"/>
      </>;
    case "administrator":
      return <>
        <path fill="#9e6125" d="m4 17 16 11L32 7l12 21 16-11-8 32-20 9-20-9Z"/>
        <path fill="#ffd46a" d="m4 17 16 9L32 7l12 19 16-9-9 25H13Z"/>
        <path fill="#fff0b0" d="M4 17 20 26l-7 16Zm16 9L32 7v35Zm24 0 16-9-9 25Z"/>
        <path fill="#d8912c" d="M32 7v35l12-16Zm-19 35 7-16 7 16Z"/>
        <path fill="#66401a" d="M12 40h40v9H12Z"/>
        <path fill="#ffda74" d="M12 43h40v5H12Zm3 8h34l-17 7Z"/>
        <path fill="#fff3bc" d="m32 1 5 6-5 6-5-6ZM1 14l4-4 4 4-4 5Zm54 0 4-4 4 4-4 5ZM32 20l8 11-8 11-8-11Z"/>
        <path fill="#853f20" d="m32 23 5.5 8-5.5 8-5.5-8Z"/>
        <path fill="#ff9953" d="m32 23 5.5 8H32v8l-5.5-8Z"/>
      </>;
    case "verified_designer":
      return <>
        <path fill="#ad8cec" d="M32 1 42 17l16-9-9 17 14 7-14 7 9 17-16-9-10 16-10-16-16 9 9-17-14-7 14-7L6 8l16 9Z"/>
        <circle cx="32" cy="32" r="23" fill="#43296d" stroke="#e7d2ff" strokeWidth="2"/>
        <path fill="#7750ad" d="M32 2 40 24l21 8-21 8-8 22-8-22-21-8 21-8Z"/>
        <path fill="#f3e8ff" d="M32 2v30L24 24Zm29 30H32l8-8ZM32 62V32l8 8ZM3 32h29l-8 8Z"/>
        <circle cx="32" cy="32" r="14" fill="#462767" stroke="#caa4ff" strokeWidth="2.5"/>
        <path fill="none" stroke="#fff4ff" strokeWidth="4.5" d="m23.5 31 6 6 11-11"/>
      </>;
    case "closed_beta_tester":
      return <>
        <path fill="#96413e" d="M12 11Q26 6 37 10T59 9L48 24l11 11q-10 5-23 1T12 37Z"/>
        <path fill="#f28572" d="M12 11Q26 6 37 10T59 9L48 24l11 9q-10 3-23-1T12 33Z"/>
        <path fill="#ffb5a0" d="M12 11Q24 6 34 9v23q-10-4-22 1Z"/>
        <path fill="#853639" d="m28 12 3 6 6 2-6 2-3 6-3-6-6-2 6-2Z"/>
        <path stroke="#ffe0bd" strokeWidth="5" d="M11 7v50"/>
        <circle cx="11" cy="7" r="4.5" fill="#ffe0bd"/>
      </>;
    default: return null;
  }
}

const legacy = recognition.map(key => ({key,name:badgeNames[key]}));
const defaults = {items:legacy,definitions:new Map(legacy.map(item => [item.key,item]))};
const Catalogue = createContext(defaults);
const isOffice = key => key === "administrator" || key === "moderator";
export const badgeColors = item => /^#[0-9a-f]{6}$/i.test(item?.color) ? {
  "--badge-ink":"color-mix(in srgb, "+item.color+" 55%, white)",
  "--badge-base":"color-mix(in srgb, "+item.color+" 18%, #0c1619)"
} : undefined;

export function BadgeCatalogueProvider({children,call,revision,checking}) {
  const [wanted,want] = useState(false);
  const [record,setRecord] = useState(null);
  const dynamic = typeof revision === "string";
  const result = record?.call === call && record.revision === revision ? record : null;
  const reload = useCallback(() => setRecord(null),[]);
  useEffect(() => {
    if (!wanted || !dynamic || result || checking) return;
    let active = true;
    communityBadgeCache.catalog(call,revision).then(reply => {
      if (active) setRecord({call,revision,...reply});
    });
    return () => {active = false;};
  },[wanted,dynamic,result,checking,revision,call]);
  const value = useMemo(() => {
    if (!dynamic) return defaults;
    const items = result?.value || [];
    return {call,want,checking,items,reload,busy:!result,error:result?.code,
      definitions:new Map(items.map(item => [item.key,item]))};
  },[call,dynamic,checking,result,reload]);
  return <Catalogue.Provider value={value}>{children}</Catalogue.Provider>;
}

export function useBadgeCatalogue(needed = true) {
  const catalogue = useContext(Catalogue);
  const want = catalogue.want;
  useEffect(() => {if (needed) want?.(true);},[needed,want]);
  return catalogue;
}

export function Insignia({kind,definition,image}) {
  const office = isOffice(kind);
  const {call,checking,definitions} = useBadgeCatalogue(!office && !definition);
  const item = !office && (definition ?? definitions.get(kind));
  const id = !image && item?.artId;
  const [art,setArt] = useState(null);
  useEffect(() => {
    if (!call || !id || checking || art?.id === id) return;
    let active = true, timer;
    function load(retry) {
      communityBadgeCache.image(call,id).then(png => {
        if (!active) return;
        if (png) setArt({id,png});
        else if (retry) timer = setTimeout(() => load(false),600);
      });
    }
    load(true);
    return () => {active = false; clearTimeout(timer);};
  },[call,id,checking,art]);
  const png = !office && (image || (id && art?.id === id && art.png));
  if (png) return <img alt="" className="ef-insignia" width="32" height="32"
    src={"data:image/png;base64,"+png.replace(/^data:image\/png;base64,/,"")}/>;
  return <svg viewBox="0 0 64 64" aria-hidden="true" focusable="false" className="ef-insignia" width="32" height="32">
    {Object.hasOwn(badgeNames,kind) ? <Device kind={kind}/> :
      <path fill="currentColor" d="M32 4 57 18v28L32 60 7 46V18Z"/>}
  </svg>;
}

export function CommunityBadge({kind,definition,image}) {
  const office = isOffice(kind);
  const {definitions} = useBadgeCatalogue(!office && !definition);
  const item = !office && (definition ?? definitions.get(kind));
  if (!office && !item) return null;
  return <span className="ef-com-marker" data-badge={kind} style={badgeColors(item)}
    data-staff={office ? "" : undefined} title={item?.description || undefined} data-no-translate="">
    <Insignia kind={kind} definition={item} image={image}/><span dir="auto">{office ? badgeNames[kind] : item.name}</span>
  </span>;
}

export function BadgeStrip({role,displayed}) {
  const office = isOffice(role);
  const {items} = useBadgeCatalogue(!!displayed?.length);
  const visible = items.filter(item => !isOffice(item.key) && displayed?.includes(item.key));
  if (!office && !visible.length) return null;
  return <span className="ef-badge-strip">
    {office && <CommunityBadge kind={role}/>}
    {visible.map(item => <CommunityBadge key={item.key} kind={item.key} definition={item}/>)}
  </span>;
}
