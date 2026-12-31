/*! erafield | Country military overview. AGPL-3.0-or-later (see LICENSE). */
import React, { useMemo } from "react";
import { militaryOverview } from "../../runtime/militaryOverview.js";
import { attritionOf } from "../../runtime/attrition.js";
import { warSettingsOf } from "../../runtime/warSettings.js";
import { buildRanking, formatMilitaryPotential, RANKING_METRICS } from "./countryRanking.js";
import { formatGameDateReadable } from "../../runtime/gameDates.js";
import { groundLabels } from "./warReport.js";
import { ModifierIcon, effectText, EFFECT_LABELS } from "./MilitaryModifierLabels.jsx";
import { openMilitaryReforms } from "../../runtime/militaryReform.js";
import { PRIVATE_BUILD } from "../../runtime/privateBuild.js";
import "./countryMilitary.css";

const potential = RANKING_METRICS.find(metric => metric.key === "military");
const number = value => Number.isFinite(value) ? value.toLocaleString() : "—";

// i18n-ignore: service silhouettes on a 48 by 24 grid
const arms = {
    land: "M3 15h41l-4 6H9Zm4 1 4 4h27l3-4ZM1 14l5-5h7l4-5h11l3 3h16v2H31l6 1 7 4ZM19 3V1h6v2Z",
    sea: "M1 14h10v-4h5V7h5V4h2V1h1v3h4v3h-2v3h6v2h4v-2l8-2v1l-6 2v1h9l-6 8H8Zm2 8h40v1H3ZM18 5h2v1h-2Z",
    air: "M24 0q1 0 2 3l1 5 17 7v2l-17-2-1 4 5 3v2l-7-1-7 1v-2l5-3-1-4-17 2v-2l17-7 1-5q1-3 2-3Z",
};

function Readiness({ value }) {
    return (
        <div className="ef-mil-readiness">
            <div className="ef-mil-dial" data-no-translate>
                <svg viewBox="0 0 80 80" aria-hidden="true">
                    <circle cx="40" cy="40" r="37" pathLength="100" strokeDasharray=".5 2" strokeWidth="3" />
                    <circle cx="40" cy="40" r="31" strokeWidth="4" opacity=".18" />
                    {Number.isFinite(value) && (
                        <circle cx="40" cy="40" r="31" pathLength="100" strokeDasharray={value + " 100"}
                            strokeWidth="4" transform="rotate(-90 40 40)" />
                    )}
                </svg>
                <strong>{number(value)}</strong>
                {Number.isFinite(value) && <small>/ 100</small>}
            </div>
            <span>{Number.isFinite(value) ? "Readiness" : "Readiness unknown"}</span>
        </div>
    );
}

function Rating({ label, value, recorded = true, warn = false }) {
    return (
        <div className="ef-mil-rating" data-default={!recorded || undefined} data-warning={warn || undefined}>
            <span>{label}{!recorded && <sup>*</sup>}</span>
            <div aria-hidden="true"><i style={{ width: Math.min(100, Math.max(0, value)) + "%" }} /></div>
            <b data-no-translate>{number(Math.round(value))}</b>
        </div>
    );
}

function Figure({ label, value }) {
    return <div><dt>{label}</dt><dd>{Number.isFinite(value)
        ? <span data-no-translate>{number(value)}</span>
        : <span className="ef-mil-unknown">Unknown</span>}</dd></div>;
}

const dateLabel = day => formatGameDateReadable(day, "D MMM YYYY");

