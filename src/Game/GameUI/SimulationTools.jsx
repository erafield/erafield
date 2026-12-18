/*! erafield | World Tools simulation panels. AGPL-3.0-or-later. */
import React,{useEffect,useState} from "react";
import {DIFFICULTY_LEVELS,normalizeDifficulty} from "../../runtime/difficulty.js";
import {edgeOfDifficulty} from "../../runtime/fronts/handicap.js";
import {resolvePolityFlag} from "../../runtime/polityFlags.js";
import {getNationFlags} from "../../runtime/assets.js";
import {uiString} from "../../runtime/translator.js";
import {ToolFlag} from "./TerritoryTools.jsx";
import {useTurnRunning} from "./useTurnRunning.js";
import "./worldToolsCommand.css";

const descriptions={
    "very-easy":["Most plans succeed.","Other governments tend to cooperate, and setbacks are easier to overcome.","#8bd5ae","M12 21V10M12 15Q2 15 2 6Q12 6 12 15M12 11Q12 2 22 2Q22 11 12 11"],
    easy:["Even risky plans often work.","Rivals give you more room to recover from mistakes.","#b6d790","M12 2V4M12 20V22M2 12H4M20 12H22M5 5L7 7M17 17L19 19M5 19L7 17M17 7L19 5M17 12A5 5 0 1 1 7 12A5 5 0 1 1 17 12"],
    medium:["Neither side gets an advantage.","Plans stand or fall on the resources and opposition you face.","#bfd4e4","M12 3V20M7 21H17M3 7L12 5L21 7M5 7L2 15Q5 18 8 15L5 7M19 7L16 15Q19 18 22 15Z"],
    hard:["Expect delays and extra costs.","Rivals are more demanding and mistakes carry greater consequences.","#edd087","M3 21L9 15M4 13L11 20M7 15L18 4L22 3L21 7L10 18"],
    "very-hard":["Most plans face serious setbacks.","Rivals act quickly and allies are slower to offer help.","#efae78","M12 2Q18 7 16 11L20 8Q25 19 13 22Q1 21 5 11L8 7L9 12Q13 8 12 2M12 21Q8 18 12 14Q16 18 12 21"],
    impossible:["Even a small win comes at a cost.","Expect determined opposition and little margin for error.","#f19791","M8 21V17C0 16 1 3 12 3C23 3 24 16 16 17V21ZM10 18V21M14 18V21M7 11A2 2 0 1 0 11 11A2 2 0 1 0 7 11M14 11A2 2 0 1 0 18 11A2 2 0 1 0 14 11"],
};
export function DifficultyPanel({game,busy,save}){
    const [stats,toggle]=useState(false);
    const running=useTurnRunning(),active=normalizeDifficulty(game?.difficulty);
    const level=DIFFICULTY_LEVELS.find(l=>l.id===active);
    const edge=edgeOfDifficulty(active);
    return <section className="ef-command ef-simulation">
        <div className="ef-c-line"><span>Applies from the next simulation decision.</span><small>Saves on selection</small></div>
        <div className="ef-c-levels">{DIFFICULTY_LEVELS.map(({id,label})=>{
            const [text,,color,path]=descriptions[id];
            return <button type="button" className="ef-c-level" key={id} disabled={!game||busy||running} aria-pressed={id===active} onClick={()=>{if(id!==active)save(id);}}>
                <strong><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="1.7" strokeLinejoin="round" strokeLinecap="round" aria-hidden="true"><path d={path}/></svg>
                    {uiString(label)}{active===id&&<span aria-hidden="true">✓</span>}</strong>
                <span>{uiString(text)}</span>
            </button>;
        })}</div>
        <article className="ef-c-box">
            <div className="ef-c-line"><h3>{uiString(level.label)}</h3><button type="button" aria-expanded={stats} onClick={()=>toggle(!stats)}>{stats?"Hide numbers":"Show numbers"}</button></div>
            <div>{uiString(descriptions[active][1])}</div>
            {stats&&<>
                <strong>Enemy armies compared with Medium</strong>
                <div className="ef-c-stats">{[["Power","power"],["Advance","pace"],["Reserves","reserves"],["Recovery","mend"]].map(([label,key])=>{
                    const percent=Math.round((edge[key]-1)*100);
                    return <div key={key}><small>{uiString(label)}</small><strong>{percent>0?"+":""}{percent}%</strong></div>;
                })}</div>
                <small>Only the enemy side gets these modifiers in land battles with players on one side. Battles with players on both sides or neither side stay even.</small>
            </>}
        </article>
        <small>World Tools edits stay the same at every difficulty.</small>
    </section>;
}

