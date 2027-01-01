/*! erafield - Political World in the country dossier. AGPL-3.0-or-later. */
import React, { useId, useMemo, useRef, useState } from "react";
import { compareGameDates,formatGameDateReadable } from "../../runtime/gameDates.js";
import { uiString } from "../../runtime/translator.js";
import { bundledFlagUrl } from "../../runtime/countryFlags.js";
import AtlasIcon from "./AtlasIcon.jsx";
import { ruleChoices } from "./politicalAuthorityUI.js";
import { buildPoliticalDashboard, rankedParties, seatMargin } from "./politicalWorldDashboard.js";
import { AssemblyArt, Emblem, BallotArt } from "./PoliticalArtwork.jsx";
import { chooseArchitecture, landmarks } from "../../runtime/politicalArchitecture.js";
import { visiblePoliticalArtwork } from "../../runtime/politicalKnowledge.js";
import { calendarHeadline, politicalDate } from "./politicalDossier.js";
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
  accession: "Transfer of office pending", count: "Counting votes",
  overdue: "Election result due", confidence: "Confidence vote",
  formation: "Forming a government", campaign: "Election campaign",
};
const formation = {
  open: "Forming a government", talks: "Coalition talks", failed: "Talks ended without agreement",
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
    <h3><span>{title}</span></h3>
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

function RecordList({ rows, own, recent = false }) {
  const [limit, setLimit] = useState(recent ? 2 : 10);
  return <>
    <ol className="ef-pw-records">
      {rows.slice(0, limit).map((item, index) => <li key={[item.date,item.kind,item.status,index].join("-")} data-status={item.status}>
        <div className="ef-pw-stamp" aria-hidden="true"><AtlasIcon name={item.kind==="election" ? "calendar" :
          item.kind==="reaction" ? "social" : item.kind==="decision" ? "book" : "institutions"}/></div>
        <div className="ef-pw-meta"><time>{dateLabel(item.date)}</time>
          <strong>{item.kind==="archive" ? uiString("Before the campaign") : item.closed ? uiString("Closed") : item.status === "confirmed" ? "Confirmed" : item.status === "disputed" ? uiString("Disputed") : item.status === "partial" ? "Partial" : "Pending"}</strong>
        </div>
        <div className="ef-pw-name">
          {item.scope === "local" && <span>Local · </span>}
          {item.scope === "regional" && <span>Regional · </span>}
          {item.kind==="authority" ? uiString(item.subject) :
            item.subject && ["decision","archive"].includes(item.kind) ? <span data-no-translate>{item.subject}</span> :
            <>{label(contests, item.contest) || label(kinds, item.kind)}
              {item.subject && <> · <span data-no-translate>{item.subject}</span></>}</>}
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
        {item.status !== "confirmed" && item.kind !== "authority" && <p>{route(item, own)}</p>}
        {item.returns?.length > 0 && <><ElectionBars item={item}/><ReturnTable item={item}/></>}
        {item.explanation?.length > 0 && <details className="ef-pw-returns ef-pw-explanation">
          <summary>{uiString("Why this result?")}</summary>
          {item.explanation.map((line,i)=><p key={i}>{line}</p>)}
        </details>}
      </li>)}
    </ol>
    {rows.length > limit && <button className="ef-pw-more" type="button" onClick={() => setLimit(n => n + 10)}>Show older records</button>}
  </>;
}

function Masthead({identity={},world,polityKey,profile,date}){
  const name=identity.name || profile?.name || polityKey;
  const override=visiblePoliticalArtwork(world,polityKey);
  const props={...identity,name,profile,date,override};
  const art=chooseArchitecture(props);
  const landmark=landmarks.find(b=>b.id===art.id);
  const capital=identity.capital || (!override && landmark?.city);
  return <header className="ef-pw-mast" data-warm={["sejm","saeima","orszaghaz"].includes(art.id)}>
    <div><small>{uiString("Politics")}</small>
      <h2 data-no-translate>{identity.flag ? <img src={bundledFlagUrl(identity.flag)} alt="" onError={identity.onFlagError}/> :
        identity.initials && <span>{identity.initials}</span>}{name}</h2>
      <div className="ef-pw-dateline">{capital&&<strong data-no-translate>{capital}</strong>}<time>{politicalDate(date)}</time></div>
    </div>
    <AssemblyArt {...props}/>
  </header>;
}

function Action({icon,children,run}){
  return <button className="ef-pw-action" type="button" onClick={run}><Emblem name={icon}/>
    <span>{children}</span><Emblem name="arrow"/></button>;
}

function Standing({ view, choose, chamber, profile, calendar }) {
  const {approval,stability}=view;
  const seats=chamber?.coalitionSeats ?? (seatMargin(view.chamber)!=null ? view.chamber.governmentSeats : null);
  const total=chamber?.capacity || view.chamber?.seats;
  const gauges=[[uiString("Stability"),stability],[uiString("Approval"),approval]];
  return <>
    {gauges.some(([,n])=>n!=null)&&<div className="ef-pw-gauges">
      {gauges.map(([title,n])=><div key={title}>
        {n==null?<div><small>{title}</small><strong>{uiString("No estimate yet")}</strong></div>:<>
          <span className="ef-pw-ring" data-high={n>=50}>
            <svg viewBox="0 0 52 52" aria-hidden="true">
              <circle cx="26" cy="26" r="23" stroke="var(--pw-line)"/>
              <circle cx="26" cy="26" r="23" stroke="currentColor" pathLength="100" strokeDasharray={n+" "+(100-n)}
                transform="rotate(-90 26 26)" strokeLinecap={n?"round":"butt"}/>
            </svg>{n}%</span><b>{title}</b>
        </>}
      </div>)}
    </div>}
    {view.parliamentary && <button className="ef-pw-office ef-pw-house" type="button" onClick={()=>choose("parliament")}>
      <Emblem name="parliament"/>
      <span><small>{profile?.government?.legislature || uiString("Parliament")}</small>
        <strong>{seats!=null && total ? uiString("Government holds {{seats}} of {{total}} seats",{seats,total}) :
          view.formation ? label(formation,view.formation.status)||uiString("Forming a government") :
          profile?.government?.coalitionName||uiString("Explore parliament")}</strong></span>
      <Emblem name="arrow"/>
    </button>}
    {calendar&&<Action icon="elections" run={()=>choose("elections")}>{calendar.title} · {calendar.when}</Action>}
  </>;
}

function Briefing({ view, choose }) {
  const { demands, pending, contests: windows, next, chamber } = view;
  const risk = demands.find(demand => demand.stance === "oppose");
  const due = windows.find(row => row.status !== "certified");
  const target = ["confidence","formation"].includes(next) ? "parliament" : "elections";
  const issues = [];
  if (risk) issues.push(["society", risk.actor || uiString("Opposition"),risk.objective || uiString("Public opposition")]);
  else if (chamber?.standing === "minority")
    issues.push(["parliament",uiString("Parliament"),uiString("The government lacks a seat majority.")]);
  if (next || due) {
    const title = target==="parliament" ? uiString("Parliament") : label(contests,due?.kind) || uiString("Election");
    const detail = target==="parliament" ? label(formation,view.formation?.status) : "";
    const when = due?.partial?.runoffDate || due?.earliestDate;
    const message = (next==="formation" && detail) || label(steps,next) || label(stages,due?.status);
    if (view.sections.includes(target)) issues.push([target,title,
      [message, target==="elections" && when && dateLabel(when)].filter(Boolean).join(" · ")]);
  }
  if (pending.length) issues.push(["history",uiString("History"),pending.length===1 ?
    uiString("One political matter remains open") : uiString("{{count}} unresolved political matters",{count:pending.length})]);
  if (!issues.length) return null;
  return <Group title={uiString("On the agenda")}>
    <div className="ef-pw-brief">{issues.map(([key,title,detail],i)=>
      <button key={i} type="button" onClick={()=>choose(key)}>
        <AtlasIcon name={sections[key][0]}/><span><strong>{title}</strong><span>{detail}</span></span><AtlasIcon name="chevron"/>
      </button>)}</div>
  </Group>;
}

const arrangements = {
  vacant:"Vacant", confirmed:"In office", disputed:"Disputed", pending:"Unconfirmed", acting:"Acting authority",
  regent:"Regency", suspended:"Suspended",
};
const capacities = {
  holder:"Legal holder", acting:"Acting", regent:"Regent", control:"Effective control",
  claimant:"Claimant", recognition:"Recognition",
};
const duties = {
  election:"Hold an election", council:"Convene the council", review:"Review the mandate",
  regency:"Review the regency", appointment:"Confirm an appointment", confidence:"Hold a confidence vote",
  succession:"Settle the succession", formation:"Form a government", negotiation:"Reply to an offer",
  consent:"Obtain consent", dispute:"Resolve a dispute", bargain:"Reply to an offer",
};

const absences = { detention:"In custody", incapacity:"Unable to perform duties" };
const routineReasons = { election:"Hold the required election.", council:"Convene the eligible members." };

export function CurrentAuthority({view}) {
  const { offices, obligations } = view;
  return <>
    {offices.length>0 && <Group title={uiString("Who exercises power")}>
      {offices.map((office,index)=><div key={index} style={{marginBottom:".8rem"}}>
        <div className="ef-pw-meta"><span data-no-translate>{office.label}</span>
          <strong>{label(arrangements,office.status)}</strong>
        </div>
        <dl className="ef-pw-pairs">
          {office.holders.map((holder,i)=><div key={i}
            style={{display:"grid",gridTemplateColumns:"minmax(4rem,24%) minmax(0,1fr)"}}>
            <dt>{label(capacities,holder.capacity)}</dt>
            <dd>
              <span data-no-translate>{holder.name}</span>
              {holder.suspended && <p>{label(absences,holder.absence) || uiString("Temporarily unable to act")}</p>}
              {holder.territory && <p data-no-translate>{holder.territory}</p>}
              {holder.observer && <p>{uiString("Recognised by {{observer}}",{observer:holder.observer})}</p>}
              {holder.scope.length>0 && <p>{holder.scope.map(power=>label(ruleChoices.powers,power)).join(" · ")}</p>}
              {holder.powers.length>0 && <p>{holder.powers.map(power=>label(ruleChoices.powers,power)).join(" · ")}</p>}
              {holder.from && <time>{uiString("Since {{date}}",{date:dateLabel(holder.from)})}</time>}
              {holder.until && <time>{holder.from && " · "}{uiString("Ends {{date}}",{date:dateLabel(holder.until)})}</time>}
            </dd>
          </div>)}
        </dl>
      </div>)}
    </Group>}
    {obligations.length>0 && <Group title={uiString("Pending decisions")}>
      {obligations.map((item,index)=><div key={index}>
        <div className="ef-pw-meta">
          <span data-no-translate>{item.label}</span>
          {item.due && <strong>{item.overdue ? uiString("Overdue since {{date}}",{date:dateLabel(item.due)}) :
            uiString("Due {{date}}",{date:dateLabel(item.due)})}</strong>}
        </div>
        <div className="ef-pw-name">{label(duties,item.kind) || uiString("Decision pending")}</div>
        {item.detail && item.detail!==routineReasons[item.kind] && <p>{uiString(item.detail)}</p>}
      </div>)}
    </Group>}
  </>;
}

function Mandate({ view }) {
  const { constitution } = view;
  const lines = [
    ["Source of authority", constitution.sources.join(" · ")],
    ["Institutions", constitution.institutions.join(" · ")],
    ["Succession", label(succession, constitution.succession)],
    ["Appointing authority", constitution.appointingActor],
    ["Heir", constitution.heir],

  ].filter(([, value]) => value);
  if (!lines.length) return null;
  return <details className="ef-pw-law"><summary><AtlasIcon name="book"/>{uiString("Authority and succession")}<AtlasIcon name="down"/></summary><dl className="ef-pw-pairs">
    {lines.map(([title, value]) => <div key={title}><dt>{uiString(title)}</dt><dd>{value}</dd></div>)}
  </dl></details>;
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
    {!children && !talks && !vote && !view.chamber && !view.parties.some(row => row.seats != null) && <p>Seat totals have not been reported.</p>}
  </>;
}

const influenceColours=["#efbd6c","#89b9d1","#8cc6b3","#c7ade0","#dc9986","#93a6de"];
function blocIcon(bloc){
  const kind=String(bloc.kind||"")+" "+String(bloc.name||"");
  if(/army|military|security/i.test(kind))return "shield";
  if(/business|trade|industry|industrial/i.test(kind))return "factory";
  if(/regional|local|municipal/i.test(kind))return "home";
  if(/minority|representative/i.test(kind))return "people";
  return "society";
}

function Society({ view, children, choose }) {
  const blocs=view.blocs, lead=view.demands[0], issues=view.concerns;
  const live=lead||view.factors[0];
  const sum=blocs.reduce((a,b)=>a+(b.influence?.percent??0),0);
  const complete=blocs.length>0&&blocs.every(b=>Number.isFinite(b.influence?.percent))&&Math.abs(sum-100)<.1;
  return <>
    <header className="ef-pw-lead">
      <small>{uiString("Public concerns")}</small>
      <h2>{lead?.actor || (issues.length?uiString("Domestic pressures"):blocs[0]?.name||uiString("Public life"))}</h2>
      {(live||issues.length>0||blocs.length>0) && <p>{lead?.objective||live?.summary||issues[0]||blocs[0]?.publicDescription||blocs[0]?.ideology}</p>}
    </header>
    {blocs.length>0 && <section className="ef-pw-influence">
      <div className="ef-pw-flex"><h3>Who has influence?</h3><span>Estimated influence</span></div>
      {blocs.map((b,i)=><div className="ef-pw-office" key={b.id||i} style={{"--tint":influenceColours[i%influenceColours.length]}}>
        <span className="ef-pw-medal"><Emblem name={blocIcon(b)}/></span>
        <div><strong data-no-translate>{b.name}</strong><small>{b.publicPriorities?.[0]||b.ideology||b.publicDescription}</small></div>
        <b>{Number.isFinite(b.influence?.percent)?b.influence.percent+"%":b.influence?.label||"—"}</b>
      </div>)}
      {complete && <div className="ef-pw-share" aria-hidden="true">{blocs.map((b,i)=><i key={i} style={{flex:b.influence.percent,background:influenceColours[i%influenceColours.length]}}/>)}</div>}
    </section>}
    {issues.length>0 && (live || issues.length>1) && <Group title={uiString("At home")}>
      {issues.slice(live?0:1).map((issue,i)=><div className="ef-pw-office" key={i}>
        <span className="ef-pw-medal"><Emblem name="society"/></span><p>{issue}</p>
      </div>)}
    </Group>}
    {view.demands.length>0 && <Group title={uiString("Public demands")}>
      {view.demands.map((row,index)=><article className="ef-pw-voice" data-stance={row.stance} key={index}>
        <div className="ef-pw-meta"><strong>{stance(row.stance)}</strong><time>{dateLabel(row.date)}</time></div>
        <div className="ef-pw-name" data-no-translate>{row.actor}</div>
        {row.objective&&<p>{row.objective}</p>}
      </article>)}
    </Group>}
    {view.factors.length>0 && <Group title={uiString("Recent developments")}>
      {view.factors.map((row,index)=><article className="ef-pw-news" key={index}><time>{dateLabel(row.date)}</time><p>{row.summary}</p></article>)}
    </Group>}
    {!live&&!blocs.length&&!issues.length&&<Quiet icon="globe">{uiString("No recent public demands or pressures have been reported.")}</Quiet>}
    {(view.parties.length>0||blocs.length>0)&&<Action icon="parties" run={()=>choose("actors")}>{view.parties.length?uiString("See where the parties stand"):uiString("Explore power blocs")}</Action>}
    {children}
  </>;
}

function Quiet({icon,children}) {
  return <div className="ef-pw-quiet"><AtlasIcon name={icon}/><p>{children}</p></div>;
}

function ElectionDate({row}) {
  const runoff = row.partial?.runoffDate;
  const rules = row.rules;
  const details = rules && [label(systems,rules.system),label(methods,rules.method),
    Number.isFinite(rules.thresholdPercent) && uiString("Threshold {{percent}}%",{percent:rules.thresholdPercent})].filter(Boolean);
  return <article className="ef-pw-election">
    <AtlasIcon name="calendar"/>
    <div>
      <div className="ef-pw-meta"><span>{row.scope==="local" && "Local · "}{row.scope==="regional" && "Regional · "}
        {label(contests,row.kind) || uiString("Election")}</span>
        <strong>{label(stages,row.status)}</strong>
      </div>
      {runoff && <b>{uiString("Runoff on {{date}}",{date:dateLabel(runoff)})}</b>}
      <time>{dateLabel(row.earliestDate)}{row.latestDate!==row.earliestDate && <> - {dateLabel(row.latestDate)}</>}</time>
      {details?.length>0 && <p>{details.join(" · ")}</p>}
    </div>
  </article>;
}

function Polls({view}) {
  const [all,setAll] = useState(false);
  const parties = rankedParties(view.parties);
  const visible = all ? parties : parties.slice(0,5);
  return <Group title={uiString("Current public support")}>
    <ol className="ef-pw-polls">{visible.map((row,i)=><li key={i}>
      <div className="ef-pw-flex"><span data-no-translate>{row.name}</span>
        <strong data-no-translate>{row.support!=null ? row.support+"%" : "—"}</strong>
      </div>
      {row.support!=null && <meter aria-label={row.name} min="0" max="100" value={row.support}/>}
    </li>)}</ol>
    {parties.length>5 && <button className="ef-pw-more" type="button" aria-expanded={all} onClick={()=>setAll(!all)}>
      {all ? uiString("Show fewer parties") : uiString("Show all {{count}} parties",{count:parties.length})}
    </button>}
    {view.parliamentary && <details className="ef-pw-returns">
      <summary>{uiString("Compare support and seats")}</summary>
      <table><thead><tr><th>Party</th><th>Support</th>
        {view.lastVoteDate && <th>Seats won</th>}<th>Seats now</th></tr></thead>
        <tbody>{parties.map((row,i)=><tr key={i}>
          <th scope="row" data-no-translate>{row.name}</th><td>{row.support!=null ? row.support+"%" : "—"}</td>
          {view.lastVoteDate && <td>{row.lastSeats??"—"}</td>}<td>{row.seats??"—"}</td>
        </tr>)}</tbody>
      </table>
      {view.lastVoteDate && <p>{uiString("Seats won at the {{date}} election.",{date:dateLabel(view.lastVoteDate)})}</p>}
      <p>Changes in public support do not redistribute seats.</p>
    </details>}
  </Group>;
}

const descriptions={
  pr:"Seats are divided between qualifying lists in proportion to their votes.",
  fptp:"The candidate with the most votes wins each district.",
  "district-runoff":"Districts without a first-round majority go to a runoff. The sitting chamber stays in place until the count is complete.",
  plurality:"The candidate with the most votes wins.",
  runoff:"If no candidate wins outright, the leading candidates face a second vote.",
  indirect:"Representatives choose the officeholder in an indirect vote.",
  mixed:"Voters elect representatives through both districts and party lists.",
  district:"Seats are decided in individual districts.",
};
function ElectionLead({calendar}){
  const {days,title,when,row}=calendar;
  const rules=row?.rules, system=rules?.system;
  const timing=days===0?uiString("Polling day"):days===1?uiString("One day until polling day"):days>1?
    uiString("{{count}} days until polling day",{count:days}):row?label(stages,row.status):
      calendar.note ?? (days==null ? uiString("No exact date yet") : "");
  return <>
    <header className="ef-pw-lead ef-pw-vote">
      <div><small>{row?.scope==="local"&&"Local · "}{row?.scope==="regional"&&"Regional · "}{title}</small>
        <h2>{when}</h2>
        {timing && <b>{timing}</b>}
      </div><BallotArt/>
    </header>
    {label(descriptions,system)&&<Group title={uiString("How the vote works")}>
      <div className="ef-pw-office">
        <span className="ef-pw-medal"><Emblem name="elections"/></span>
        <div><strong>{label(systems,system)}</strong><p>{label(descriptions,system)}</p></div>
      </div>
      {(label(methods,rules.method)||rules.thresholdPercent>0)&&<div className="ef-pw-office">
        <span className="ef-pw-medal"><Emblem name="parliament"/></span>
        <div><strong>{label(methods,rules.method)||uiString("Electoral threshold")}</strong>
          {rules.thresholdPercent>0 && <p>{uiString("Threshold {{percent}}%",{percent:rules.thresholdPercent})}</p>}</div>
      </div>}
    </Group>}
  </>;
}

function ElectionBars({item}){
  if(item.status!=="confirmed"||item.outcome!=="held")return null;
  const rows=item.returns.filter(r=>r.name&&(r.share!=null||r.seats!=null||r.votes!=null))
    .sort((a,b)=>(b.share??b.seats??b.votes)-(a.share??a.seats??a.votes)).slice(0,2);
  if(!rows.length)return null;
  return <div className="ef-pw-results">{rows.map((r,i)=><div key={i}>
    <span data-no-translate>{r.name}</span>
    {r.share!=null?<meter value={r.share} min="0" max="100" aria-label={r.name}/>:<span/>}
    <b>{r.share!=null?r.share+"%":r.seats!=null?uiString("{{count}} seats",{count:r.seats}):uiString("{{count}} votes",{count:r.votes})}</b>
  </div>)}</div>;
}

function Elections({ view,calendar,choose }) {
  const results = view.history.filter(row => row.kind === "election");
  const hasPolls = view.parties.some(row => row.support != null);
  return <>
    {calendar&&<ElectionLead calendar={calendar}/>}
    {view.contests.length > 0 && <details className="ef-pw-law" open={view.contests.length>1||!!calendar?.row?.partial}>
      <summary>{uiString("Election calendar")}<AtlasIcon name="down"/></summary>
      {view.contests.map((row,index)=><ElectionDate row={row} key={index}/>)}
    </details>}
    {results.length > 0 && <Group title={uiString("Past elections")}><RecordList rows={results} own={view.own} recent/></Group>}
    {view.activities.length > 0 && <Group title={uiString("Campaign developments")}>
      {view.activities.map((row, index) => <article key={index}><time>{dateLabel(row.date)}</time>
        {row.actors.length > 0 && <div className="ef-pw-name" data-no-translate>{row.actors.join(" · ")}</div>}
        <p>{row.summary}</p></article>)}
    </Group>}
    {hasPolls && <Polls view={view}/>}
    {view.parliamentary&&<Action icon="parliament" run={()=>choose("parliament")}>{uiString("See who holds the seats today")}</Action>}
    {!view.contests.length && !results.length && !view.schedule && <Quiet icon="calendar">{uiString("No dated returns are available.")}</Quiet>}
  </>;
}

export default function PoliticalWorldDashboard({
  world, identity, chamber, profile, polityKey, viewerPolity, date, government, parliament, actors, priorities, compile, institutions, intelligence, children,
}) {
  const view = useMemo(() => buildPoliticalDashboard({ world, profile, polityKey, date, viewerPolity }),
    [world, profile, polityKey, date, viewerPolity]);
  const [selection, setSelection] = useState("government");
  const root=useRef(null);
  const calendar=calendarHeadline(view,date);
  const choose=key=>{
    setSelection(key);
    const container=root.current?.closest(".oh-country-dossier-scroll");
    if(container)container.scrollTop=0;
    root.current?.querySelector('[data-section="'+key+'"]')?.focus({preventScroll:true});
  };
  const [openOnly, setOpenOnly] = useState(false);
  const active = view.sections.includes(selection) ? selection : "government";
  const panel = useId();
  const programme = view.history.filter(row => row.kind === "decision" && row.status === "confirmed");
  const history=useMemo(()=>view.history.concat(view.archive).sort((a,b)=>compareGameDates(b.date,a.date)),[view]);
  return <div ref={root} className="oh-country-politics-page ef-pw" data-sections={view.sections.length}>
    <Masthead {...{identity,world,polityKey,profile,date}}/>
    <nav aria-label="Political World">{view.sections.map(key => <button key={key} type="button"
      data-section={key} aria-pressed={active === key} aria-controls={panel} onClick={() => choose(key)}>
      <Emblem name={key==="actors"?"parties":key}/> <span>{key === "actors" && !view.parties.length && view.hasBlocs
        ? uiString("Blocs") : uiString(sections[key][1])}</span>
    </button>)}</nav>
    <div id={panel} className="ef-pw-panel" data-view={active} key={active}>
      {active === "government" && <>
        <div className="ef-pw-cabinet">
          {typeof government==="function"?government(view):government}
          <Standing {...{view,choose,chamber,profile,calendar}}/>
        </div>
        <CurrentAuthority view={view}/>
        <Briefing view={view} choose={choose}/>
        <Mandate view={view}/>
        {programme.length > 0 && <Group title={uiString("Adopted measures")}><RecordList rows={programme} own={view.own}/></Group>}
        {identity && (identity.details || identity.powerTierLabel || identity.tags?.length>0 || identity.isPlayer) &&
          <div className="ef-pw-country-info">
            {[identity.isPlayer&&uiString("Your country"),identity.powerTierLabel,...(identity.tags||[])].filter(Boolean).join(" · ")}
            {identity.details&&<button type="button" className="ef-pw-more" onClick={identity.details}>Country details</button>}
          </div>}
        {priorities}{institutions}{intelligence}
      </>}
      {active === "parliament" && <Parliament view={view}>{parliament}
        {view.parties.length>0&&<Action icon="parties" run={()=>choose("actors")}>{uiString("Compare public support for the parties")}</Action>}
      </Parliament>}
      {active === "actors" && <>
        {actors}
        {!view.parties.length && !view.hasBlocs && <Quiet icon="diplomatic">{uiString("No political groups are on record.")}</Quiet>}
        {compile}
      </>}
      {active === "society" && <Society view={view} choose={choose}>{children}</Society>}
      {active === "elections" && <Elections {...{view,calendar,choose}}/>}
      {active === "history" && <Group title={uiString("Political history")}>
        {history.length>1&&<div className="ef-pw-meta">{uiString("Newest first")}</div>}
        {view.pending.length > 0 && <button type="button" className="ef-pw-more" aria-pressed={openOnly}
          onClick={() => setOpenOnly(value => !value)}>{openOnly ? "Show all records" : "Only unresolved matters"}</button>}
        {history.length ? <RecordList key={openOnly} rows={openOnly && view.pending.length ? view.pending : history} own={view.own}/>
          : <Quiet icon="book">{uiString("No political changes have been recorded yet.")}</Quiet>}
        <Action icon="government" run={()=>choose("government")}>{uiString("Return to the current government")}</Action>
      </Group>}
    </div>
  </div>;
}
