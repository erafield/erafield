/*! erafield | World Tools - Military. AGPL-3.0-or-later. */
import React, { useCallback, useEffect, useRef, useState } from "react";
import AtlasIcon from "./AtlasIcon.jsx";
import { ToolFlag } from "./TerritoryTools.jsx";
import { uiString } from "../../runtime/translator.js";
import { formatGameDateReadable } from "../../runtime/gameDates.js";
import { getNationFlags } from "../../runtime/assets.js";
import { resolvePolityFlag } from "../../runtime/polityFlags.js";
import WorldMilitaryNational from "./WorldMilitaryNational.jsx";
import WorldMilitaryModifiers, { ModifierPennant } from "./WorldMilitaryModifiers.jsx";
import "./worldMilitaryTools.css";

export const militaryTabs = [
    { id: "ratings", title: "National ratings", subtitle: "Edit base ratings directly. The current column includes active modifiers." },
    { id: "modifiers", title: "Modifiers", subtitle: "Give a country a temporary or permanent bonus or penalty." },
    { id: "supply", title: "Manpower & supply", subtitle: "Adjust recruitment, available reserves, war resources and weariness." },
    { id: "equipment", title: "Equipment", subtitle: "Change spare stocks and set equipment requirements for each type of formation." },
    { id: "forces", title: "Force Manager", subtitle: "Inspect and edit formations, change their orders or place new units on the map." },
];

function MilitaryReview({ summary, countryName, flagImage, game, busy, onCancel, onApply }) {
    const ref = useRef(null);
    useEffect(() => {
        const dialog = ref.current;
        dialog.showModal();
        return () => dialog.close();
    }, []);
    return <dialog ref={ref} className="ef-wm-review" aria-labelledby="wm-review-caption"
        onCancel={e => { e.preventDefault(); if (!busy) onCancel(); }}
        onKeyDown={e => e.stopPropagation()}>
        <header>
            <h2 id="wm-review-caption">{summary.removing ? "Remove modifier?" : "Review changes"}</h2>
            <button type="button" disabled={busy} onClick={onCancel} aria-label="Close review"><AtlasIcon name="close"/></button>
        </header>
        <section>
            <div className="ef-wm-review-owner">
                <b data-no-translate=""><ToolFlag name={countryName} image={flagImage}/>{countryName}</b>
                <time>{formatGameDateReadable(game.gameDate)}</time>
            </div>
            <div className="ef-wm-summary">
                {summary.icon && <ModifierPennant icon={summary.icon}/>}
                <div><h3>{summary.title}</h3>{summary.description}</div>
            </div>
            {summary.rows.map(({ label, before, after }, i) => <div className="ef-wm-delta" key={i}>
                <strong>{label}</strong><span>{before}</span><span aria-hidden="true">→</span>
                <b data-changed={before !== after}>{after}</b>
            </div>)}
            <p>Only this campaign will change. The original scenario stays intact.</p>
        </section>
        <footer>
            <button type="button" disabled={busy} onClick={onCancel}>Back to draft</button>
            <button type="button" className="ef-wm-confirm" data-remove={!!summary.removing} disabled={busy} onClick={onApply}>
                {summary.removing ? "Remove modifier" : <>{uiString("Apply to")} <span data-no-translate="">{countryName}</span></>}
            </button>
        </footer>
    </dialog>;
}

// The existing map controller owns placement, orders and formation review.
// A stable portal host keeps those workflows alive through ordinary renders.
function FormationHost({ owner, onForceHost, setDirty }) {
    const ref = useRef(null);
    useEffect(() => {
        const host = ref.current;
        const change = e => setDirty(!!e.detail);
        host.addEventListener("ef-military-dirty", change);
        onForceHost(host);
        return () => {
            host.removeEventListener("ef-military-dirty", change);
            onForceHost(null);
        };
    }, [onForceHost, setDirty]);
    return <div ref={ref} className="oh-cheats-forces-host" data-military-owner={owner}/>;
}

