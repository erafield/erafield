/*! erafield - Political World in the country dossier. AGPL-3.0-or-later. */
import React, { useId, useMemo, useState } from "react";
import { formatGameDateReadable } from "../../runtime/gameDates.js";
import { uiString } from "../../runtime/translator.js";
import AtlasIcon from "./AtlasIcon.jsx";
import { buildPoliticalDashboard } from "./politicalWorldDashboard.js";
import "./politicalWorldDashboard.css";

const sections = {
  government: ["institutions", "Government"], parliament: ["stats", "Parliament"],
  actors: ["diplomatic", "Parties"], society: ["globe", "Society"],
  elections: ["calendar", "Elections"], history: ["book", "History"],
};
const kinds = {
  decision: "Government measure", election: "Election", government: "Government formation",
  coalition: "Coalition", constitution: "Constitutional reform", leadership: "Change of leadership",
  succession: "Succession", "party-policy": "Party platform", party: "Party organisation",
  support: "Public support", reaction: "Public response", campaign: "Campaign",
  confidence: "Confidence vote", formation: "Government formation", legacy: "Political change",
};
const contests = {
  legislative: "Legislative election", "head-of-state": "Head of state election",
  "head-of-government": "Head of government election", unspecified: "Election",
};
const stages = {
  scheduled: "Scheduled", approaching: "Approaching", "open-window": "Voting window open",
  deadline: "Due today", overdue: "Result overdue", partial: "Partial result", certified: "Certified",
};
const steps = {
  accession: "Confirm the transfer of office", count: "Await the final count",
  overdue: "Election result due", confidence: "Review the confidence vote",
  formation: "Review government formation", campaign: "Review the election campaign",
};
const formation = {
  open: "Government formation open", talks: "Coalition talks", failed: "Talks ended without agreement",
  agreement: "Coalition agreement", caretaker: "Caretaker government", formed: "Government formed",
};
const succession = {
  hereditary: "Hereditary succession", appointment: "Appointment", election: "Election",
  designation: "Designated successor", council: "Council selection",
};
const systems = {
  pr: "Proportional representation", plurality: "Plurality", mixed: "Mixed system",
  runoff: "Runoff", indirect: "Indirect election", district: "District vote",
  fptp:"Single-member districts", "district-runoff":"Two-round districts",
};
const methods = {
  dhondt: "D’Hondt", "sainte-lague": "Sainte-Laguë", "largest-remainder": "Largest remainder",
};
const dateLabel = value => formatGameDateReadable(value, "D MMM YYYY") || value;
const label = (map, key) => Object.hasOwn(map, key) ? uiString(map[key]) : "";
const stance = value => value === "oppose" ? uiString("Opposes") :
  value === "resolved" ? uiString("Resolved") : uiString("Supports");

function Group({ title, children }) {
  return <section className="ef-pw-group">
    <h3>{title}</h3>
    {children}
  </section>;
}

function route(row, own) {
  if (row.accession) return uiString("The winner is known. The transfer of office still needs confirmation.");
  if (row.districtRunoff) return uiString("{{count}} districts go to a runoff on {{date}}. The outgoing chamber remains in place.",
    {count:row.districtRunoff.count,date:dateLabel(row.districtRunoff.date)});
  if (row.runoff) return uiString("A runoff is needed before a winner can be named.");
  if (row.kind === "decision" && own) return uiString("The measure is unconfirmed. Check the original order in Actions before issuing another.");
  if (row.kind === "election") return uiString("The result is incomplete. Wait for the remaining returns before treating it as final.");
  if (row.kind === "government" || row.kind === "coalition") return uiString("No new cabinet has been confirmed. The last recorded government still stands.");
  if (row.kind === "leadership" || row.kind === "succession") return uiString("The change of office is unconfirmed. Check the current officeholders in Government.");
  if (row.kind === "party-policy") return uiString("The party has no confirmed change of platform. Any separate government measure still stands.");
  return uiString("This change awaits confirmation. No repeat order is needed.");
}