function GroundInventory({ equipment }) {
    if (!equipment) return <p>Ground equipment figures are unavailable for this date.</p>;
    if (equipment.stage === "untracked") return <p>This scenario does not track ground equipment for this country.</p>;
    const opening = equipment.stage === "opening";
    return <div className="ef-mil-stock" data-ef-military-stock={equipment.stage}>
        <div className="ef-mil-ledger-title"><strong>{opening ? "Opening stock" : "Ground equipment"}</strong>
            <time data-no-translate dateTime={equipment.date}>{dateLabel(equipment.date)}</time>
        </div>
        {opening ? <>
            <dl className="ef-mil-records">{equipment.rows.map(row => (
                <Figure key={row.kind} label={groundLabels[row.kind]} value={row.initial} />
            ))}</dl>
            <p>National totals before equipment is issued to formations.</p>
        </> : <>
            <div className="ef-mil-columns"><span>Equipment</span><span>Issued / needed</span><span>Spare</span></div>
            {equipment.rows.map(row => (
                <details key={row.kind}>
                    <summary className="ef-mil-columns">
                        <span>{groundLabels[row.kind]}</span>
                        <b data-no-translate data-short={row.serviceable < row.required || undefined}>
                            {number(row.serviceable)} / {number(row.required)}
                        </b>
                        <b data-no-translate>{number(row.stock)}</b>
                    </summary>
                    <dl className="ef-mil-records">
                        <Figure label="Shortfall" value={Math.max(0, row.required - row.serviceable)} />
                        <Figure label="In repair" value={row.damaged} />
                        <Figure label="Written off, including captures" value={row.destroyed} />
                    </dl>
                </details>
            ))}
        </>}
        <details className="ef-mil-breakdown">
            <summary>How equipment works</summary>
            <p>Formations draw from one national stockpile. Spares replace losses across all fronts. Repaired equipment returns to stock.</p>
            <p>Each formation needs a specific mix of armour, artillery and transport. Shortages reduce attack and defence for the formations that need those items.</p>
            <p>Air defence protects troops from air attacks. Its coverage is tracked separately.</p>
        </details>
    </div>;
}

function Reform({ row, project }) {
    if (!row.remedy) return null;
    if (!project) return <>
        <strong>{PRIVATE_BUILD ? "Directorate → New project" : "Projects → New project"}</strong>
        <p data-no-translate>{row.remedy}</p>
    </>;
    return <>
        <strong>{project.status === "paused" ? "Reform paused"
            : project.status === "stalled" ? "Reform stalled" : "Reform in progress"}</strong>
        <p data-no-translate>{project.name}{Number.isFinite(project.progress) && <> · {Math.floor(project.progress)}%</>}</p>
    </>;
}

function ActiveModifiers({ overview, world }) {
    const { modifiers, baseline, effects, readiness, profile } = overview;
    if (!modifiers?.length) return null;
    const reforms = openMilitaryReforms(world, overview.country);
    const keys = Object.keys(EFFECT_LABELS).filter(k => modifiers.some(row => row.effects[k]));
    const ratings = { ...profile.figures, readiness };
    return <div className="ef-mil-conditions">
        <h3>Active modifiers</h3>
        {modifiers.map(row => (
            <details key={row.instance}>
                <summary>
                    <ModifierIcon icon={row.icon} />
                    <span>
                        <strong data-no-translate>{row.name}</strong>
                        <span className="ef-mil-mod-terms">
                            {Object.entries(row.effects).map(([key, value]) => <span key={key}>
                                {EFFECT_LABELS[key]} <b data-no-translate data-harm={(key === "supplyUse" ? value > 0 : value < 0)}>
                                    {effectText(key, value)}
                                </b>
                            </span>)}
                        </span>
                        <small>{row.until ? <>Expires <time data-no-translate dateTime={row.until}>{dateLabel(row.until)}</time></>
                            : row.remedy ? "Until reformed" : "No expiry"}</small>
                    </span>
                </summary>
                <div className="ef-mil-mod-body">
                    {row.description && <p data-no-translate>{row.description}</p>}
                    <p>In effect since <time data-no-translate dateTime={row.since}>{dateLabel(row.since)}</time></p>
                    <Reform row={row} project={reforms.get(row.instance)} />
                </div>
            </details>
        ))}
        <details className="ef-mil-breakdown">
            <summary>Combined effects</summary>
            <dl className="ef-mil-records">
                {keys.map(key => <div key={key}>
                    <dt>{EFFECT_LABELS[key]}</dt>
                    <dd>{Object.hasOwn(baseline, key)
                        ? Number.isFinite(baseline[key])
                            ? <span data-no-translate>{number(baseline[key])} → {number(ratings[key])}</span>
                            : "Unassessed"
                        : <span data-no-translate>{effectText(key, effects[key] ?? 0)}</span>}</dd>
                </div>)}
            </dl>
            <p>Ratings show the base value and the current value after limits. Percentages apply directly to the listed effect.</p>
        </details>
    </div>;
}

