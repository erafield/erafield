/*! erafield | National military tools for a running campaign. AGPL-3.0-or-later. */
import React, { useEffect, useMemo, useRef, useState } from "react";
import AtlasNumberInput from "../../runtime/AtlasNumberInput.jsx";
import { formatGameDateReadable } from "../../runtime/gameDates.js";
import {
    GROUND_FORMATIONS, NATIONAL_RATINGS, nationalCapabilityDraft, nationalStock,
    previewMilitaryNational, readMilitaryNational,
} from "../../runtime/adminMilitaryNational.js";
import AtlasIcon from "./AtlasIcon.jsx";
import { EFFECT_LABELS, ModifierIcon, effectText } from "./MilitaryModifierLabels.jsx";
import { ToolFlag } from "./TerritoryTools.jsx";
import { groundLabels } from "./warReport.js";
import "./worldMilitaryNational.css";

const format = value => Number.isFinite(value) ? value.toLocaleString() : "—";
const score = value => value == null ? "—" : value.toLocaleString(undefined, { maximumFractionDigits: 1 });
const percent = (n, total) => total && n != null ? (n / total * 100).toFixed(1) + "%" : "—";
const tone = n => n > 0 ? "good" : n < 0 ? "bad" : undefined;
const changed = (value, initial) => value === "" ? initial != null : Number(value) !== initial;

// i18n-ignore: service silhouettes from the country Military panel
const arms = {
    land: "M3 15h41l-4 6H9Zm4 1 4 4h27l3-4ZM1 14l5-5h7l4-5h11l3 3h16v2H31l6 1 7 4ZM19 3V1h6v2Z",
    sea: "M1 14h10v-4h5V7h5V4h2V1h1v3h4v3h-2v3h6v2h4v-2l8-2v1l-6 2v1h9l-6 8H8Zm2 8h40v1H3ZM18 5h2v1h-2Z",
    air: "M24 0q1 0 2 3l1 5 17 7v2l-17-2-1 4 5 3v2l-7-1-7 1v-2l5-3-1-4-17 2v-2l17-7 1-5q1-3 2-3Z",
};
// i18n-ignore: equipment symbols and controls on a 24 x 24 grid
const symbols = {
    armour: "M2 5h20v14H2z M7 12a5 3 0 1 1 10 0 5 3 0 1 1-10 0",
    artillery: "M2 5h20v14H2z M10 12a2 2 0 1 1 4 0 2 2 0 1 1-4 0",
    transport: "M2 5h11v11H2Zm11 4h5l4 4v3h-9M4 17a2 2 0 1 1 4 0 2 2 0 1 1-4 0m12 0a2 2 0 1 1 4 0 2 2 0 1 1-4 0",
    airDefence: "M12 2 3 6v5q1 7 9 11 8-4 9-11V6Z",
    infantry: "M2 5h20v14H2z M2 5l20 14M2 19 22 5",
    people: "M3 20v-1a6 6 0 0 1 12 0v1M5 7a4 4 0 1 1 8 0 4 4 0 1 1-8 0M16 4a3.5 3.5 0 0 1 0 7m1 3q5 0 5 6",
    pencil: "M4 16 17 3l4 4-13 13-5 1ZM15 5l4 4",
    arrow: "M4 12h16m-7-7 7 7-7 7",
};
function SymbolIcon({ name }) {
    return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round"
        strokeWidth="1.55" aria-hidden="true"><path d={symbols[name]} /></svg>;
}

function Field({ label, value, set, unit, disabled, max, min = 0, step = 1, placeholder = "—" }) {
    return <span className="ef-wmn-field" data-unit={unit}>
        <AtlasNumberInput aria-label={label} value={value ?? ""} placeholder={placeholder} min={min} max={max} step={step}
            disabled={disabled} onChange={event => set(event.target.value)} />
    </span>;
}
function Gauge({ value, max = 100, tint }) {
    const width = max > 0 ? Math.max(0, Math.min(100, 100 * value / max)) : 0;
    return <span aria-hidden="true" className="ef-wmn-gauge" data-tone={tint}><i style={{ width: width + "%" }} /></span>;
}
function Footer({ message, error, busy, dirty, review }) {
    return <footer className="ef-wmn-footer">
        <div role="status" data-tone={error ? "bad" : undefined}><AtlasIcon name="info" />{error || message}</div>
        <button type="button" className="ef-wmn-button" disabled={busy || !dirty || !!error} onClick={review}>Review changes</button>
    </footer>;
}