function ReturnTable({ item }) {
  const hasSeats = item.returns.some(row => row.seats != null);
  const hasVotes = item.returns.some(row => item.shares ? row.share != null : row.votes != null);
  return <details className="ef-pw-returns">
    <summary>{item.simulated ? uiString("Simulated election returns") :
        item.status === "partial" ? "Reported returns" : "Election returns"}</summary>
    <table><thead><tr>
      <th>{item.contest === "legislative" ? "Party" : "Candidate"}</th>
      {hasVotes && <th>{item.shares ? item.districtBallot ? uiString("First-round share") : uiString("Vote share") : uiString("Votes")}</th>}{hasSeats && <th>Seats</th>}
    </tr></thead><tbody>
      {item.returns.map((row, i) => <tr key={i}>
        <th scope="row">{row.name || uiString("Name unavailable")}{row.won && <strong> · Winner</strong>}</th>
        {hasVotes && <td>{item.shares ? (row.share == null ? "—" : row.share + "%") : row.votes ?? "—"}</td>}{hasSeats && <td>{row.seats ?? "—"}</td>}
      </tr>)}
      {hasSeats && [["Independent seats", item.independent], ["Vacant seats", item.vacancies]].map(([title, value]) =>
        value != null && <tr key={title}><th scope="row">{uiString(title)}</th>{hasVotes && <td>—</td>}<td>{value}</td></tr>)}
    </tbody></table>
  </details>;
}

function RecordList({ rows, own }) {
  const [limit, setLimit] = useState(10);
  return <>
    <ol className="ef-pw-records">
      {rows.slice(0, limit).map((item, index) => <li key={index} data-status={item.status}>
        <div className="ef-pw-meta"><time>{dateLabel(item.date)}</time>
          <strong>{item.status === "confirmed" ? "Confirmed" : item.status === "partial" ? "Partial" : "Pending"}</strong>
        </div>
        <div className="ef-pw-name">
          {item.scope === "local" && <span>Local · </span>}
          {item.scope === "regional" && <span>Regional · </span>}
          {label(contests, item.contest) || label(kinds, item.kind)}
          {item.subject && <> · <span data-no-translate>{item.subject}</span></>}
          {item.percent != null && <> · {item.percent}%</>}
        </div>
        {item.outcome === "deferred" && <p>Election postponed</p>}
        {item.outcome === "suspended" && <p>Election suspended</p>}
        {item.outcome === "superseded" && <p>Replaced by a new election schedule</p>}
        {item.offices?.map(office => <p key={office.key}>
          {office.key === "headOfState" ? "Head of state" : "Head of government"} · {office.vacant ? "Vacant" : office.name}
        </p>)}
        {item.members?.length > 0 && <p data-no-translate>{item.members.join(" · ")}</p>}
        {item.detail && <p>{item.stance && <strong>{stance(item.stance)} · </strong>}{item.detail}</p>}
        {typeof item.passed === "boolean" && <p>{item.passed ? "Motion passed" : "Motion defeated"}</p>}
        {item.status !== "confirmed" && <p>{route(item, own)}</p>}
        {item.explanation?.length > 0 && <details className="ef-pw-returns ef-pw-explanation">
          <summary>{uiString("Why this result?")}</summary>
          {item.explanation.map((line,i)=><p key={i}>{line}</p>)}
        </details>}
        {item.returns?.length > 0 && <ReturnTable item={item}/>}
      </li>)}
    </ol>
    {rows.length > limit && <button className="ef-pw-more" type="button" onClick={() => setLimit(n => n + 10)}>Show older records</button>}
  </>;
}

function Briefing({ view, choose }) {
  const { demands, pending, contests: windows, next, chamber } = view;
  const risk = demands.find(demand => demand.stance === "oppose");
  const due = windows.find(row => row.status !== "certified");
  const exposure = risk ? [risk.actor, risk.objective].filter(Boolean).join(" · ") :
    chamber?.standing === "minority" ? uiString("The government lacks a seat majority.") :
    pending.length === 1 ? uiString("One political matter remains open") :
    pending.length ? uiString("{{count}} unresolved political matters", { count: pending.length }) : "";
  const follow = label(steps, next) || (due && [label(contests, due.kind), dateLabel(due.earliestDate)].filter(Boolean).join(" · "));
  const target = ["confidence", "formation"].includes(next) ? "parliament" : "elections";
  return <div className="ef-pw-brief">
    {exposure && <button type="button" onClick={() => choose(risk ? "society" : chamber?.standing === "minority" ? "parliament" : "history")}>
      <span>{risk ? "Opposition" : "At issue"}</span><strong>{exposure}</strong><AtlasIcon name="chevron"/>
    </button>}
    {follow && view.sections.includes(target)
      ? <button type="button" onClick={() => choose(target)}>
          <span>Up next</span><strong>{follow}</strong><AtlasIcon name="chevron"/>
        </button>
      : pending.length ? <button type="button" onClick={() => choose("history")}>
          <span>Up next</span><strong>{route(pending[0], view.own)}</strong><AtlasIcon name="chevron"/>
        </button> : <p>No pending decision is recorded.</p>}
    {risk && follow && pending.length > 0 && <button type="button" className="ef-pw-pending" onClick={() => choose("history")}>
      {pending.length === 1 ? uiString("Review one unresolved matter") : uiString("Review {{count}} unresolved matters", { count: pending.length })}
      <AtlasIcon name="chevron"/>
    </button>}
  </div>;
}

