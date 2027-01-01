/*! erafield | World Tools overview and personal shortcuts. AGPL-3.0-or-later. */
import React,{useEffect,useRef,useState} from "react";
import AtlasIcon from "./AtlasIcon.jsx";
import {PREFERENCE_KEY,normalizeShortcuts,updateShortcuts} from "./worldToolsDirectory.js";
import {uiString} from "../../runtime/translator.js";
import {formatGameDateReadable} from "../../runtime/gameDates.js";
import {getNationFlags} from "../../runtime/assets.js";
import {resolvePolityFlag} from "../../runtime/polityFlags.js";
import {ToolFlag} from "./TerritoryTools.jsx";
import "./worldToolsHome.css";

const groups={"overview":"globe","gm-history":"book","countries-territory":"diplomatic","military":"military","simulation":"info","map":"settlement"};
const icons={ratings:"stats",modifiers:"sliders",supply:"social",equipment:"resource","master-ai":"spark",reminders:"chat",events:"event","interactive-event":"play","history-document":"book","roll-back-turn":"undo",forces:"military",difficulty:"sliders","edit-country":"institutions","annex-country":"globe","annex-regions":"route",regions:"search",groups:"social","add-country":"actions","edit-feature":"settlement","add-feature":"settlement"};
const icon=id=><AtlasIcon name={icons[id]||groups[id]||"diplomatic"}/>;
const descriptions={
    reminders:"Tell the AI what to remember.",events:"Add or edit timeline events.","interactive-event":"Play through an event as a scene.",
    "history-document":"Edit the AI's summary of past events.","roll-back-turn":"Return to an earlier turn.",
    "edit-country":"Edit identity, politics and finances.","annex-country":"Transfer a whole country.","annex-regions":"Transfer selected regions.",
    regions:"Check control, sovereignty and claims.",groups:"Manage groups and their territory.",puppets:"Manage subjects and their loyalty.",
    ratings:"Change base ratings and see military potential.",modifiers:"Add, edit or remove bonuses and penalties.",
    supply:"Adjust reserves, resources and war weariness.",equipment:"Edit spare stocks and formation requirements.",
    "add-country":"Create a new country.",forces:"Deploy, edit or reinforce units.",difficulty:"Choose how hard the game is.",
    "your-country":"Switch to another country.","edit-feature":"Edit cities, features and map layers.","add-feature":"Place a city or a new landmark.",
};
export function useShortcuts(ids){
    const [state,set]=useState(()=>{try{return normalizeShortcuts(JSON.parse(localStorage.getItem(PREFERENCE_KEY)),ids);}
        catch{return normalizeShortcuts(null,ids);}});
    useEffect(()=>{try{localStorage.setItem(PREFERENCE_KEY,JSON.stringify(state));}catch{/* Session only. */}},[state]);
    return {...state,visit:id=>set(old=>updateShortcuts(old,id,ids)),pin:id=>set(old=>updateShortcuts(old,id,ids,true))};
}
export function CampaignLabel({game,polities}){
    const [flags,setFlags]=useState({});
    useEffect(()=>{let active=true;getNationFlags().then(f=>{if(active)setFlags(f??{});}).catch(()=>{});
        return ()=>{active=false;};},[game?.country]);
    if(!game?.country)return null;
    const name=polities.find(p=>p.code===game.country)?.name||game.country;
    const image=resolvePolityFlag({polity:{polityKey:game.country,name},flags}).imageUrl;
    return <div className="ef-home-context"><span data-no-translate=""><ToolFlag name={name} image={image}/><b>{name}</b></span>
        {game.gameDate&&<time><AtlasIcon name="calendar"/>{formatGameDateReadable(game.gameDate)}</time>}</div>;
}
const Search=({search,busy})=><label className="ef-home-search">
    <input type="search" aria-label="Search tools" value={search.value} disabled={busy} placeholder={search.short?"Find a tool":"Find a tool or action"}
        onChange={e=>search.change(e.target.value)} onKeyDown={e=>{if(e.key==="Enter"&&!e.nativeEvent.isComposing)search.open();}}/><kbd>/</kbd></label>;