function Ratings({ after, field, reset, navigate, busy }) {
    const { profile, effects, modifiers = [], baselinePower, readiness } = after.overview;
    const open = key => {
        const sources = modifiers.filter(m => m.effects[key]);
        navigate("modifiers", sources.length === 1 ? sources[0].id : undefined);
    };
    return <>
        <section className="ef-wmn-card ef-wmn-services">
            {Object.keys(arms).map(key => {
                const value = profile.figures[key];
                const effect = effects?.[key];
                return <div key={key}>
                    <svg aria-hidden="true" viewBox="0 0 48 24" fill="currentColor" fillRule="evenodd"><path d={arms[key]} /></svg>
                    <div><strong>{NATIONAL_RATINGS[key]}</strong>
                        {effect ? <button className="ef-wmn-text" type="button" data-tone={tone(effect)} disabled={busy}
                            onClick={() => open(key)}>{effectText(key, effect)} · {value}</button> : null}
                        <Gauge value={value} tint={tone(effect)} /></div>
                    {field(key)}
                </div>;
            })}
        </section>
        <div className="ef-wmn-ratings">
            <section className="ef-wmn-card ef-wmn-effectiveness">
                <h3>Military effectiveness</h3>
                <p>Ratings use a scale of 0 to 100.</p>
                <div className="ef-wmn-rating-row ef-wmn-head"><span>Rating</span><span>Base</span><span>Effects</span><span>Current</span></div>
                {["quality", "technology", "spending", "readiness"].map(key => {
                    const value = key === "readiness" ? readiness : profile.figures[key];
                    const effect = effects?.[key];
                    return <div key={key} className="ef-wmn-rating-row">
                        <strong>{NATIONAL_RATINGS[key]}</strong>{field(key)}
                        {effect ? <button className="ef-wmn-text" type="button" data-tone={tone(effect)}
                            disabled={busy} onClick={() => open(key)}>{effectText(key, effect)}</button> : <span>–</span>}
                        <strong data-tone={tone(effect)}><Gauge value={value} tint={tone(effect)} />{format(value)}</strong>
                    </div>;
                })}
                <button type="button" className="ef-wmn-text ef-wmn-reset" onClick={reset} disabled={busy}>
                    <AtlasIcon name="undo" />Restore scenario defaults
                </button>
            </section>
            <section className="ef-wmn-card ef-wmn-score">
                <h3>Military potential<AtlasIcon name="rankings" /></h3>
                <div><b data-no-translate>{score(profile.power)}</b> pts</div>
                <div className="ef-wmn-split"><span>Without modifiers</span><strong>{score(modifiers.length ? baselinePower : profile.power)} pts</strong></div>
                {modifiers.length > 0 && <div className="ef-wmn-modifiers">
                    {modifiers.map(source => <button key={source.id} type="button" className="ef-wmn-text"
                        disabled={busy} onClick={() => navigate("modifiers", source.id)}>
                        <span><ModifierIcon icon={source.icon} /></span>
                        <span><strong data-no-translate>{source.name}</strong>
                            {Object.entries(source.effects).map(([key, n]) => <span key={key} data-tone={tone(key === "supplyUse" ? -n : n)}>
                                {effectText(key, n)} {EFFECT_LABELS[key]}
                            </span>)}
                        </span>
                    </button>)}
                </div>}
                {profile.power == null && <p>Set spending and population to calculate this score.</p>}
                <p>The game calculates this score from your ratings, recruiting pool and wartime conditions. Land attack and unit speed change how troops fight and move without raising the score.</p>
                <button type="button" className="ef-wmn-button" disabled={busy} onClick={() => navigate("modifiers")}>
                    <AtlasIcon name="military" />View modifiers
                </button>
            </section>
        </div>
    </>;
}