function Mandate({ view }) {
  const { constitution, approval, stability } = view;
  const lines = [
    ["Source of authority", constitution.sources.join(" · ")],
    ["Institutions", constitution.institutions.join(" · ")],
    ["Succession", label(succession, constitution.succession)],
    ["Appointing authority", constitution.appointingActor],
    ["Heir", constitution.heir],
    ["Approval", approval != null && approval + "%"],
    ["Stability", stability != null && stability + "%"],
  ].filter(([, value]) => value);
  if (!lines.length) return null;
  return <Group title={uiString("Authority and succession")}><dl className="ef-pw-pairs">
    {lines.map(([title, value]) => <div key={title}><dt>{uiString(title)}</dt><dd>{value}</dd></div>)}
  </dl></Group>;
}

function Parliament({ view, children }) {
  const { confidence: vote, formation: talks } = view;
  return <>
    {children}
    {talks && <Group title={label(formation, talks.status) || uiString("Government formation")}>
      <time>{dateLabel(talks.date)}</time>
      {talks.actors.length > 0 && <div className="ef-pw-name" data-no-translate>{talks.actors.join(" · ")}</div>}
      {talks.seats != null && <p>{uiString("{{count}} seats", { count: talks.seats })}</p>}
      {talks.summary && <p>{talks.summary}</p>}
    </Group>}
    {vote && <Group title={vote.act === "no-confidence" ? uiString("No-confidence vote") :
      vote.act === "investiture" ? uiString("Investiture vote") : uiString("Confidence vote")}>
      <div className="ef-pw-meta"><time>{dateLabel(vote.date)}</time>
        <strong>{vote.passed == null ? "No quorum" : vote.passed ? "Motion passed" : "Motion defeated"}</strong></div>
      <dl className="ef-pw-pairs">{[["For", vote.yes], ["Against", vote.no], ["Abstentions", vote.abstain],
        ["Absent", vote.absent], ["Threshold", vote.threshold]].map(([title, value]) =>
        Number.isFinite(value) && <div key={title}><dt>{uiString(title)}</dt><dd>{value}</dd></div>)}</dl>
    </Group>}
    {!talks && !vote && !view.chamber && !view.parties.some(row => row.seats != null) && <p>Seat totals have not been reported.</p>}
  </>;
}

function Society({ view, children }) {
  return <>
    {view.demands.length > 0 && <Group title={uiString("Public demands")}>
      {view.demands.map((row, index) => <article key={index}>
        <div className="ef-pw-meta"><time>{dateLabel(row.date)}</time><strong>{stance(row.stance)}</strong></div>
        <div className="ef-pw-name" data-no-translate>{row.actor}</div><p>{row.objective}</p>
      </article>)}
    </Group>}
    {view.factors.length > 0 && <Group title={uiString("Recent developments")}>
      {view.factors.map((row, index) => <article key={index}><time>{dateLabel(row.date)}</time><p>{row.summary}</p></article>)}
    </Group>}
    {!view.demands.length && !view.factors.length && <p>No recent public demands or pressures have been reported.</p>}
    {children}
  </>;
}