export function CountrySwitchPanel({game,polities,busy,apply}){
    const [query,search]=useState(""),[page,go]=useState(0),[choice,select]=useState(""),[review,confirm]=useState(false);
    const [flags,display]=useState({});
    const running=useTurnRunning();
    useEffect(()=>{let active=true;getNationFlags({force:true}).then(f=>{if(active)display(f??{});}).catch(()=>{});
        return()=>{active=false;};},[]);
    const current=polities.find(p=>p.code===game?.country)??{code:game?.country,name:game?.country};
    const destination=polities.find(p=>p.code===choice&&p.code!==current.code);
    const q=query.toLocaleLowerCase().trim();
    const available=polities.filter(p=>p.code!==current.code&&[p.code,p.name].some(v=>v?.toLocaleLowerCase().includes(q)))
        .sort((a,b)=>a.name.localeCompare(b.name)||a.code.localeCompare(b.code));
    const size=8,last=Math.max(0,Math.ceil(available.length/size)-1),index=Math.min(page,last),start=index*size;
    const card=p=>p?.code?<span className="ef-c-flag" data-no-translate="">
        <ToolFlag name={p.name} image={resolvePolityFlag({polity:{polityKey:p.code,name:p.name},flags}).imageUrl}/>
        <strong>{p.name}{p.name!==p.code&&<small> ({p.code})</small>}</strong>
    </span>:<small>Choose a country</small>;
    return <section className="ef-command ef-simulation">
        <div className="ef-c-pair ef-c-box">
            <div><small>Playing as</small>{card(current)}</div><span aria-hidden="true">→</span>
            <div><small>Switch to</small>{card(destination)}</div>
        </div>
        {!review?<><div className="ef-c-line">
            <input type="search" aria-label="Search countries" placeholder="Search countries" value={query} onChange={e=>{search(e.target.value);go(0);}}/>
            <button type="button" aria-label="Previous countries" disabled={!index} onClick={()=>go(index-1)}>←</button>
            <button type="button" aria-label="Next countries" disabled={index>=last} onClick={()=>go(index+1)}>→</button>
        </div>
        <div className="ef-c-countries">{available.slice(start,start+size).map(p=>
            <button type="button" key={p.code} aria-pressed={p.code===choice} onClick={()=>select(p.code)}>{card(p)}{choice===p.code&&<span>✓</span>}</button>)}</div>
        <small aria-live="polite">{available.length?String(start+1)+"-"+Math.min(start+size,available.length)+" "+uiString("of")+" "+available.length:"No matching countries."}</small>
        </>:<div className="ef-c-box" role="group" aria-label="Confirm country switch">
            <h3>Confirm country switch</h3>
            <div>Finish all drafts first. Existing orders and records stay with their original government.</div>
            {game?.playerControl===undefined&&<strong>First switch: confirm only if the current government owns all unassigned records.</strong>}
        </div>}
        <strong>Switching saves the campaign and returns to the main menu.</strong>
        <div className="ef-c-line">
            {review&&<button type="button" disabled={busy} onClick={()=>confirm(false)}>Cancel</button>}
            <button type="button" className="ef-c-primary" disabled={busy||running||!game||!destination}
                onClick={()=>review?apply(choice):confirm(true)}>{review?"Save and switch":"Switch country"}</button>
        </div>
    </section>;
}