function Supply({ after, field, busy, navigate, countryName, requested }) {
    const { supply, overview, population, floor, pool } = after;
    const { personnel } = overview.forces;
    const available = supply.reserveMen;
    const canRecruit = overview.profile.figures.land > 0;
    const committed = pool != null && available != null ? pool - available : null;
    const showResult = requested !== undefined && requested !== "" && Number(requested) !== available;
    return <>
        <section className="ef-wmn-card ef-wmn-manpower">
            <h3>Manpower<SymbolIcon name="people" /></h3>
            {canRecruit && (population > 0 ? <p><span data-no-translate>{countryName}</span> has {format(population)} people. A {Math.max(floor, overview.profile.figures.manpowerShare)}% manpower share gives you a recruiting pool of {format(pool)}.</p>
                : <p>Set a population to calculate available manpower.</p>)}
            <div className="ef-wmn-three">
                <div>Manpower share{field("manpowerShare")}</div>
                <div>Mobilised troops<button type="button" className="ef-wmn-text" disabled={busy}
                    onClick={() => navigate("forces")} title="View formations">{format(personnel)}<SymbolIcon name="arrow" /></button></div>
                <div>Available manpower{field("reserveMen")}</div>
            </div>
            {canRecruit && committed != null && <div className="ef-wmn-pool">
                <Gauge value={committed} max={pool} />
                <div>
                    <span>{committed === personnel ? "Mobilised" : "Committed"}&ensp;{percent(committed, pool)}</span>
                    <span>Available&ensp;{percent(available, pool)}</span>
                    <strong>{format(pool)} total</strong>
                </div>
            </div>}
            {showResult && <p role="status">Closest available manpower is <strong>{format(available)}</strong> at {supply.manpowerShare}%.</p>}
            {!overview.profile.figures.land && <p>Land forces are unavailable with a land rating of zero.</p>}
            {canRecruit && committed !== null && personnel !== null && committed > personnel && <p>Commitments include standby troops and prior recruitment.</p>}
        </section>
        <section className="ef-wmn-card ef-wmn-resources">
            <h3>War resources &amp; weariness</h3>
            <div>
                <div>
                    <div className="ef-wmn-split"><strong>War resources</strong>{field("warResources")}</div>
                    <Gauge value={supply.warResources} tint="good" />
                    {overview.profile.supplied ? <p>Units draw on this pool during operations.<br />A shortage can reduce fighting strength.</p>
                        : <p>This scenario has supply disabled.</p>}
                </div>
                <div>
                    <div className="ef-wmn-split"><strong>War weariness</strong>{field("warWeariness")}</div>
                    <Gauge value={supply.warWeariness} tint="bad" />
                    <p>Prolonged fighting and casualties raise weariness.<br />High weariness reduces military potential.</p>
                </div>
            </div>
        </section>
    </>;
}

function Capabilities(props) {
    const { world, game, owner, view, busy, review, setDirty } = props;
    const [change, setChange] = useState({ values: {} });
    const before = useMemo(() => {
        try { return readMilitaryNational(world, game, owner); }
        catch (error) { return { error: error.message }; }
    }, [world, game, owner]);
    const draft = useMemo(() => {
        if (before.error) return before;
        try { return nationalCapabilityDraft(world, game, owner, view, change, before); }
        catch (error) { return { after: before, error: error.message }; }
    }, [world, game, owner, view, change, before]);
    const { after, error } = draft;
    const dirty = !before.error && Boolean(error || draft.rows.length);
    useEffect(() => { setDirty(dirty); }, [setDirty, dirty]);
    if (before.error) return <p role="alert">{before.error}</p>;
    const set = (key, value) => {
        const values = { ...change.values };
        if (key === "reserveMen") delete values.manpowerShare;
        if (key === "manpowerShare") delete values.reserveMen;
        const unassessed = key === "spending" && before.raw.spending === "";
        if (!change.reset && !changed(value, unassessed ? null : before[view][key])) delete values[key];
        else values[key] = value;
        setChange({ ...change, values });
    };
    const field = key => {
        const share = key === "manpowerShare", reserve = key === "reserveMen";
        const unassessed = key === "spending" && after.raw.spending === "";
        const value = change.values[key] ?? (unassessed ? null : after[view][key]);
        const unavailable = reserve && (!after.overview.profile.counted || !after.overview.profile.figures.land || value == null);
        const percentage = view === "supply" && !reserve;
        return <Field label={NATIONAL_RATINGS[key] || ({ manpowerShare: "Manpower share", reserveMen: "Available manpower",
            warResources: "War resources", warWeariness: "War weariness" })[key]} set={v => set(key, v)}
            value={share && typeof value === "number" ? value.toFixed(1) : value} placeholder={unassessed ? "50" : "—"} unit={percentage ? "%" : undefined}
            step={percentage ? 0.1 : 1} min={share ? 0.1 : 0} max={reserve ? undefined : 100} disabled={busy || unavailable} />;
    };
    const note = view === "ratings" ? "Each rating can use its scenario default."
        : "Available manpower adjusts the share in steps of 0.1%. Recruitment uses at least " + after.floor + "%.";
    return <>
        {view === "ratings" ? <Ratings {...props} after={after} field={field} reset={() => setChange({ reset: true, values: {} })} />
            : <Supply {...props} after={after} field={field} requested={change.values.reserveMen} />}
        <Footer message={after.overview.profile.counted ? note : "This scenario ignores national military ratings in combat."}
            busy={busy} dirty={dirty} review={() => review(change)} error={error} />
    </>;
}