function Elections({ view }) {
  const results = view.history.filter(row => row.kind === "election");
  const hasPolls = view.parties.some(row => row.support != null);
  return <>
    {!view.contests.length && view.schedule && <Group title={uiString("Election calendar")}>
      <time>{dateLabel(view.schedule)}</time>
    </Group>}
    {view.contests.length > 0 && <Group title={uiString("Election calendar")}>
      {view.contests.map((row, index) => <article key={index}>
        <div className="ef-pw-meta"><time>{dateLabel(row.earliestDate)}{row.latestDate !== row.earliestDate && <> – {dateLabel(row.latestDate)}</>}</time>
          <strong>{label(stages, row.status)}</strong></div>
        <div className="ef-pw-name">{row.scope === "local" && "Local · "}{row.scope === "regional" && "Regional · "}{label(contests, row.kind)}</div>
        {row.partial?.runoffDate && <p>{uiString("Runoff on {{date}}",{date:dateLabel(row.partial.runoffDate)})}</p>}
        {row.rules && <p>{[label(systems, row.rules.system), label(methods, row.rules.method),
          Number.isFinite(row.rules.thresholdPercent) && uiString("Threshold {{percent}}%", { percent: row.rules.thresholdPercent })].filter(Boolean).join(" · ")}</p>}
      </article>)}
    </Group>}
    {view.activities.length > 0 && <Group title={uiString("Campaign developments")}>
      {view.activities.map((row, index) => <article key={index}><time>{dateLabel(row.date)}</time>
        {row.actors.length > 0 && <div className="ef-pw-name" data-no-translate>{row.actors.join(" · ")}</div>}
        <p>{row.summary}</p></article>)}
    </Group>}
    {hasPolls && <Group title={uiString("Current public support")}>
      <table><thead><tr><th>Party</th><th>Support</th>
          {view.lastVoteDate && <th>Seats won</th>}
          {view.parliamentary && <th>Seats now</th>}</tr></thead>
        <tbody>{view.parties.map((row, index) => <tr key={index}>
          <th scope="row" data-no-translate>{row.name}</th><td>{row.support != null ? row.support + "%" : "—"}</td>
          {view.lastVoteDate && <td>{row.lastSeats ?? "—"}</td>}
          {view.parliamentary && <td>{row.seats ?? "—"}</td>}
        </tr>)}</tbody>
      </table>
      {view.lastVoteDate && <p>{uiString("Seats won at the {{date}} election.", { date: dateLabel(view.lastVoteDate) })}</p>}
      {view.parliamentary && <p>Changes in public support do not redistribute seats.</p>}
    </Group>}
    {results.length > 0 && <Group title={uiString("Past elections")}><RecordList rows={results} own={view.own}/></Group>}
    {!view.contests.length && !results.length && <p>No dated returns are available.</p>}
  </>;
}

export default function PoliticalWorldDashboard({
  world, profile, polityKey, viewerPolity, date, government, parliament, actors, priorities, compile, institutions, intelligence, children,
}) {
  const view = useMemo(() => buildPoliticalDashboard({ world, profile, polityKey, date, viewerPolity }),
    [world, profile, polityKey, date, viewerPolity]);
  const [selection, choose] = useState("government");
  const [openOnly, setOpenOnly] = useState(false);
  const active = view.sections.includes(selection) ? selection : "government";
  const panel = useId();
  const programme = view.history.filter(row => row.kind === "decision" && row.status === "confirmed");
  return <div className="oh-country-politics-page ef-pw">
    <nav aria-label="Political World">{view.sections.map(key => <button key={key} type="button"
      aria-pressed={active === key} aria-controls={panel} onClick={() => choose(key)}>
      <AtlasIcon name={sections[key][0]}/><span>{key === "actors" && !view.parties.length && view.hasBlocs
        ? uiString("Blocs") : uiString(sections[key][1])}</span>
    </button>)}</nav>
    <div id={panel} className="ef-pw-panel">
      {active === "government" && <>
        {government}
        <Briefing view={view} choose={choose}/>
        <Mandate view={view}/>
        {programme.length > 0 && <Group title={uiString("Adopted measures")}><RecordList rows={programme} own={view.own}/></Group>}
        {priorities}{institutions}{intelligence}
      </>}
      {active === "parliament" && <Parliament view={view}>{parliament}</Parliament>}
      {active === "actors" && <>
        {actors}
        {!view.parties.length && !view.hasBlocs && <p>No political groups are on record.</p>}
        {compile}
      </>}
      {active === "society" && <Society view={view}>{children}</Society>}
      {active === "elections" && <Elections view={view}/>}
      {active === "history" && <Group title={uiString("Political history")}>
        {view.pending.length > 0 && <button type="button" className="ef-pw-more" aria-pressed={openOnly}
          onClick={() => setOpenOnly(value => !value)}>{openOnly ? "Show all records" : "Only unresolved matters"}</button>}
        {view.history.length ? <RecordList key={openOnly} rows={openOnly && view.pending.length ? view.pending : view.history} own={view.own}/>
          : <p>No political changes have been recorded yet.</p>}
      </Group>}
    </div>
  </div>;
}