function Quick({entries,choose,busy,prefs,recent=false}){
    const ids=recent?prefs.recent:prefs.pins;
    const links=ids.map(id=>entries.find(e=>e.id===id)).filter(Boolean);
    if(recent&&!links.length)return null;
    return <div className="ef-home-quick"><small>{recent?"Recent":"Pinned"} {!recent&&prefs.pins.length+" / 4"}</small>
        {links.map(e=><div key={e.id} className="ef-home-shortcut"><button type="button" disabled={busy} onClick={()=>choose(e.id)}>{icon(e.id)}{uiString(e.title)}</button>
            {!recent&&<button type="button" aria-label={uiString("Remove shortcut")+" "+uiString(e.title)} onClick={()=>prefs.pin(e.id)} disabled={busy}>&#215;</button>}</div>)}
        {!recent&&prefs.pins.length<4&&<select aria-label="Pin a tool" value="" disabled={busy} onChange={e=>prefs.pin(e.target.value)}>
            <option value="" disabled>＋ Pin a tool</option>{entries.filter(e=>!ids.includes(e.id)).map(e=><option key={e.id} value={e.id}>{uiString(e.title)}</option>)}
        </select>}
    </div>;
}
export function WorldNavigation(props){
    const {tool,sections,category,changeCategory,busy,choose,search}=props;
    const ref=useRef(null);
    useEffect(()=>{
        const focus=e=>{
            if(e.key!=="/"||e.metaKey||e.ctrlKey||e.altKey||e.defaultPrevented||e.target?.closest?.("input,textarea,select,[contenteditable=true]"))return;
            const host=ref.current?.closest(".oh-cheats-workspace");
            const input=host&&[...host.querySelectorAll(".ef-home-search input")].find(x=>x.offsetWidth&&!x.disabled);
            if(input){e.preventDefault();input.focus();input.select();}
        };
        window.addEventListener("keydown",focus);
        return ()=>window.removeEventListener("keydown",focus);
    },[]);
    const all=[{id:"overview",title:"Overview"},...sections];
    return <nav className="ef-home-nav" ref={ref} aria-label="World Tools" data-tool={!!tool}>
        <div className="ef-home-small">
            <select aria-label="World Tools section" value={category} disabled={busy} onChange={e=>changeCategory(e.target.value)}>
                {all.map(g=><option key={g.id} value={g.id}>{uiString(g.title)}</option>)}
            </select>
            {tool && category === "military" ? <select aria-label="Military tool" value={tool} disabled={busy} onChange={e=>choose(e.target.value)}>
                {sections.find(g=>g.id===category)?.entries.map(t=><option key={t.id} value={t.id}>{uiString(t.title)}</option>)}
            </select> : tool&&<Search search={{...search,short:true}} busy={busy}/>}
        </div>
        <div className="ef-home-side">
            {tool&&<Search search={{...search,short:true}} busy={busy}/>}
            {all.map(g=><React.Fragment key={g.id}>
                {g.id===sections[0]?.id&&<small>Sections</small>}
                <button type="button" disabled={busy} aria-current={category===g.id&&!search.value} onClick={()=>changeCategory(g.id)}>{icon(g.id)}{uiString(g.title)}</button>
                {tool&&category===g.id&&g.entries?.map(e=><button type="button" className="ef-home-child" key={e.id} disabled={busy||tool===e.id} aria-current={tool===e.id} onClick={()=>choose(e.id)}>{uiString(e.title)}</button>)}
            </React.Fragment>)}
            <Quick {...props}/><Quick {...props} recent/>
            <p>Edits affect this campaign. The world keeps evolving.</p>
        </div>
    </nav>;
}
function Compass(){
    return <svg className="ef-home-compass" viewBox="0 0 170 170" aria-hidden="true" fill="none" stroke="currentColor">
        <circle cx="85" cy="85" r="68"/><circle cx="85" cy="85" r="61" strokeDasharray="1 3" strokeWidth="6"/>
        {Array.from({length:8},(_,i)=><g key={i} transform={"rotate("+i*45+" 85 85)"}>
            <path d={"M75 75L85 "+(i%2?34:4)+"L95 75L85 85Z"}/><path fill="currentColor" d={"M75 75L85 "+(i%2?34:4)+"V85Z"}/>
        </g>)}<circle cx="85" cy="85" r="9" fill="#192b3a"/>
    </svg>;
}
export function WorldHome(props){
    const {directory,category,changeCategory,choose,search,prefs,busy,sections,entries,startMaster}=props;
    const [draft,setDraft]=useState("");
    const query=search.value.trim(),overview=category==="overview"&&!query;
    const featuredMaster=!query&&(category==="overview"||category==="gm-history");
    const renderGroup=group=><section key={group.id}>
        <button type="button" className="ef-home-heading" onClick={()=>changeCategory(group.id)}>{icon(group.id)}{uiString(group.title)} <span>›</span></button>
        {group.entries.filter(e=>!featuredMaster||e.id!=="master-ai").map(e=>{
            const pinned=prefs.pins.includes(e.id);
            return <div className="ef-home-row" key={e.id}>
                <button type="button" disabled={busy} onClick={()=>choose(e.id)}>{icon(e.id)}<strong>{uiString(e.title)}</strong><small>{uiString(descriptions[e.id]||e.subtitle)}</small></button>
                <button type="button" aria-pressed={pinned} aria-label={uiString(pinned?"Unpin":"Pin")+" "+uiString(e.title)}
                    disabled={busy||(!pinned&&prefs.pins.length===4)} onClick={()=>prefs.pin(e.id)}>{pinned?"★":"☆"}</button>
            </div>;
        })}
    </section>;
    return <div className="ef-home" data-overview={overview}>
        <div className="ef-home-head"><h2>{query?"Search results":overview?"Overview":uiString(sections.find(g=>g.id===category)?.title||"World Tools")}</h2><Search {...{search,busy}}/></div>
        {featuredMaster&&<form className="ef-home-master" onSubmit={e=>{e.preventDefault();startMaster(draft);}}>
            <Compass/><h3>{icon("master-ai")} Game Master</h3><span>Start a draft here. Review it in Game Master before anything changes.</span>
            <div><input value={draft} aria-label="Game Master draft" onChange={e=>setDraft(e.target.value)} placeholder="What would you like to change?"/>
                <button type="submit" disabled={busy}>Open Game Master →</button></div>
        </form>}
        {overview&&<div className="ef-home-short"><Quick {...props}/><div className="ef-home-sections">{sections.map(g=><button type="button" key={g.id} onClick={()=>changeCategory(g.id)}>{icon(g.id)}{uiString(g.title)}</button>)}</div><Quick {...props} recent/></div>}
        <div className="ef-home-grid">{(overview?[["gm-history","military","simulation"],["countries-territory","map"]]:[directory.map(g=>g.id)]).map((ids,i)=>
            <div key={i}>{ids.map(id=>directory.find(g=>g.id===id)).filter(Boolean).map(renderGroup)}</div>)}</div>
        {!directory.length&&<p>No matching tools.</p>}
        <footer><span>{prefs.pins.length===4?"Unpin a tool to make room.":"Star a tool to keep it in the sidebar."}</span>
            <span>{entries.length} {uiString("tools")} / {sections.length} {uiString("sections")}</span></footer>
    </div>;
}