const stockLabels = { serviceable: "Issued", damaged: "Damaged", stock: "Spare" };
function StockDialog({ kind, row, close, keep, busy, countryName, flagImage }) {
    const ref = useRef(null);
    const [values, setValues] = useState(() => Object.fromEntries(Object.keys(stockLabels).map(k => [k, row[k] ?? 0])));
    useEffect(() => {
        const dialog = ref.current;
        dialog.showModal();
        return () => dialog.close();
    }, []);
    const valid = Object.values(values).every(v => v !== "" && Number.isSafeInteger(Number(v)) && Number(v) >= 0);
    const issued = Number(values.serviceable), missing = row.required - issued;
    return <dialog className="ef-wmn-dialog" ref={ref} aria-labelledby="ef-wmn-dialog-title" onCancel={close}
        onKeyDown={e => e.stopPropagation()}>
        <header><h3 id="ef-wmn-dialog-title">Edit ground equipment</h3>
            <button type="button" className="ef-wmn-button" aria-label="Close" onClick={close}><AtlasIcon name="close" /></button>
        </header>
        <div className="ef-wmn-split">
            <h3><SymbolIcon name={kind} />{groundLabels[kind]}</h3>
            <strong data-no-translate><ToolFlag name={countryName} image={flagImage} />{countryName}</strong>
        </div>
        <div className="ef-wmn-three">
            {Object.entries(stockLabels).map(([field, label]) => <div key={field}>{label}
                <Field label={label} value={values[field]} disabled={busy} set={v => setValues({ ...values, [field]: v })} />
            </div>)}
        </div>
        <section className="ef-wmn-card">
            <div className="ef-wmn-split"><strong>Required by formations</strong>
                <strong data-tone={missing > 0 ? undefined : "good"}>{format(issued)} / {format(row.required)}</strong>
            </div>
            <Gauge value={issued} max={row.required} tint={missing > 0 ? undefined : "good"} />
            {!valid ? <p data-tone="bad">Enter whole numbers of zero or more.</p>
                : row.required == null ? <p>Requirements will appear after the first equipment update.</p>
                : missing > 0 ? <p>Issue {format(missing)} more to bring formations up to full strength.</p>
                : missing < 0 ? <p>Excess equipment returns to stock at the next update.</p>
                : <p>All current requirements are met.</p>}
            <p>Changing these figures leaves past losses on record.</p>
        </section>
        <footer>
            <button className="ef-wmn-text" type="button" onClick={close}>Cancel</button>
            <button className="ef-wmn-button" type="button" disabled={busy || !valid} onClick={() => keep(values)}>Keep changes</button>
        </footer>
    </dialog>;
}

