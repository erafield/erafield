import React, { useMemo, useState } from "react";
import { formatGameDateReadable } from "../../runtime/gameDates.js";
import { institutionMembershipDisplayLabel } from "./institutionMembershipPresentation.js";
import { activeInstitutionAgendaCount } from "./institutionCommandBriefing.js";
import "./institutionCommandCenter.css";

const clean = (value) => String(value ?? "").trim();
const nameKind = (value) => clean(value).replace(/[-_]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
const pendingCount = (row) => Number(row?.playerPendingBallotCount || 0)
  + Number(row?.playerPendingAmendmentReviewCount || 0);
const roleLabel = (row) => row?.member
  ? institutionMembershipDisplayLabel(row.member) : "Public overview only";

const Label = ({ children }) => <span className="oh-ic-label">{children}</span>;

const DelegationTile = ({ row, Emblem, onOpen, gameDate, unread = false }) => {
  const institution = row.institution;
  const pending = pendingCount(row);
  const active = activeInstitutionAgendaCount(institution, gameDate);
  return <button type="button" className="oh-ic-tile oh-tap-row" onClick={() => onOpen(row)}>
    <span className="oh-ic-tile-head"><Emblem institution={institution} size={46} />
      <span aria-hidden="true" className="oh-ic-tile-arrow">↗</span></span>
    <strong>{institution.name || institution.id}</strong>
    <span className="oh-ic-tile-caption">{roleLabel(row)}</span>
    <span className="oh-ic-tile-footer">
      <span>{pending ? pending + " matters due" : active ? active + " agenda matters" : "View institution"}</span>
      {unread && <span className="oh-ic-unread" aria-label="Unread Council message" />}
    </span>
  </button>;
};

const PulseRow = ({ item, Emblem, onOpen }) => <button type="button"
  className="oh-ic-pulse-row oh-tap-row" onClick={() => onOpen(item.id, "overview")}>
  <span className={"oh-ic-pulse-dot" + (item.status !== "queued" ? " is-live" : "")} aria-hidden="true" />
  <Emblem institution={item} size={38} />
  <span className="oh-ic-pulse-copy"><strong>{item.name}</strong>
    <span>{item.status === "raised" ? "Council discussion recorded" : item.status === "formal" ? "Formal business recorded" : "Agenda awaiting discussion"} · {item.member ? "Your delegation" : "Public overview only"}</span>
  </span>
  <span className="oh-ic-link-arrow" aria-hidden="true">↗</span>
</button>;

const DeskRow = ({ title, mark, action, subtitle, kind, onClick }) => <button type="button"
  className={["oh-ic-desk-row", "oh-tap-row", kind === "vote" ? "is-vote" : null].filter(Boolean).join(" ")} onClick={onClick}>
  {mark || <span aria-hidden="true">◇</span>}
  <span><strong>{title}</strong><small>{subtitle}</small></span>
  <span className="ef-ia-btn">{action} →</span>
</button>;

/* Read-only UI. All governance writes and Council ownership remain in the
 * existing InstitutionsWorkspace and canonical runtime. World activity is
 * supplied only as a redacted public projection.
 */
export default function InstitutionCommandCenter({
  view, onViewChange, model, playerCountry, gameDate, personalRows, allRows,
  institutionQuery, onQueryChange, sourceFor, onOpenInstitution, onOpenIssue,
  onOpenVote, channelByInstitution, unreadIds, Emblem,
}) {
  const [category, setCategory] = useState("all");
  const [onlyActive, setOnlyActive] = useState(false);
  const navigate = (destination) => {
    setCategory("all");
    setOnlyActive(false);
    onQueryChange("");
    onViewChange(destination);
  };
  const kinds = useMemo(() => [...new Set(allRows.map((row) => clean(row.institution?.kind)).filter(Boolean))].sort(), [allRows]);
  const rows = view === "world" ? allRows : personalRows;
  const query = clean(institutionQuery).toLowerCase();
  const displayed = rows.filter((row) => {
    const source = row.institution || {};
    return (category === "all" || category === clean(source.kind))
      && (!onlyActive || activeInstitutionAgendaCount(source, gameDate) > 0)
      && (!query || [source.name, source.shortName, source.id, source.kind]
        .some((value) => clean(value).toLowerCase().includes(query)));
  });
  const isUnread = (row) => {
    const channel = channelByInstitution.get(clean(row.institution?.id));
    return Boolean(row.member && channel && unreadIds.has(String(channel.id)));
  };
  const featured = useMemo(() => {
    const prioritize = ["european-union", "eu", "nato", "un", "united-nations"];
    const score = (row) => {
      const id = clean(row.institution?.id).toLowerCase();
      const index = prioritize.indexOf(id);
      return pendingCount(row) * 100 + activeInstitutionAgendaCount(row.institution, gameDate) * 10
        + (index < 0 ? 0 : prioritize.length - index);
    };
    return [...personalRows].sort((a, b) => score(b) - score(a)
      || clean(a.institution?.name).localeCompare(clean(b.institution?.name))).slice(0, 4);
  }, [personalRows, gameDate]);
  const hasAttention = model.pendingActions > 0;
  const mark = item => {
    const institution = allRows.find(row=>row.institution.id===item.institutionId)?.institution;
    return institution && <Emblem institution={institution} size={44}/>;
  };

  return <div className="oh-ic-command" data-institution-command-center="true">

    <nav className="oh-ic-nav" aria-label="Institution workspace sections">
      {[["briefing", "The briefing", null], ["my", "My delegations", model.memberships], ["world", "World directory", allRows.length]]
        .map(([key, label, count]) => <button key={key} type="button" className="oh-ic-nav-button oh-tap-row"
          aria-current={view === key ? "page" : undefined} onClick={() => navigate(key)}>
          {label}{count !== null && <span className="oh-ic-nav-count">{count}</span>}
        </button>)}
    </nav>


    {view === "briefing" && <div className="oh-ic-briefing" data-institution-briefing="true">
      <header className="ef-ia-band" aria-label="Institutional briefing">
        <Label>{playerCountry || "Your government"}</Label>
        <h2>Your briefing</h2>
      </header>
      <div className="oh-ic-editorial-grid">
        <section className="oh-ic-sheet oh-ic-sheet--desk" data-institution-own-activity="true">
          <div className="oh-ic-sheet-heading"><h3>On your desk</h3>
            <span className={"oh-ic-status" + (hasAttention ? " is-urgent" : "")}>{hasAttention ? "Action required" : "No urgent actions"}</span></div>

          <div className="oh-ic-desk-list" data-institution-vote-attention="true">
            {model.votingAttention.map((item) => <DeskRow key={item.id} kind="vote" mark={mark(item)} action={item.closedDate?"View result":"Review vote"}
              title={item.proposalTitle || "Formal vote"} subtitle={(item.institutionName || "Institution")
                + " · " + (item.deadlineDate ? "Due " + (formatGameDateReadable(item.deadlineDate) || item.deadlineDate)
                  : item.closedDate ? "Closed " + (formatGameDateReadable(item.closedDate) || item.closedDate) : "Vote recorded")}
              onClick={() => onOpenVote(item)} />)}
            {model.lifecycleResponses.map((item) => <DeskRow mark={mark(item)} action="Review invitation" key={JSON.stringify([item.institutionId, item.caseId])}
              title={item.kind === "founding-invitation" ? "Founding invitation" : "Membership invitation"}
              subtitle={item.institutionName + " · Your response requested"}
              onClick={() => onOpenIssue(item.institutionId, "members")} />)}
            {model.ownAgenda.map((item, index) => <DeskRow mark={mark(item)} action={item.status==="raised"?"Open Council":"View agenda"} key={item.institutionId + ":" + item.issueRef + ":" + index}
              title={item.status==="raised" ? sourceFor?.(item)?.title || item.focus : item.focus} subtitle={item.institutionName + " · " + (item.status === "raised" ? "Council discussion" : item.status === "formal" ? "Formal matter · " + nameKind(item.proposalStatus) : "Awaiting discussion")}
              onClick={() => onOpenIssue(item.institutionId, item.destination || "agenda", item.issueRef)} />)}
            {!model.votingAttention.length && !model.ownAgenda.length && !model.lifecycleResponses.length && <div className="oh-ic-clear-desk">
              <span className="oh-ic-clear-check" aria-hidden="true">✓</span>
              <div><strong>No institutional agenda needs your attention right now.</strong>
                <p>Your government can still open its Councils, introduce proposals and review constitutional records.</p>
                <button className="oh-ic-text-link oh-tap-row" type="button" onClick={() => navigate("my")}>Go to my Councils →</button>
              </div>
            </div>}
          </div>

        </section>
        <section className="oh-ic-sheet oh-ic-sheet--pulse" data-institution-world-activity="true">
          <div className="oh-ic-sheet-heading"><h3>World activity</h3>
            <span className="oh-ic-status">{model.activeForums} active</span></div>
          <p className="oh-ic-intro">Public-level activity indicators. Non-member Council messages remain private.</p>
          <div className="oh-ic-pulse-list">{model.worldPulse.length
            ? model.worldPulse.map((item) => <PulseRow key={item.id} item={item} Emblem={Emblem} onOpen={onOpenIssue} />)
            : <div className="oh-ic-pulse-empty">No active institutional agendas recorded.</div>}</div>
          <button className="oh-ic-bottom-link oh-tap-row" type="button" onClick={() => navigate("world")}>
            Explore the world directory <span aria-hidden="true">↗</span>
          </button>
        </section>
      </div>

      <section className="oh-ic-network" aria-label="Your delegation network">
        <div className="oh-ic-network-heading"><div><Label>PRESENCE & PARTICIPATION</Label><h3>Your delegation network</h3>
          <p>Open your institutions for Council conversations, constitutional rules and formal decisions.</p></div>
          <button type="button" className="oh-ic-text-link oh-tap-row" onClick={() => navigate("my")}>All {personalRows.length} delegations →</button></div>
        <div className="oh-ic-tile-grid">{featured.length
          ? featured.map((row) => <DelegationTile key={row.institution.id} row={row} Emblem={Emblem}
            gameDate={gameDate} onOpen={onOpenInstitution} unread={isUnread(row)} />)
          : <div className="oh-ic-empty">Your government is not represented in any institutions yet. You can browse the world directory or found a new one.</div>}</div>
      </section>
    </div>}

    {view !== "briefing" && <section className="oh-ic-directory" data-institution-directory={view}
      aria-label={view === "my" ? "My delegations" : "World directory"}>
      <div className="oh-ic-directory-heading"><div><Label>{view === "my" ? "YOUR SEAT AT THE TABLE" : "GLOBAL INSTITUTIONAL REGISTER"}</Label>
        <h3>{view === "my" ? "Your delegations" : "World directory"}</h3>
        <p>{view === "my"
          ? "Membership status, current business and Council access for your government."
          : "Explore the world's institutions and their public standing. Private Council deliberations remain restricted to members."}</p>
      </div><span className="oh-ic-results-count"><strong>{displayed.length}</strong><small>showing</small></span></div>
      <div className="oh-ic-directory-controls">
        <label className="oh-ic-search-box"><span aria-hidden="true">⌕</span>
          <input aria-label="Search institutions" type="search" placeholder="Search institutions..."
            value={institutionQuery} onChange={(event) => onQueryChange(event.target.value)} /></label>
        <label className="oh-ic-kind-filter"><span>Category</span>
          <select aria-label="Filter institution category" value={category} onChange={(event) => setCategory(event.target.value)}>
            <option value="all">All categories</option>
            {kinds.map((item) => <option value={item} key={item}>{nameKind(item)}</option>)}
          </select></label>
        <label className="oh-ic-active-filter"><input type="checkbox" checked={onlyActive}
          onChange={(event) => setOnlyActive(event.target.checked)} />Active agendas only</label>
      </div>
      <div className="oh-ic-register">{displayed.length ? displayed.map((row) => {
        const count = activeInstitutionAgendaCount(row.institution, gameDate);
        return <button key={row.institution.id} className="oh-ic-register-row oh-tap-row" type="button"
          onClick={() => onOpenInstitution(row)}>
          <Emblem institution={row.institution} size={48} />
          <span className="oh-ic-register-name"><strong>{row.institution.name || row.institution.id}</strong>
            <small>{nameKind(row.institution.kind) || "Institution"} · {roleLabel(row)}</small></span>
          <span className="oh-ic-register-activity">{pendingCount(row) && row.member ? pendingCount(row) + " actions due"
            : count ? row.member ? count + " agenda matters" : "Agenda active · public overview"
              : row.member ? "No agenda pending" : "Public overview"}</span>
          <span className="oh-ic-link-arrow" aria-hidden="true">↗</span>
        </button>;
      }) : <div className="oh-ic-empty">{query || category !== "all" || onlyActive
        ? "No institutions match those filters."
        : view === "my" ? "Your government has no recorded institutions or pending membership cases."
          : "No institutions are recorded in this scenario."}</div>}</div>
    </section>}
  </div>;
}