function Forces({ forces, profile, attrition }) {
    const { formations, readyFormations, trainingFormations, standingReady, standingRemaining,
        personnel, reserveMen, aircraft, fleets, equipment } = forces;
    return (
        <>
            <h3>Land forces</h3>
            <dl className="ef-mil-pair">
                <Figure label="Mobilised troops" value={personnel} />
                <Figure label="Available manpower" value={reserveMen} />
            </dl>
            <dl className="ef-mil-records">
                <Figure label="Mobilised formations" value={formations} />
                {trainingFormations > 0 && <>
                    <Figure label="Trained" value={readyFormations} />
                    <Figure label="In training" value={trainingFormations} />
                </>}
                {standingRemaining > 0 && <>
                    <Figure label="Standing formations" value={standingRemaining} />
                    <Figure label="Ready for call-up" value={standingReady} />
                </>}
            </dl>
            {attrition && (
                <dl className="ef-mil-records" data-oh-attrition="">
                    <Figure label="Attrition last turn" value={attrition.lastMen} />
                    <Figure label="Attrition this war" value={attrition.warMen} />
                </dl>
            )}
            <h3>Equipment &amp; fleets</h3>
            <dl className="ef-mil-records">
                <Figure label="Aircraft" value={aircraft} />
                <Figure label="Fleets" value={fleets} />
            </dl>
            <GroundInventory equipment={equipment} />
            {profile.supplied && <>
                <h3>Supply</h3>
                <Rating label="War resources" value={profile.figures.resources} />
                {profile.refill != null && <dl className="ef-mil-records" data-oh-war-resources-refill="">
                    <Figure label="Monthly replenishment" value={profile.refill} />
                </dl>}
            </>}
        </>
    );
}

function Capabilities({ profile }) {
    const { figures, own } = profile;
    const defaults = ["land", "air", "sea", "quality", "technology", "spending", "manpowerShare"].some(key => !own[key]);
    return (
        <>
            <h3>Service ratings <small>/ 100</small></h3>
            <dl className="ef-mil-services">
                {Object.entries({ land: "Land", air: "Air", sea: "Naval" }).map(([key, label]) => (
                    <div key={key} data-default={!own[key] || undefined}>
                        <dt>
                            <svg viewBox="0 0 48 24" aria-hidden="true"><path fill="currentColor" fillRule="evenodd" d={arms[key]} /></svg>
                            <span>{label}{!own[key] && <sup>*</sup>}</span>
                        </dt>
                        <dd data-no-translate>{number(figures[key])}</dd>
                    </div>
                ))}
            </dl>
            <Rating label="Troop quality" value={figures.quality} recorded={own.quality} />
            <Rating label="Technology" value={figures.technology} recorded={own.technology} />
            <Rating label="Spending" value={figures.spending} recorded={own.spending} />
            <Rating label="War weariness" value={figures.weariness} warn={figures.weariness > 0} />
            <dl className="ef-mil-records">
                <div><dt>Manpower share{!own.manpowerShare && <sup>*</sup>}</dt><dd data-no-translate>{number(figures.manpowerShare)}%</dd></div>
            </dl>
            {defaults && <p>* Scenario default</p>}
            {!profile.counted && <p>This scenario uses common military ratings in battle.</p>}
        </>
    );
}

export default function CountryMilitary({ world, countries, country, viewer, date, startDate, round }) {
    const overview = useMemo(
        () => militaryOverview(world, country, { date, viewer, startDate, round }), [world, country, date, viewer, startDate, round],
    );
    const { profile, readiness, forces, country: key } = overview;
    const ranking = useMemo(() => buildRanking({ world, countries, metric: potential, date, startDate }), [world, countries, date, startDate]);
    const entry = ranking.rows.find(row => row.key === key);
    const attrition = forces && warSettingsOf(world).mechanics.attrition ? attritionOf(world.attrition, key) : null;
    return (
        <section className="ef-military" aria-label="Military">
            <div className="ef-mil-summary">
                <Readiness value={readiness} />
                <div>
                    <h2>Military potential</h2>
                    {entry ? <>
                        <div className="ef-mil-rank">
                            <strong data-no-translate>#{entry.rank}</strong>
                            <span>of</span>
                            <span data-no-translate>{number(ranking.rows.length)}</span>
                        </div>
                        <span data-no-translate>{formatMilitaryPotential(entry.value)}</span>
                    </> : <strong>Unranked</strong>}
                </div>
            </div>
            <ActiveModifiers overview={overview} world={world} />
            {forces ? <Forces forces={forces} profile={profile} attrition={attrition} />
                : <p>Troop numbers and stockpiles are confidential.</p>}
            <Capabilities profile={profile} />
            <p>{entry
                ? "Potential reflects population, manpower share, spending, capabilities and war weariness. Current stockpiles are excluded."
                : "A country needs a known population and spending rating to enter the ranking."}</p>
        </section>
    );
}