function Equipment(props) {
    const { world, game, owner, busy, review, setDirty } = props;
    const [type, setType] = useState("infantry");
    const [editing, setEditing] = useState("");
    const [change, setChange] = useState({ stock: {}, templates: {} });
    const data = useMemo(() => nationalStock(world, game, owner), [world, game, owner]);
    const { rule, items, date } = data;
    const blocked = busy || !!data.error;
    const dirty = Boolean(Object.keys(change.stock).length || Object.keys(change.templates).length);
    useEffect(() => { setDirty(dirty || !!editing); }, [setDirty, dirty, editing]);
    const error = useMemo(() => {
        if (data.error || !dirty) return data.error;
        try { previewMilitaryNational(world, game, owner, "equipment", change); return ""; }
        catch (e) { return e.message; }
    }, [world, game, owner, data.error, dirty, change]);
    if (data.error) return <p role="alert">{data.error}</p>;
    const update = (group, id, fields) => {
        const next = { ...change[group] };
        const values = { ...next[id] };
        for (const [k, value] of Object.entries(fields)) {
            const initial = group === "stock" ? items[id].row?.[k] ?? (k === "stock" ? null : 0) : rule.templates[id]?.[k] ?? 0;
            if (changed(value, initial)) values[k] = value;
            else delete values[k];
        }
        if (Object.keys(values).length) next[id] = values;
        else delete next[id];
        setChange({ ...change, [group]: next });
    };
    const merged = kind => ({
        ...items[kind].row, ...change.stock[kind], required: items[kind].live ? items[kind].row.required : null,
    });
    const short = Object.keys(items).find(kind => {
        const { required, serviceable } = merged(kind);
        return required > serviceable;
    });
    const hint = short ? groundLabels[short] + " is short by " + format(merged(short).required - merged(short).serviceable)
        + (Number(merged(short).stock) === 0 ? ". There are no spares." : ".")
        : Object.values(items).some(item => item.live) ? "Requirements update as formations change."
        : "Set a formation requirement and spare stock to begin tracking each equipment type.";
    return <>
        <section className="ef-wmn-card ef-wmn-stock">
            <h3>Ground equipment<time>{formatGameDateReadable(date)}</time></h3>
            <div className="ef-wmn-stock-row ef-wmn-head">
                <span>Equipment</span><span>Issued / needed</span><span>Damaged</span><span>Spare stock</span>
            </div>
            {Object.entries(groundLabels).map(([kind, name]) => {
                const { serviceable, damaged, stock, required } = merged(kind);
                const tint = required != null && serviceable >= required ? "good" : undefined;
                const label = "Edit " + name;
                return <div key={kind} className="ef-wmn-stock-row">
                    <strong><SymbolIcon name={kind} />{name}</strong>
                    <strong data-tone={tint}>
                        {serviceable == null ? "—" : format(Number(serviceable))} / {format(required)}
                        <Gauge value={serviceable || 0} max={required} tint={tint} />
                    </strong>
                    <span>{damaged == null ? "—" : format(Number(damaged))}</span>
                    <Field label={name + " spare stock"} disabled={blocked} value={stock}
                        set={value => update("stock", kind, { stock: value })} />
                    <button className="ef-wmn-button" type="button" aria-label={label} title={label}
                        disabled={blocked} onClick={() => setEditing(kind)}><SymbolIcon name="pencil" /></button>
                </div>;
            })}
        </section>
        <section className="ef-wmn-card ef-wmn-requirements">
            <div className="ef-wmn-split"><div>
                <h3>Equipment per formation</h3>
                <p>Set the equipment each formation draws from national stock.</p>
            </div>
                <div className="ef-wmn-select">
                    <SymbolIcon name={type} />
                    <select aria-label="Formation type" value={type} disabled={blocked} onChange={e => setType(e.target.value)}>
                        {Object.entries(GROUND_FORMATIONS).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
                    </select>
                </div>
            </div>
            <div>
                {Object.entries(groundLabels).map(([kind, name]) => <div key={kind}>{name}
                    <Field label={name + " per formation"} max={10000} disabled={blocked}
                        value={change.templates[type]?.[kind] ?? rule.templates[type]?.[kind] ?? 0}
                        set={value => update("templates", type, { [kind]: value })} />
                </div>)}
            </div>
        </section>
        <Footer message={hint} error={error} busy={busy} dirty={dirty} review={() => review(change)} />
        {editing && <StockDialog {...props} kind={editing} row={merged(editing)} close={() => setEditing("")}
            keep={values => { update("stock", editing, values); setEditing(""); }} />}
    </>;
}

export default function WorldMilitaryNational(props) {
    return <div className="ef-wmn" key={props.owner + "/" + props.view}>
        {props.view === "equipment" ? <Equipment {...props} /> : <Capabilities {...props} />}
    </div>;
}