export default function WorldMilitaryTools({ service, view, chosen, chooseOwner, dirty, leave, navigate,
    initialModifierId, onBack, onForceHost, busy, setBusy, refresh }) {
    const [session, setSession] = useState(null);
    const [revision, reload] = useState(0);
    const [summary, showReview] = useState(null);
    const [error, fail] = useState("");
    const [notice, notify] = useState("");
    const [flags, setFlags] = useState({});
    const applying = useRef(false);
    const setDirty = useCallback(value => { dirty.current = !!value; if (value) notify(""); }, [dirty]);
    useEffect(() => {
        let active = true;
        service.load().then(data => { if (active) setSession(data); })
            .catch(e => { if (active) fail(e.message); });
        getNationFlags().then(data => { if (active) setFlags(data || {}); }).catch(() => {});
        return () => { active = false; dirty.current = false; };
    }, [service, revision, dirty]);
    const reset = () => {
        setDirty(false);
        showReview(null);
        fail("");
        setSession(null);
        reload(n => n + 1);
    };
    const tab = militaryTabs.find(t => t.id === view);
    const { polities = [], game, world } = session || {};
    const all = chosen === "" && view === "forces";
    const owner = all ? "" : chosen || game?.country || "";
    const polity = polities.find(p => p.code === owner);
    const countryName = all ? uiString("All countries") : polity?.name || owner;
    const flagImage = polity && resolvePolityFlag({ polity: { polityKey: owner, name: countryName }, flags }).imageUrl;
    const review = draft => {
        fail("");
        try { showReview(service.review(session, owner, view, draft)); }
        catch (e) { fail(e.message); }
    };
    const apply = async () => {
        if (applying.current || busy) return;
        applying.current = true;
        setBusy(true);
        try {
            await service.apply(summary);
            reset();
            notify(uiString("Military changes saved for") + " " + countryName + ".");
            window.dispatchEvent(new CustomEvent("oh:country-stats-updated", { detail: { country: owner } }));
            await refresh();
        } catch (e) {
            showReview(null);
            fail(e.message);
        } finally {
            applying.current = false;
            setBusy(false);
        }
    };
    const switchOwner = e => {
        if (!leave()) return;
        setDirty(false);
        fail("");
        notify("");
        chooseOwner(e.target.value);
    };
    const childProps = { view, world, game, owner, countryName, flagImage, busy, review, setDirty, navigate };
    return <div className="oh-cheats-tool ef-wm-tools">
        <header className="ef-wm-header">
            <div className="ef-wm-heading">
                <button type="button" aria-label="Back to Military" disabled={busy} onClick={onBack}>
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><path d="M20 12H4m7-7-7 7 7 7"/></svg>
                </button>
                <h2>{view === "modifiers" ? "Military modifiers" : uiString(tab.title)}</h2>
            </div>
            <label className="ef-wm-target">
                <span>Editing</span>
                <span className="ef-wm-picker">
                    {all ? <AtlasIcon name="globe"/> : polity && <ToolFlag name={countryName} image={flagImage}/>}
                    <b data-no-translate="">{countryName || "..."}</b><AtlasIcon name="down"/>
                    <select aria-label="Country to edit" value={owner} disabled={busy || !session} onChange={switchOwner}>
                        {view === "forces" && <option value="">All countries</option>}
                        {!all && !polity && <option disabled value={owner}>Choose a country</option>}
                        {polities.map(p => <option data-no-translate="" key={p.code} value={p.code}>{p.name}</option>)}
                    </select>
                </span>
            </label>
            <p>{uiString(tab.subtitle)}</p>
        </header>
        {error && <div role="alert" className="ef-wm-alert">{error}
            <button type="button" disabled={busy} onClick={() => { if (leave()) reset(); }}>Reload Military</button>
        </div>}
        {notice && <div className="ef-wm-alert" role="status">{notice}
            <button type="button" onClick={() => notify("")} aria-label="Dismiss"><AtlasIcon name="close"/></button>
        </div>}
        {!session && !error && <p role="status">Loading military data…</p>}
        {session && !polity && !all && <p>Choose a country to edit.</p>}
        {session && (polity || all) && <div key={owner} className="ef-wm-pane">
            {view === "forces" ? <FormationHost {...{ owner, onForceHost, setDirty }}/> :
                view === "modifiers" ? <WorldMilitaryModifiers {...childProps} initialModifierId={initialModifierId}/> :
                    <WorldMilitaryNational {...childProps}/>}
        </div>}
        {summary && <MilitaryReview {...{ summary, countryName, flagImage, game, busy }}
            onCancel={() => showReview(null)} onApply={apply}/>}
    </div>;
}
