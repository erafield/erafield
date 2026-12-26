import {Country,CountryContext,useCampaignCountries} from "./InstitutionCountries.jsx";
import InstitutionRoster from "./InstitutionRoster.jsx";
import {groupedMembership,ballotOptions} from "./institutionPresentation.js";
import {institutionEligibleVoters,institutionVetoHolder,institutionVoteWeight} from "../../runtime/institutionalGovernance.js";
import { decisionCounts, decisionText, ruleText, vetoText, percent, procedureNames } from "./institutionVotingGuide.js";
import { FoundingLogo, ReviewButton, InvitationReview } from "./InstitutionFounding.jsx";
import InstitutionAtlas, { AtlasIcon } from "./InstitutionAtlas.jsx";
import { useRuntimeState } from "../../runtime/useRuntimeState.js";
import { resolveCanonicalInstitutionIssue } from "../../runtime/institutionIssueRouting.js";
import InstitutionQueue from "./InstitutionQueue.jsx";
import CouncilOpening from "./CouncilOpening.jsx";
import { useUnseenEventIds } from "./useUnseenEvents.js";
import InstitutionOffice from "./InstitutionOffice.jsx";
import { hasInstitutionOffice } from "../../runtime/institutionCorrespondence.js";
import { isSharedMultiplayerSession } from "../../multiplayer/client/sharedGameBridge.js";
import DisclosureChevron from "./DisclosureChevron.jsx";
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { institutionLogoUrl } from "../../runtime/institutionLogos.js";
import { INSTITUTION_KINDS } from "../../runtime/institutions.js";
import { commitInstitutionLifecycleCommand, ensureInstitutionLifecycleNegotiationChat, institutionLifecycleCasesForPolity } from "../../runtime/institutionLifecycle.js";
import { institutionInvitablePolities, institutionLifecycleConfirmText, institutionMayRequestMembership } from "../../runtime/institutionLifecycleCore.js";
import { collectActiveScenarioPolityKeys } from "../../runtime/scenarioPolities.js";
import { ensureInstitutionalChannel } from "../../runtime/institutionalChannels.js";
import { commitWithVotingRuleBackfill } from "../AI/institutionGovernanceRetry.js";
import {
  buildInstitutionDiplomacyView,
  buildPublicInstitutionDiplomacyView,
  listAllInstitutionDiplomacyViews,
  listInstitutionDiplomacyViews,
} from "../../runtime/institutionalDiplomacyView.js";
import {
  commitInstitutionGovernanceCommand,
  commitInstitutionalPlayerProposal,
  commitInstitutionalPlayerVoteRequest,
} from "../../runtime/institutionalGovernance.js";
import { documentsReadableBy } from "../../runtime/reportDelivery.js";
import { getLibraryState } from "../../runtime/library.js";
import { assertNoTurnRunning } from "../AI/simulationStatus.js";
import { isTouchPrimary } from "../../runtime/mobileUi.js";
import { useIsMobile } from "../../runtime/useIsMobile.js";
import { useBackToClose } from "../../runtime/backToClose.js";
import Markdown, { MarkdownStyleInjector } from "./markdown.jsx";
import { institutionMembershipDisplayLabel } from "./institutionMembershipPresentation.js";
import { compareGameDatesNewestFirst, formatGameDateReadable } from "../../runtime/gameDates.js";
import { confirmDialog } from "../../runtime/uiDialog.js";
import { JSON_URLS } from "../../runtime/assets.js";
import { confirmInstitutionCommand } from "./institutionConsent.js";
import { collectInstitutionVotingAttention } from "../../runtime/institutionVotingAttention.js";
import InstitutionCommandCenter from "./InstitutionCommandCenter.jsx";
import { buildInstitutionCommandBriefing, topicsForInstitution } from "./institutionCommandBriefing.js";
import "./institutionsWorkspace.css";
import "./institutionDetailRedesign.css";
import { sharedRequestsHeld, subscribeSharedGameRole } from "../../multiplayer/client/sharedGameBridge.js";

const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const lower = (value) => clean(value).toLowerCase();
const list = (value) => Array.isArray(value) ? value : [];
const splitList = (value) => [...new Set(String(value ?? "").split(/[\n,;]+/).map(clean).filter(Boolean))];
const humanize = (value) => clean(value).replace(/[-_]+/g, " ");

// What a standing in an institution is called: beside a government's name in
// the invitation picker, and for the status an invitation offers.
const MEMBER_STATUS_LABELS = { member: "Member", observer: "Observer", participant: "Participant", associate: "Associate", candidate: "Candidate" };
// The statuses below full membership an invitation may offer, where the
// charter admits them.
const INVITABLE_LOWER_STATUSES = ["observer", "participant", "associate"];

export const SmallPill = ({children,tone="neutral"}) =>
  <span className="ia-tag" data-tone={tone}>{children}</span>;

// Keep custom campaign logos authoritative. Use a drawn badge only for known seed identities.
function InstitutionMark({institution,mark,size}){
  const key=institution?.badgeKey;
  if(key==="eu"&&institution.id==="european-union"&&mark==="EU")
    return <svg viewBox="0 0 60 40" aria-hidden="true"><rect width="60" height="40" fill="#153f91"/>
      {Array.from({length:12},(_,i)=><path key={i} transform={`translate(${30+13*Math.cos(i*Math.PI/6)} ${20+13*Math.sin(i*Math.PI/6)})`}
        fill="#ffd151" d="M0 -2.35 .53 -.71 2.26 -.71 .87 .32 1.4 1.98 0 .96 -1.4 1.98 -.87 .32 -2.26 -.71 -.53 -.71Z"/>)}</svg>;
  if(key==="nato"&&institution.id==="nato"&&mark==="NATO")
    return <svg viewBox="0 0 60 40" aria-hidden="true"><rect width="60" height="40" fill="#164078"/>
      <g transform="translate(30 20)" stroke="#eff4ee" fill="none"><circle r="11"/>
        {[0,90,180,270].map(a=><g key={a} transform={`rotate(${a})`}><path d="M-3 -3 0 -16 3 -3 M0 -17V-20"/><path d="M0 0V-16L-3 -3Z" fill="#eff4ee"/></g>)}</g></svg>;
  if(key==="un"&&institution.id==="un"&&mark==="UN")
    return <svg viewBox="0 0 60 40" aria-hidden="true"><rect width="60" height="40" fill="#478ec4"/>
      <g stroke="#f4f4ee" fill="none"><circle cx="30" cy="18" r="11"/><ellipse cx="30" cy="18" rx="5" ry="11"/>
        <path d="M19 18H41 M21 12H39 M21 24H39 M14 13Q10 30 33 35M46 13Q50 30 27 35" strokeWidth="1.5"/></g></svg>;
  return <span style={{fontSize:Math.min(11,size*1.1/Math.max(1,mark.length)),fontWeight:800}}>{mark||"IN"}</span>;
}

export const Emblem = ({ institution, size = 42 }) => {
  const url = institutionLogoUrl(institution);
  const [failedUrl, setFailedUrl] = useState("");
  const failed = Boolean(url) && failedUrl === url;
  const raw = clean(institution?.shortName || institution?.name || institution?.id || "IN");
  const mark = raw.length <= 6 ? raw.toUpperCase() : raw.split(/\s+/).filter(Boolean).map((word) => word[0]).join("").slice(0, 5).toUpperCase();
  return <div className="ef-ia-emblem" style={{ width: size, height: size, flex: "0 0 auto", borderRadius: 11, display: "grid", placeItems: "center", overflow: "hidden", padding: url && !failed ? 4 : 0, background: "var(--oh-grey-raised)", border: "1px solid var(--oh-grey-border)" }} title={institution?.name || institution?.id || "Institution"}>
    {url && !failed ? <img key={url} src={url} alt="" aria-hidden="true" onError={() => setFailedUrl(url)} style={{ width: "100%", height: "100%", objectFit: "contain", borderRadius: 7 }} /> : <InstitutionMark institution={institution} mark={mark} size={size}/>}
  </div>;
};

const sortRows = (rows) => [...rows].sort((a, b) => (
  Number(b.playerPendingBallotCount || 0) - Number(a.playerPendingBallotCount || 0)
  || Number(b.playerPendingAmendmentReviewCount || 0) - Number(a.playerPendingAmendmentReviewCount || 0)
  || Number(b.openBallotCount || 0) - Number(a.openBallotCount || 0)
  || Number(b.activeProposalCount || 0) - Number(a.activeProposalCount || 0)
  || clean(a.institution?.name || a.institution?.id).localeCompare(clean(b.institution?.name || b.institution?.id))
));

const documentTouchesInstitution = (report, institution) => {
  const members = new Set(list(institution?.members).map((entry) => lower(entry?.polity)).filter(Boolean));
  members.add(lower(institution?.name));
  members.add(lower(institution?.shortName));
  const names = [report?.from, ...(report?.visibleTo || []), ...Object.keys(report?.receivedFrom || {}), ...Object.values(report?.receivedFrom || {})].map(lower).filter(Boolean);
  return names.some((name) => members.has(name));
};


const Facts = ({ view }) => {
  const rule = view?.charterView?.defaultRule?.label || "unspecified";
  const items = [
    ["Members",groupedMembership(view?.members)],
    ["Your role", view?.member ? institutionMembershipDisplayLabel(view.member) : "not a member"],
    ["Decision rule", rule],
  ];
  return <div className="oh-ic-dossier-facts">
    {items.map(([label,value],index)=><span key={label} title={label+" · "+value}>
      {value}
    </span>)}
  </div>;
};


const InstitutionEmpty = ({ title, description,action }) => <div className="ia-card ia-stack" role="status">
  <h3>{title}</h3><p>{description}</p>{action}
</div>;
const ballotTone = (choice) => {
  const key = lower(choice);
  if (key === "yes") return "good";
  if (key === "no" || key === "veto") return "bad";
  return "neutral";
};

function VoteGuide({rule,eligible,canVeto=false,outcome=null}){
  if (!rule || rule.type==="unspecified") return null;
  const hasVeto=rule.vetoPolities?.length||rule.vetoRoles?.length;
  return <div className="ef-iv-guide" data-institution-vote-guide="true">
    <strong>{outcome?"How this was decided":"How this vote works"}</strong>
    {outcome&&<div>{decisionText(rule,outcome)}</div>}
    <div>{ruleText(rule)}</div>
    {Number.isFinite(rule.quorum)&&<div><strong>Minimum attendance</strong>{" "}
      <span data-no-translate>{eligible?Math.ceil(eligible*rule.quorum)+" / "+eligible:percent(rule.quorum)}</span>{" "}
      <span>Abstentions count towards attendance.</span></div>}
    {hasVeto>0&&outcome?.status!=="vetoed"&&<div>{canVeto&&<strong>You hold a veto. </strong>}{vetoText(rule)}</div>}
  </div>;
}

const DecisionCard = ({ proposal, playerCountry, onDiscuss }) => {
  const [positionsOpen, setPositionsOpen] = useState(false);
  const ballots = list(proposal?.closedBallots);
  const tally = decisionCounts(proposal.outcome,ballots);
  const statusGood = ["passed", "implementation"].includes(proposal.status);
  const meta = [formatGameDateReadable(proposal.lastUpdatedDate)||proposal.lastUpdatedDate, proposal.ruleLabel, proposal.ballotsRecorded ? `${proposal.ballotsRecorded} ballots recorded` : ""].filter(Boolean);

  return <div className="oh-ic-ledger-entry ia-stack" data-institution-decision-card="formal">
    <div>
      <div>
        <div className="ia-label">Formal decision</div>
        <h3 data-no-translate>{proposal.title}</h3>
        {meta.length > 0 && <div>{meta.join(" · ")}</div>}
      </div>
      <SmallPill tone={statusGood ? "good" : "bad"}>{proposal.status}</SmallPill>
    </div>

    {proposal.summary && <div>{proposal.summary}</div>}
    <div className="ia-card ia-stack">
      <div className="ia-bar" aria-hidden="true">
        {Object.entries(tally).filter(([,n])=>n>0).map(([k,n])=><i key={k} data-choice={k} style={{flex:n}}/>)}
      </div>
    <div className="ia-row" data-institution-decision-tally="true">
      {[["yes", "For"], ["no", "Against"], ["abstain", "Abstain"], ["veto", "Veto"]].filter(([choice]) => choice !== "veto" || tally.veto > 0).map(([choice, label]) => <div key={choice}>
        <div>{tally[choice]}</div>
        <div>{label}</div>
      </div>)}
    </div>
    <VoteGuide rule={proposal.decisionRule} eligible={proposal.eligibleVoters} outcome={proposal.outcome}/>
    {proposal.outcome?.reason && proposal.outcome.reason !== proposal.summary && !/^[a-z-]+$/.test(proposal.outcome.reason) && <p>{proposal.outcome.reason}</p>}
    </div>
    {proposal.playerBallot&&<div className="ia-row"><Country polity={playerCountry} compact/><strong>You voted {proposal.playerBallot.choice}</strong></div>}
    {ballots.length > 0 && <div>
      <button className="ia-row" type="button" onClick={() => setPositionsOpen((open) => !open)} aria-expanded={positionsOpen} data-institution-recorded-positions-toggle="true">        <span>{positionsOpen ? "Hide" : "View"} recorded member positions</span>
        <SmallPill tone="neutral">{ballots.length}</SmallPill>
        <DisclosureChevron direction={positionsOpen?"up":"down"}/>
      </button>

      {positionsOpen && <div data-institution-recorded-positions="expanded">
        {ballots.map((ballot, index) => <div key={`${ballot.polity || "ballot"}-${index}`}>
          <div>
            <Country polity={ballot.polity}/>
            <SmallPill tone={ballotTone(ballot.choice)}>{ballot.choice}</SmallPill>
          </div>
          {ballot.government && <div>{ballot.government}</div>}
          <div>{ballot.reason || "No recorded public rationale."}</div>
          {ballot.date && <div>{(formatGameDateReadable(ballot.date) || ballot.date)}</div>}
        </div>)}
      </div>}
    </div>}
    {onDiscuss&&<button type="button" onClick={onDiscuss}>Read Council discussion →</button>}
  </div>;
};

const ProposalCard = ({ proposal, view, busy, onVote, onSubmit, onAmend, onResolveAmendment, onRequestAmendmentDecision }) => {
  const [amendText, setAmendText] = useState("");
  const [voteComment, setVoteComment] = useState("");
  const [choice,choose]=useState(null);
  const options=ballotOptions(proposal);
  const pendingChoice=options.find(([id])=>id===choice);
  const needsVote = proposal.status === "voting" && proposal.playerEligible && !proposal.playerBallot;
  const statusTone = needsVote ? "live" : ["passed", "implementation"].includes(proposal.status) ? "good" : ["failed", "vetoed"].includes(proposal.status) ? "bad" : "neutral";
  return <section className="oh-ic-proposal-card ia-stack" data-institution-proposal-card={proposal.id}>
    <div className="ia-row">
      <h2 data-no-translate>{proposal.title}</h2><SmallPill tone={statusTone}>{proposal.status}</SmallPill>
    </div>
    <div className="ia-row">
      {proposal.createdBy&&<Country polity={proposal.createdBy}/>}
      {proposal.status==="voting"&&<span>{proposal.ballotsRecorded} / {proposal.eligibleVoters} ballots</span>}
    </div>
    {proposal.summary&&<p data-no-translate>{proposal.summary}</p>}
    {proposal.status==="voting"&&<div className="ia-card ia-stack">
      {needsVote&&<strong className="ia-label">Your vote</strong>}
      <VoteGuide rule={proposal.decisionRule} eligible={proposal.eligibleVoters} canVeto={proposal.playerCanVeto}/>
      {proposal.playerBallot&&<strong>You voted {proposal.playerBallot.choice}</strong>}
      {needsVote&&<div className="ia-row">
        {pendingChoice?<><strong>{pendingChoice[1]}</strong>
          <button type="button" disabled={busy} onClick={()=>choose(null)}>Cancel</button>
          <button className="ef-ia-primary" type="button" disabled={busy} onClick={async()=>{
            const saved=await onVote(proposal.id,choice);
            if(saved)choose(null);
          }}>Confirm vote</button></>:options.map(([id,label])=>
          <button key={id} type="button" disabled={busy} onClick={()=>choose(id)}>{label}</button>)}
      </div>}
    </div>}
    {proposal.playerCanSubmitForVote && view?.canParticipate && <div className="ia-stack" data-institution-call-vote="true">
      <input value={voteComment} onChange={(e) => setVoteComment(e.target.value)} placeholder="Closing comment before the vote (optional)" maxLength={1200} />
      <button className="oh-tap-row" disabled={busy} onClick={async () => { const ok = await onSubmit(proposal.id, voteComment.trim()); if (ok) setVoteComment(""); }}>Call vote</button>    </div>}
    {proposal.unresolvedAmendments > 0 && view?.canParticipate && <div data-institution-vote-blocked-amendments="true">
      Vote is waiting on {proposal.unresolvedAmendments} unresolved amendment{proposal.unresolvedAmendments === 1 ? "" : "s"}. The proposal sponsor must accept or reject each amendment, or its proposer may withdraw it.
    </div>}
    {proposal.amendmentItems?.length ? <div>
      {proposal.amendmentItems.map((amendment) => <div className="ia-card ia-stack" key={amendment.id}>
        <div>{amendment.text}</div>
        <div><SmallPill tone={amendment.status === "accepted" ? "good" : amendment.status === "rejected" ? "bad" : "neutral"}>{amendment.status}</SmallPill><span>{amendment.proposedBy ? `by ${amendment.proposedBy}` : ""}</span></div>
        {amendment.status === "proposed" && (amendment.playerCanResolve || amendment.playerCanWithdraw || view?.canParticipate) && <div>
          {amendment.playerCanResolve && ["accepted", "rejected"].map((status) => <button className="oh-tap-row" key={status} disabled={busy} onClick={() => onResolveAmendment(proposal.id, amendment.id, status)}>{status === "accepted" ? "Accept" : "Reject"}</button>)}
          {!amendment.playerCanResolve && view?.canParticipate && <button data-institution-request-amendment-decision="true" className="oh-tap-row" disabled={busy} onClick={() => onRequestAmendmentDecision(proposal, amendment)}>Ask sponsor to decide</button>}
          {amendment.playerCanWithdraw && <button className="oh-tap-row" disabled={busy} onClick={() => onResolveAmendment(proposal.id, amendment.id, "withdrawn")}>Withdraw</button>}        </div>}
      </div>)}
    </div> : null}
    {proposal.playerCanAmend && view?.canParticipate && <div>
      <input value={amendText} onChange={(e) => setAmendText(e.target.value)} placeholder="Propose amendment…" maxLength={4000} />
      <button disabled={busy || !amendText.trim()} onClick={async () => { const result = await onAmend(proposal.id, amendText.trim()); if (result) setAmendText(""); }}>Propose amendment</button>    </div>}
  </section>;
};



const LifecycleCaseCard = ({ entry, institutionName = "", canRespond = false, canOpenNegotiation = false, canRetract = false, canCancelApplication = false, busy = false, opening = false, onRespond = null, onOpenNegotiation = null, onRetract = null, onCancelApplication = null }) => {
  const kind = humanize(entry?.kind || "membership case");
  const status = humanize(entry?.status || "pending");
  const tone = ["accepted", "resolved"].includes(lower(entry?.status)) ? "good"
    : ["rejected", "expired"].includes(lower(entry?.status)) ? "bad"
      : ["pending", "pending-approval", "negotiating"].includes(lower(entry?.status)) ? "live" : "neutral";
  return <div className="oh-ic-lifecycle-case ia-card ia-stack" data-institution-lifecycle-case={clean(entry?.id)}>
    <div className="ia-row">
      <strong>{kind}</strong>
      <SmallPill tone={tone}>{status}</SmallPill>
    </div>
    <div>
      {entry?.polity?<><Country polity={entry.polity}/> {humanize(entry.requestedStatus)}</>:institutionName}
      {entry?.initiatedBy&&<div className="ia-row"><span>From</span><Country polity={entry.initiatedBy}/></div>}
      {entry?.effectiveDate ? ` · effective ${(formatGameDateReadable(entry.effectiveDate) || entry.effectiveDate)}` : ""}
    </div>
    {entry?.reason && <div>{entry.reason}</div>}
    {entry?.terms && <div>Terms: {entry.terms}</div>}
    {canOpenNegotiation && <div className="ia-row" data-foreign-lifecycle-negotiation-controls="true">
      <button className="oh-tap-row" disabled={busy} onClick={() => onOpenNegotiation?.()}>{opening ? "Opening…" : "Open negotiation →"}</button>    </div>}
    {canCancelApplication && !canRetract && <div className="ia-row" data-player-application-cancel-controls="true">
      <button className="oh-tap-row" disabled={busy} onClick={() => onCancelApplication?.()}>Withdraw application</button>
    </div>}
    {canRespond && <div className="ia-row" data-player-lifecycle-response-controls="true">
      <button className="oh-tap-row" disabled={busy} onClick={() => onRespond?.("accept")}>Accept</button>
      <button className="oh-tap-row" disabled={busy} onClick={() => onRespond?.("seek-observer")}>Seek observer status</button>
      <button className="oh-tap-row" disabled={busy} onClick={() => onRespond?.("delay")}>Decide later</button>
      <button className="oh-tap-row" disabled={busy} onClick={() => onRespond?.("reject")}>Reject</button>    </div>}
    {canRetract && <div className="ia-row" data-player-lifecycle-retract-controls="true">
      <button className="oh-tap-row" disabled={busy} onClick={() => onRetract?.()}>Retract</button>
    </div>}
  </div>;
};

const LifecycleRuleRow = ({ label, rule }) => <div>
  <div>
    <div>{label}</div>
    {rule?.note && <div data-no-translate>{rule.note}</div>}
  </div>
  <SmallPill tone="neutral">{procedureNames[rule?.mode] || humanize(rule?.mode || "approval")}</SmallPill>
  {Number(rule?.noticeDays) > 0 && <span>{rule.noticeDays}d notice</span>}
</div>;

// allowUnlisted: Enter takes the typed name as written when no polity in the
// list matches it (the scenario editor, where an author may name one on purpose).
// notes: { [lower-case polity]: text } shown beside a name in the list, and
// the names that carry one come first while nothing is typed. The invitation
// picker marks an observer that way: the list shows eight names of some two
// hundred, and the governments already at the table are the likeliest guests.
export const PolityMultiPicker = ({ value = "", onChange, polities = [], label = "Select governments", multiple = true, allowUnlisted = false, notes = null, maxSelected = Infinity }) => {
  const country=React.useContext(CountryContext);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const selected = useMemo(() => multiple ? splitList(value) : [clean(value)].filter(Boolean), [value, multiple]);
  const selectedKeys = useMemo(() => new Set(selected.map(lower)), [selected]);
  const normalizedQuery = lower(query);
  const matches = useMemo(() => polities
    .filter((polity) => !selectedKeys.has(lower(polity)))
    .filter((polity) => !normalizedQuery || (country?.(polity)?.search||[lower(polity)]).some(name=>name.includes(normalizedQuery)))
    .sort((a, b) => {
      const aStarts = normalizedQuery && lower(a).startsWith(normalizedQuery) ? 0 : 1;
      const bStarts = normalizedQuery && lower(b).startsWith(normalizedQuery) ? 0 : 1;
      const aNoted = !normalizedQuery && notes?.[lower(a)] ? 0 : 1;
      const bNoted = !normalizedQuery && notes?.[lower(b)] ? 0 : 1;
      return aStarts - bStarts || aNoted - bNoted || clean(a).localeCompare(clean(b));
    })
    .slice(0, 8), [polities, selectedKeys, normalizedQuery, notes,country]);

  const commitSelected = (next) => onChange?.(multiple ? next.join("; ") : clean(next[0] || ""));
  const choose = (polity) => {
    const exact = clean(polity);
    if (!exact || (multiple && selected.length >= maxSelected) || selectedKeys.has(lower(exact))) return;
    commitSelected(multiple ? [...selected, exact] : [exact]);
    setQuery("");
    setOpen(multiple);
  };
  const blurTimerRef = useRef(0);
  useEffect(() => () => clearTimeout(blurTimerRef.current), []);
  const remove = (polity) => commitSelected(selected.filter((entry) => lower(entry) !== lower(polity)));
  const chooseFirst = () => {
    const exact = polities.find((polity) => lower(polity) === normalizedQuery);
    const candidate = exact || matches[0] || (allowUnlisted ? query : "");
    if (candidate) choose(candidate);
  };

  return <div data-polity-multi-picker="true" style={country?undefined:{ position: "relative" }}>
    <div data-picker-field="" style={country?undefined:{ display: "flex", flexWrap: "wrap", gap: ".3rem", minHeight: "2.15rem", alignItems: "center", border: "1px solid var(--oh-grey-border)", borderRadius: 8, background: "var(--oh-grey-raised)", padding: ".28rem .36rem" }}>
      {selected.map((polity) => <span key={polity} data-selected-polity={polity} style={country?undefined:{ display: "inline-flex", alignItems: "center", gap: ".28rem", maxWidth: "15rem", border: "1px solid var(--oh-grey-border)", borderRadius: 999, background: "var(--oh-grey-raised)", color: "var(--oh-grey-text)", padding: ".22rem .38rem .22rem .46rem", fontSize: ".6rem", fontWeight: 720 }}>
        {country?<Country polity={polity}/>:<span>{polity}</span>}
        <button className="oh-tap" type="button" aria-label={`Remove ${polity}`} onClick={() => remove(polity)} style={country?undefined:{ border: 0, background: "transparent", color: "var(--oh-grey-muted)", padding: 0, cursor: "pointer", fontSize: ".7rem", lineHeight: 1 }}>×</button>
      </span>)}
      <input aria-label={label}
        value={query}
        onChange={(event) => { setQuery(event.target.value); setOpen(true); }}
        onFocus={() => { clearTimeout(blurTimerRef.current); setOpen(true); }}
        onBlur={() => {
          clearTimeout(blurTimerRef.current);
          blurTimerRef.current = window.setTimeout(() => setOpen(false), 120);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter") { event.preventDefault(); chooseFirst(); }
          if (event.key === "Escape") setOpen(false);
          if (event.key === "Backspace" && !query && selected.length) remove(selected[selected.length - 1]);
        }}
        placeholder={selected.length ? (multiple ? "Add another government…" : "Change government…") : label}
        style={country?undefined:{ flex: "1 1 12rem", minWidth: "9rem", border: 0, outline: 0, background: "transparent", color: "var(--oh-grey-text)", padding: ".2rem .22rem", fontSize: ".64rem" }}
      />
    </div>
    {open && matches.length > 0 && <div data-polity-picker-results="true" style={country?undefined:{ position: "absolute", zIndex: 30, left: 0, right: 0, top: "calc(100% + .28rem)", maxHeight: "12.5rem", overflowY: "auto", border: "1px solid var(--oh-grey-border)", borderRadius: 9, background: "var(--oh-grey-surface)", boxShadow: "0 12px 30px rgba(0,0,0,.35)", padding: ".28rem" }}>
      {matches.map((polity) => <button className="oh-tap-row" key={polity} type="button" onMouseDown={(event) => event.preventDefault()} onClick={() => choose(polity)}
        style={country?undefined:{background:"var(--oh-grey-surface)",color:"var(--oh-grey-text)",display:"flex",alignItems:"center",width:"100%",padding:".6rem",border:0,textAlign:"left",overflowWrap:"anywhere",cursor:"pointer"}}>
        {country?<Country polity={polity}/>:<span>{polity}</span>}
        {notes?.[lower(polity)] && <span data-polity-picker-note="true" style={country?undefined:{ marginLeft: "auto", flex: "0 0 auto", border: "1px solid var(--oh-grey-border)", borderRadius: 999, color: "var(--oh-grey-muted)", padding: ".08rem .4rem", fontSize: ".6rem", fontWeight: 720 }}>{notes[lower(polity)]}</span>}
      </button>)}
    </div>}
    {open && query && matches.length === 0 && <div role="status" style={country?undefined:{ position: "absolute", zIndex: 30, left: 0, right: 0, top: "calc(100% + .28rem)", border: "1px solid var(--oh-grey-border)", borderRadius: 9, background: "var(--oh-grey-surface)", color: "var(--oh-grey-muted)", padding: ".55rem .6rem", fontSize: ".6rem" }}>{allowUnlisted ? `No polity in this scenario matches “${query}”. Press Enter to add it as written.` : <>No country matches “{query}”.</>}</div>}
  </div>;
};

const FoundInstitutionForm = ({ playerCountry, playerFlag, value, onChange, onCancel, onSubmit, busy, polities = [] }) => {
  const [advanced, setAdvanced] = useState(false);
  const [review, setReview] = useState(false);
  const [uploading, setUploading] = useState(false);
  const set = (key, next) => onChange({ ...value, [key]: next });
  // One column on a phone, where two left each field a few letters wide.
  const isMobile = useIsMobile();

  if (review) return <InvitationReview value={value} invitees={splitList(value.invitees)} busy={busy} onSubmit={onSubmit} onEdit={()=>setReview(false)}/>;

  return <div data-institution-founding-wizard="true">
    <div>      <div>
        <h2>Found an institution</h2>
        <div>Each invited government decides whether to join.</div>
      </div>

      <div className="ef-ia-constitution" data-mobile={isMobile || undefined}>
        <label>Name<input autoFocus={!isTouchPrimary()} value={value.name} onChange={(e) => set("name", e.target.value)} placeholder="Baltic Union" maxLength={160} /></label>
        <label>Type<select value={value.kind} onChange={(e) => set("kind", e.target.value)}>{INSTITUTION_KINDS.map((kind) => <option key={kind} value={kind}>{humanize(kind)}</option>)}</select></label>
          <label>Short name<input value={value.shortName} onChange={(e) => set("shortName", e.target.value)} placeholder="BU" maxLength={24} /></label>
        <FoundingLogo value={value.logoUrl} onChange={onChange} pending={uploading} setPending={setUploading}/>
        <label>Purpose<textarea value={value.purpose} onChange={(e) => set("purpose", e.target.value)} placeholder="What is this institution for?" rows={3} maxLength={1600} /></label>
          <label>Decision rule<select value={value.votingRule} onChange={(e) => set("votingRule", e.target.value)}><option value="simple-majority">Simple majority</option><option value="qualified-majority">Qualified majority</option><option value="unanimity">Unanimity</option><option value="consensus">Consensus</option></select></label>
          <label>Accession<select value={value.accessionMode} onChange={(e) => set("accessionMode", e.target.value)}><option value="approval">Member vote required</option><option value="direct">Direct after acceptance</option></select></label>
          <label>Minimum founding members<input type="number" min="1" max="64" value={value.minimumFoundingMembers} onChange={(e) => set("minimumFoundingMembers", e.target.value)} /></label>
        <div><button className="oh-tap-row" type="button" onClick={() => setAdvanced((open) => !open)}>{advanced ? "Hide advanced settings" : "Advanced settings"}</button></div>
        <div className="ef-ia-invites"><strong>{playerFlag} {playerCountry}</strong>Invite founding governments<div><PolityMultiPicker maxSelected={24} value={value.invitees} onChange={(next) => set("invitees", next)} polities={polities} label="Search governments…" /></div></div>

        {advanced && <>
          <div><div>Political identity</div></div>

          <label>Political character<input value={value.politicalCharacter} onChange={(e) => set("politicalCharacter", e.target.value)} placeholder="Regional political and security integration" maxLength={500} /></label>
          <label>Geographic scope<input value={value.geographicScope} onChange={(e) => set("geographicScope", e.target.value)} placeholder="Baltic States" maxLength={800} /></label>
          <label>Primary threats<input value={value.primaryThreatModel} onChange={(e) => set("primaryThreatModel", e.target.value)} placeholder="Optional" maxLength={800} /></label>


          <div>
            <div>Membership rules</div>
            <div>These rules apply to every member.</div>
          </div>

          <label>Observer status<select value={value.allowObserver ? "yes" : "no"} onChange={(e) => set("allowObserver", e.target.value === "yes")}><option value="yes">Allowed</option><option value="no">Not allowed</option></select></label>
          <label>Withdrawal<select value={value.withdrawalMode} onChange={(e) => set("withdrawalMode", e.target.value)}><option value="unilateral">Unilateral</option><option value="notice">Notice required</option><option value="approval">Institution approval required</option><option value="not-permitted">Not permitted</option></select></label>
          <label>Withdrawal notice<input type="number" min="0" max="3650" disabled={value.withdrawalMode !== "notice"} value={value.withdrawalNoticeDays} onChange={(e) => set("withdrawalNoticeDays", e.target.value)} /></label>
          <label>Expulsion<select value={value.expulsionMode} onChange={(e) => set("expulsionMode", e.target.value)}><option value="approval">Formal vote permitted</option><option value="not-permitted">Not permitted</option></select></label>
          <label>Dissolution<select value={value.dissolutionMode} onChange={(e) => set("dissolutionMode", e.target.value)}><option value="approval">Formal vote permitted</option><option value="not-permitted">Not permitted</option></select></label>
          <label>Founding charter note<textarea value={value.charterNote} onChange={(e) => set("charterNote", e.target.value)} placeholder="Optional public founding principles or special terms" rows={2} maxLength={1200} /></label>
        </>}      </div>

      <div>
        <span>{advanced ? "" : "Review the charter before sending invitations."}</span>
        <div>
          <button className="oh-tap-row" type="button" disabled={busy} onClick={onCancel}>Cancel</button>
          <ReviewButton invitees={splitList(value.invitees).length} disabled={busy || uploading || !clean(value.name) || !Number.isInteger(+value.minimumFoundingMembers) || +value.minimumFoundingMembers<1 || +value.minimumFoundingMembers>64} review={()=>setReview(true)}/>
        </div>      </div>
    </div>
  </div>;
};

export default function InstitutionsWorkspace({ onClose, playerFlag, panelOpen = true, world = {}, playerCountry = "", gameDate = "", chats = [], unreadIds = new Set(), onAdoptResult, onOpenCouncil, onOpenLifecycleChat, onRequestCouncilTurn, councilAutomation = [], onCouncilVisibleChange, renderCouncil, focusRequest = null }) {
  const countries=useCampaignCountries(world,panelOpen);
  const [memberPage,setMemberPage]=useState("roster");
  const contentRef=useRef(null);
  const threadRef=useRef(null);
  const [expanded,setExpanded] = useState(false);
  const eventHistory = useRuntimeState("events");
  const [homeView, setHomeView] = useState("briefing");
  const [institutionQuery, setInstitutionQuery] = useState("");
  const [selectedId, setSelectedId] = useState("");
  const [section, setSection] = useState("overview");
  const [selectedIssue, setSelectedIssue] = useState(null);
  const unseen = useUnseenEventIds();
  const compact = useIsMobile();
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  // In a shared game, business asked while a round is resolved waits for the
  // round (host/requestWaits.js): said while the button waits, so nobody takes
  // the wait for a failure and does it twice.
  const heldRequests = useSyncExternalStore(subscribeSharedGameRole, sharedRequestsHeld, sharedRequestsHeld);
  const waitsForRound = Boolean(busy) && heldRequests.includes("institution");
  const roundNote = waitsForRound ? <div data-institution-waits-for-round="true" className="ia-card">{"The host does this as soon as the round being resolved has landed."}</div> : null;
  const [tabling, setTabling] = useState(false);
  const [proposalTitle, setProposalTitle] = useState("");
  const [proposalSummary, setProposalSummary] = useState("");
  const [foundingOpen, setFoundingOpen] = useState(false);
  // On a phone, Back leaves the founding form, then goes from an institution
  // back to the list (runtime/backToClose.js). Only while the diplomacy panel
  // shows: closed, it keeps this workspace, and what it had open, mounted.
  useBackToClose(panelOpen && Boolean(selectedId), () => {
    if(section==="members"&&memberPage!=="roster")setMemberPage("roster");
    else if(section==="documents")setSection("charter");
    else {setSelectedId(""); setError("");}
  });
  useBackToClose(panelOpen && foundingOpen, () => setFoundingOpen(false));
  const [founding, setFounding] = useState({
    name: "", shortName: "", kind: "security_alliance", purpose: "", politicalCharacter: "",
    geographicScope: "", primaryThreatModel: "", votingRule: "simple-majority",
    minimumFoundingMembers: "2", accessionMode: "approval", allowObserver: true,
    withdrawalMode: "unilateral", withdrawalNoticeDays: "0", expulsionMode: "approval", dissolutionMode: "approval",
    invitees: "", charterNote: "",
  });
  const [inviteTarget, chooseInvitee] = useState("");
  const [inviteStatus, setInviteStatus] = useState("member");
  const [inviteReason, setInviteReason] = useState("");
  const setInviteTarget=next=>{chooseInvitee(next);setInviteReason("");};
  const [applicationReason, setApplicationReason] = useState("");
  const [lifecycleReason, setLifecycleReason] = useState("");
  const [discipline,setDiscipline]=useState(null);
  useLayoutEffect(() => {
    setTabling(false); setProposalTitle(""); setProposalSummary(""); setInviteTarget(""); setInviteStatus("member");
    setInviteReason(""); setApplicationReason(""); setLifecycleReason(""); setDiscipline(null); setMemberPage("roster");
  }, [selectedId,playerCountry]);
  useLayoutEffect(()=>{
    if(contentRef.current)contentRef.current.scrollTop=0;
  },[selectedId,section,memberPage,selectedIssue?.issueRef]);
  useEffect(() => {
    const institutionId = clean(focusRequest?.institutionId);
    if (!institutionId) return;
    setFoundingOpen(false);
    setSelectedId(institutionId);
    const requestedSection = clean(focusRequest?.section);
    if(requestedSection==="members")setMemberPage("roster");
    if(focusRequest?.discussionOnly){
      setTabling(false);
      setSelectedIssue({institutionId,discussionOnly:true});
    }else if(focusRequest?.issueRef){
      setTabling(false);
      setSelectedIssue({institutionId,issueRef:focusRequest.issueRef});
    }else if(requestedSection==="agenda")setSelectedIssue(null);
    if(requestedSection)setSection(requestedSection);
    setError("");
  }, [focusRequest?.institutionId, focusRequest?.section, focusRequest?.issueRef, focusRequest?.discussionOnly, focusRequest?.nonce]);

  const memberRows = useMemo(() => sortRows(listInstitutionDiplomacyViews(world, playerCountry)), [world, playerCountry]);
  const allRows = useMemo(() => listAllInstitutionDiplomacyViews(world, playerCountry), [world, playerCountry]);
  const votingAttention = useMemo(() => collectInstitutionVotingAttention({
    world, playerCountry, memberRows,
  }), [world, playerCountry, memberRows]);
  const playerLifecycleCases = useMemo(() => institutionLifecycleCasesForPolity(world, playerCountry, { pendingOnly: true }), [world, playerCountry]);
  const pendingInstitutionIds = useMemo(() => new Set(playerLifecycleCases.map((entry) => clean(entry?.institution?.id)).filter(Boolean)), [playerLifecycleCases]);
  const personalRows = useMemo(() => sortRows([
    ...memberRows,
    ...allRows.filter((row) => !row.member && pendingInstitutionIds.has(clean(row?.institution?.id))),
  ].filter((row, index, rows) => rows.findIndex((candidate) => clean(candidate?.institution?.id) === clean(row?.institution?.id)) === index)), [memberRows, allRows, pendingInstitutionIds]);
  // Public pulse comes only from sanitized public institution views.
  // Council messages and source-specific private reasons never enter this model.
  const commandBriefing = useMemo(() => buildInstitutionCommandBriefing({
    allRows, memberRows, votingAttention, pendingLifecycleCases: playerLifecycleCases, playerCountry, gameDate, unseen,
  }), [allRows, memberRows, votingAttention, playerLifecycleCases, playerCountry, gameDate, unseen]);
  const sourceFor = item => {
    const ref = item?.sourceRef;
    if (!ref || (ref.startsWith("event:") && unseen?.has(ref.slice(6)))) return null;
    return resolveCanonicalInstitutionIssue({world, events:eventHistory, date:gameDate, issueRef:ref, recentDays:90});
  };
  const allPolities = useMemo(() => collectActiveScenarioPolityKeys(world).filter((name) => lower(name) !== lower(playerCountry)), [world, playerCountry]);
  const channelByInstitution = useMemo(() => new Map(list(chats)
    .filter((chat) => chat?.institutionId && !(chat?.lifecycleInstitutionId && list(chat?.lifecycleCaseIds).length))
    .map((chat) => [clean(chat.institutionId), chat])), [chats]);
  const selectedRow = (selectedId ? allRows.find((row) => clean(row?.institution?.id) === clean(selectedId)) : null) || null;
  const selectedView = useMemo(() => {
    if (!selectedRow?.institution?.id) return null;
    return selectedRow.member
      ? buildInstitutionDiplomacyView({ world, institutionId: selectedRow.institution.id, playerCountry })
      : buildPublicInstitutionDiplomacyView({ world, institutionId: selectedRow.institution.id, playerCountry });
  }, [world, playerCountry, selectedRow?.institution?.id, selectedRow?.member]);
  const consentScope=useMemo(()=>panelOpen&&selectedView?.institution?.id?{institution:selectedView.institution,playerCountry,gameDate}:null,[panelOpen,selectedView,playerCountry,gameDate]);
  const liveConsentScope=useRef(null), pendingConsent=useRef(false);
  useLayoutEffect(()=>{liveConsentScope.current=consentScope;return()=>{liveConsentScope.current=null;};},[consentScope]);
  const selectedChannel = selectedView?.institution?.id
    ? channelByInstitution.get(clean(selectedView.institution.id)) || null
    : null;
  const selectedPendingActions = list(selectedView?.activeProposals).filter(p=>
    (p.status==="voting"&&p.playerEligible&&!p.playerBallot)||p.amendmentItems?.some(a=>a.status==="proposed"&&a.playerCanResolve)).length;
  const openVotingAttention = (entry) => {
    if (!entry?.institutionId || !["agenda", "decisions"].includes(entry.destination)) return;
    setSelectedId(entry.institutionId);
    setSelectedIssue({institutionId:entry.institutionId, issueRef:"proposal:"+entry.proposalId});
    setSection(entry.destination==="agenda"?"council":entry.destination);
    setError("");
  };
  const selectedLifecycleCases = useMemo(() => {
    const cases = Object.values(selectedView?.institution?.lifecycleCases || {});
    if (selectedRow?.member) return cases;
    // Public records omit pending cases. Only use the player's own invitation/application projection.
    return playerLifecycleCases.filter(row=>row.institution.id===selectedId)
      .map(row=>row.case).filter(entry=>entry&&(lower(entry.polity)===lower(playerCountry)||lower(entry.initiatedBy)===lower(playerCountry)));
  }, [selectedView?.institution?.lifecycleCases,selectedId,selectedRow?.member,playerCountry,playerLifecycleCases]);
  const selectedPendingLifecycle = selectedLifecycleCases.filter((entry) => ["pending", "negotiating", "pending-approval"].includes(lower(entry?.status)));
  // Who may be invited to the status on offer: every government not
  // represented, and every one represented below it, marked with the status it
  // holds now. The list used to leave out everyone in `members`, and an
  // observer is in `members`, so an observer could never be invited to become
  // a member (issue 849).
  const inviteCandidates = useMemo(
    () => institutionInvitablePolities(selectedRow?.institution, allPolities, inviteStatus),
    [selectedRow?.institution, allPolities, inviteStatus],
  );
  const invitePolities = useMemo(() => inviteCandidates.map((entry) => entry.polity), [inviteCandidates]);
  const inviteNotes = useMemo(() => Object.fromEntries(inviteCandidates
    .filter((entry) => entry.status)
    .map((entry) => [lower(entry.polity), MEMBER_STATUS_LABELS[entry.status] ?? humanize(entry.status)])), [inviteCandidates]);
  // A government chosen for one status and not open to the next one picked
  // (an observer, once "Observer" is on offer) is taken out of the field.
  useEffect(() => {
    if (clean(inviteTarget) && !invitePolities.some((name) => lower(name) === lower(inviteTarget))) setInviteTarget("");
  }, [inviteTarget, invitePolities]);
  // The player's own government, represented below full membership: it may
  // ask to rise, by the same application any outsider makes.
  const playerMayRise = institutionMayRequestMembership(selectedRow?.institution, playerCountry);
  const selectedHistory = list(selectedView?.institution?.membershipHistory);


  useEffect(() => {
    const visibleCouncilId = panelOpen && selectedRow?.member && section === "council" ? clean(selectedChannel?.id) : "";
    // A long proposal can push the entire transcript below the fold.
    const host=threadRef.current;
    if(!visibleCouncilId||!host){onCouncilVisibleChange?.("");return;}
    if(typeof IntersectionObserver==="undefined"){
      onCouncilVisibleChange?.(visibleCouncilId);
      return ()=>onCouncilVisibleChange?.("");
    }
    const observer=new IntersectionObserver(entries=>{
      const entry=entries.at(-1);
      if(entry?.isIntersecting&&entry.intersectionRatio>=.1)onCouncilVisibleChange?.(visibleCouncilId);
      else onCouncilVisibleChange?.("");
    },{threshold:[0,.1]});
    observer.observe(host.querySelector("[data-institution-council-scroll=messages]")||host);
    return ()=>{observer.disconnect();onCouncilVisibleChange?.("");};
  }, [panelOpen, selectedRow?.member, section, selectedChannel?.id, onCouncilVisibleChange]);

  const readableDocs = useMemo(() => selectedView?.institution
    ? documentsReadableBy(world?.reports, playerCountry).filter((report) => documentTouchesInstitution(report, selectedView.institution)).slice(0, 12)
    : [], [world?.reports, playerCountry, selectedView?.institution]);

  const overviewPurpose = clean(
    list(selectedView?.institution?.charter?.lifecycle?.purpose)[0]
    || selectedView?.institution?.description
    || selectedView?.institution?.charter?.lifecycle?.identity?.politicalCharacter
    || ""
  );
  const recentActivity = useMemo(() => {
    const formal = list(selectedView?.decisionHistory).map((proposal) => ({
      id: `proposal:${proposal.id}`,
      date: clean(proposal.lastUpdatedDate || proposal.createdDate),
      title: proposal.title || "Formal decision",
      detail: `${humanize(proposal.status || "recorded")}${proposal.ruleLabel ? ` · ${proposal.ruleLabel}` : ""}`,
      tone: ["passed", "implementation"].includes(lower(proposal.status)) ? "good" : ["failed", "vetoed"].includes(lower(proposal.status)) ? "bad" : "neutral",
    }));
    const membership = selectedHistory.map((entry) => ({
      id: `membership:${entry.id}`,
      date: clean(entry.date),
      title: entry.polity ? `${entry.polity} · ${humanize(entry.action)}` : humanize(entry.action || "Membership update"),
      detail: clean(entry.reason),
      tone: ["joined", "accepted", "reinstated"].includes(lower(entry.action)) ? "good" : ["expelled", "withdrew", "rejected"].includes(lower(entry.action)) ? "bad" : "neutral",
    }));
    return [...formal, ...membership]
      .sort((a, b) => compareGameDatesNewestFirst(a.date, b.date))
      .slice(0, 5);
  }, [selectedView?.decisionHistory, selectedHistory]);

  const adopt = (result) => {
    if (result) onAdoptResult?.(result);
  };
  // Every command here asks for the campaign it writes to first, so this is
  // where one is refused while a turn runs: the turn writes back the world the
  // institutions live in, and the vote or the proposal would be gone when it
  // landed. The error shows where the command's own errors do.
  const expectedGameId = () => {
    assertNoTurnRunning();
    return clean(getLibraryState()?.activeGameId);
  };
  const run = async (key, fn) => {
    if (busy) return null;
    setBusy(key); setError("");
    try { const result = await fn(); adopt(result); return result; }
    catch (err) { setError(err?.message || String(err)); return null; }
    finally { setBusy(""); }
  };

  const openCouncil = async (item = undefined) => {
    // Only a deliberate opening of the Council or a queued matter starts a request.
    // Restoring a panel, reading an existing debate and browsing the roster are passive.
    const single = !activeDiscussion && !selectedView?.activeProposals?.length && topics.length === 1;
    const requested = item === undefined ? topic || (single ? topics[0] : null) : item;
    if (requested && selectedRow?.member) {
      setSelectedIssue({institutionId:institution.id, issueRef:requested.issueRef,
        openingGameId:isSharedMultiplayerSession() ? null : getLibraryState()?.activeGameId,
        player:playerCountry, date:gameDate});
    }else if(item===null)setSelectedIssue({institutionId:institution.id,discussionOnly:true});
    setSection("council");
    if (!selectedView?.institution?.id || !selectedRow?.member) return;
    const existing = channelByInstitution.get(clean(selectedView.institution.id));
    if (existing) {
      onOpenCouncil?.(existing, null);
      return;
    }
    const result = await run("council", () => ensureInstitutionalChannel({ institutionId: selectedView.institution.id, playerCountry, date: gameDate, expectedGameId: expectedGameId() }));
    if (result?.channel) onOpenCouncil?.(result.channel, null);
  };

  const createProposal = async (mode = "debate") => {
    if (!proposalTitle.trim() || !selectedView?.institution?.id) return;
    if (busy) return;
    const institutionId = selectedView.institution.id;
    setBusy(`proposal:${mode}`);
    setError("");
    try {
      let result = await commitInstitutionalPlayerProposal({ institutionId, playerCountry, date: gameDate, expectedGameId: expectedGameId(), proposal: { type: "resolution", title: proposalTitle.trim(), summary: proposalSummary.trim() } });
      adopt(result);
      const proposalId = clean(result?.proposal?.id);
      if (!proposalId) throw new Error("The proposal was created but its canonical id was not returned.");
      if (mode === "vote") {
        result = await commitWithVotingRuleBackfill(() => commitInstitutionalPlayerVoteRequest({ institutionId, proposalId, playerCountry, date: gameDate, expectedGameId: expectedGameId() }), { institutionId, proposalId, expectedGameId: expectedGameId() });
        adopt(result);
      }
      setProposalTitle("");
      setProposalSummary(""); setTabling(false);
      setSelectedIssue({institutionId,issueRef:"proposal:"+proposalId});
      setSection("council");
      try {
        await onRequestCouncilTurn?.({ institutionId, proposalId, kind: mode === "vote" ? "vote" : "debate", source: `table-proposal:${mode}` });
      } catch (aiError) {
        setError(`The proposal is ${mode === "vote" ? "open for voting" : "tabled for debate"}, but the Council response could not be generated: ${aiError?.message || aiError}`);
      }
      return result;
    } catch (err) {
      setError(err?.message || String(err));
      return null;
    } finally {
      setBusy("");
    }
  };

  const vote = (proposalId, choice) => run(`vote:${proposalId}`, () => commitInstitutionGovernanceCommand({ institutionId: selectedView.institution.id, playerCountry, date: gameDate, expectedGameId: expectedGameId(), command: { type: "vote", proposalId, polity: playerCountry, choice, authority: "player", finalizeWhenComplete: true, implementWhenPassed: true } }));
  const submit = async (proposalId, playerComment = "") => {
    if (busy) return null;
    const institutionId = selectedView?.institution?.id;
    if (!institutionId) return null;
    setBusy(`submit:${proposalId}`);
    setError("");
    try {
      const result = await commitWithVotingRuleBackfill(() => commitInstitutionalPlayerVoteRequest({ institutionId, proposalId, playerCountry, date: gameDate, expectedGameId: expectedGameId() }), { institutionId, proposalId, expectedGameId: expectedGameId() });
      adopt(result);
      try {
        await onRequestCouncilTurn?.({ institutionId, proposalId, kind: "vote", playerComment, source: "call-vote" });
      } catch (aiError) {
        setError(`The formal vote is open, but the Council response could not be generated: ${aiError?.message || aiError}`);
      }
      return result;
    } catch (err) {
      setError(err?.message || String(err));
      return null;
    } finally {
      setBusy("");
    }
  };
  const amend = (proposalId, text) => run(`amend:${proposalId}`, () => commitInstitutionGovernanceCommand({ institutionId: selectedView.institution.id, playerCountry, date: gameDate, expectedGameId: expectedGameId(), command: { type: "amendment", proposalId, proposer: playerCountry, amendment: { text } } }));
  const resolveAmendment = (proposalId, amendmentId, status) => run(`amend:${proposalId}:${amendmentId}`, () => commitInstitutionGovernanceCommand({ institutionId: selectedView.institution.id, playerCountry, date: gameDate, expectedGameId: expectedGameId(), command: { type: "amendment-status", proposalId, amendmentId, status, requester: playerCountry } }));
  const requestAmendmentDecision = async (proposal, amendment) => {
    if (busy || !selectedView?.institution?.id || !proposal?.id || !amendment?.id) return null;
    const institutionId = selectedView.institution.id;
    setBusy(`amend-request:${proposal.id}:${amendment.id}`);
    setError("");
    setSection("council");
    const comment = `Please resolve the pending amendment on ${proposal.title}. The proposal sponsor should accept or reject it so the proposal can proceed to a formal vote.`;
    try {
      return await onRequestCouncilTurn?.({
        institutionId, proposalId: proposal.id, kind: "amendment", playerComment: comment, source: "resolve-amendment",
      });
    } catch (aiError) {
      setError(`The amendment is still pending because the sponsor response could not be generated: ${aiError?.message || aiError}`);
      return null;
    } finally {
      setBusy("");
    }
  };

  const foundInstitution = async () => {
    const result = await run("found", () => commitInstitutionLifecycleCommand({
      playerCountry, date: gameDate, expectedGameId: expectedGameId(),
      command: {
        type: "found", name: clean(founding.name), shortName: clean(founding.shortName), kind: founding.kind,
        logoUrl: founding.logoUrl || "",
        purpose: splitList(founding.purpose), politicalCharacter: clean(founding.politicalCharacter),
        geographicScope: splitList(founding.geographicScope), primaryThreatModel: splitList(founding.primaryThreatModel),
        votingRule: founding.votingRule, minimumFoundingMembers: Math.max(1, Number(founding.minimumFoundingMembers) || 1),
        accessionMode: founding.accessionMode, allowObserver: founding.allowObserver !== false,
        withdrawalMode: founding.withdrawalMode, withdrawalNoticeDays: Math.max(0, Number(founding.withdrawalNoticeDays) || 0),
        expulsionMode: founding.expulsionMode, dissolutionMode: founding.dissolutionMode,
        invitees: splitList(founding.invitees), charterNote: clean(founding.charterNote),
      },
    }));
    if (!result?.institution) return;
    setFoundingOpen(false);
    setFounding({ name: "", shortName: "", kind: "security_alliance", purpose: "", politicalCharacter: "", geographicScope: "", primaryThreatModel: "", votingRule: "simple-majority", minimumFoundingMembers: "2", accessionMode: "approval", allowObserver: true, withdrawalMode: "unilateral", withdrawalNoticeDays: "0", expulsionMode: "approval", dissolutionMode: "approval", invitees: "", charterNote: "" });
    setSelectedId(result.institution.id);
    setSection("overview");
    if (result.createdChat) onOpenLifecycleChat?.(result.createdChat, result);
  };

  const applyForMembership = async (requestedStatus = "member") => {
    const result = await run(`apply:${requestedStatus}`, () => commitInstitutionLifecycleCommand({
      playerCountry, date: gameDate, expectedGameId: expectedGameId(),
      command: { type: "apply", institutionId: selectedView.institution.id, polity: playerCountry, requestedStatus, reason: clean(applicationReason) },
    }));
    if (result?.createdChat) onOpenLifecycleChat?.(result.createdChat, result);
  };

  const invitePolity = async () => {
    if (!clean(inviteTarget)) return;
    const result = await run("invite", () => commitInstitutionLifecycleCommand({
      playerCountry, date: gameDate, expectedGameId: expectedGameId(),
      command: { type: "invite", institutionId: selectedView.institution.id, initiatedBy: playerCountry, polity: clean(inviteTarget), requestedStatus: inviteStatus, reason: clean(inviteReason) },
    }));
    if (result) { setLifecycleReason(""); setDiscipline(null); setMemberPage('roster'); setInviteTarget(""); setInviteReason(""); if (result.createdChat) onOpenLifecycleChat?.(result.createdChat, result); }
  };

  const lifecycleCommand = (key, command) => run(key, () => commitInstitutionLifecycleCommand({
    playerCountry, date: gameDate, expectedGameId: expectedGameId(), command: { institutionId: selectedView.institution.id, ...command },
  }));
  const respondToLifecycleCase = (entry, decision) => lifecycleCommand(`respond:${entry?.id}:${decision}`, {
    type: "respond", caseId: entry?.id, actorPolity: playerCountry, decision, authority: "player",
  });
  const retractLifecycleCase = (entry) => lifecycleCommand(`retract:${entry?.id}`, {
    type: "retract", caseId: entry?.id, initiatedBy: playerCountry, authority: "player",
  });
  // The applicant taking back its own application. "Retract" above already does
  // that for a case the player opened, so LifecycleCaseCard offers this one only
  // where Retract does not apply (an application that does not name the player
  // as the government that opened it), never both.
  const cancelApplication = (entry) => lifecycleCommand(`cancel-application:${entry?.id}`, {
    type: "cancel-application", caseId: entry?.id, polity: playerCountry, authority: "player",
  });
  const openLifecycleNegotiation = async (entry) => {
    if (!entry?.id || !selectedView?.institution?.id) return;
    const groupedCases = lower(entry?.kind) === "founding-invitation"
      ? selectedPendingLifecycle.filter((candidate) => lower(candidate?.kind) === "founding-invitation" && lower(candidate?.initiatedBy) === lower(entry?.initiatedBy || playerCountry))
      : [entry];
    const result = await run(`open-lifecycle:${entry.id}`, () => ensureInstitutionLifecycleNegotiationChat({
      institutionId: selectedView.institution.id,
      caseIds: groupedCases.map((candidate) => candidate.id),
      playerCountry,
      date: gameDate,
      expectedGameId: expectedGameId(),
    }));
    if (result?.channel) onOpenLifecycleChat?.(result.channel, result);
  };
  // Withdrawing can end a membership at once, so it asks first, saying what the
  // charter makes of it; dissolution and expulsion only open a vote, and ask
  // more lightly.
  const confirmedLifecycle = async (key, command, type, polity = "") => {
    if(pendingConsent.current||busy||!consentScope)return null;
    pendingConsent.current=true;
    try {
      return await run(key, async()=>{
        const gameId=expectedGameId(),gameUrl=JSON_URLS.game;
        return confirmInstitutionCommand({scope:consentScope,readScope:()=>liveConsentScope.current,gameId,gameUrl,
          readCampaign:()=>({gameId:clean(getLibraryState()?.activeGameId),gameUrl:JSON_URLS.game}),
          question:institutionLifecycleConfirmText(consentScope.institution,type,polity),confirm:confirmDialog,
          commit:()=>{
            assertNoTurnRunning();
            return commitInstitutionLifecycleCommand({playerCountry,date:gameDate,expectedGameId:gameId,command:{institutionId:consentScope.institution.id,...command}});
          }});
      });
    }finally{pendingConsent.current=false;}
  };
  const withdraw = () => confirmedLifecycle("withdraw",{type:"withdraw",polity:playerCountry,reason:clean(lifecycleReason),authority:"player"},"withdraw");
  const proposeLifecycle = (type,polity="") => confirmedLifecycle(type+":"+polity,{type,polity,initiatedBy:playerCountry,reason:clean(polity?(discipline?.polity===polity?discipline.reason:""):lifecycleReason)},type,polity);

  useEffect(()=>{
    if(!selectedView)return;
    const restricted=(section==="council"||section==="agenda")&&!selectedRow?.member;
    const noOffice=section==="contact"&&(!hasInstitutionOffice(selectedView.institution)||isSharedMultiplayerSession());
    if(restricted||noOffice)setSection("overview");
  },[selectedView,selectedRow?.member,section]);
  const isCouncil = Boolean(selectedRow?.member && section === "council");
  const focused = isCouncil && expanded;
  useEffect(() => { if (!isCouncil || !panelOpen) setExpanded(false); }, [isCouncil, panelOpen]);
  useBackToClose(panelOpen && focused, () => setExpanded(false));
  const home = view => {
    setHomeView(view); setFoundingOpen(false); setSelectedId(""); setSection("overview");
    setSelectedIssue(null); setInstitutionQuery(""); setError("");
  };
  const frame = children => <CountryContext.Provider value={countries}><InstitutionAtlas current={selectedRow} view={homeView}
    attention={commandBriefing.pendingActions}
    playerCountry={playerCountry} gameDate={gameDate} onClose={onClose} flag={playerFlag}
    home={home} founding={foundingOpen} found={() => { home("briefing"); setFoundingOpen(true); }}
    rows={personalRows} allRows={allRows} channels={channelByInstitution} unread={unreadIds}
    council={isCouncil} focused={focused} onFocus={() => setExpanded(v=>!v)}
    Emblem={Emblem} busy={Boolean(busy)} open={row=>{
      setFoundingOpen(false); setSelectedIssue(null); setSelectedId(row.institution.id);
      setMemberPage("roster"); setSection("overview");
      setError("");
    }}>{children}</InstitutionAtlas></CountryContext.Provider>;

  if (!selectedView) {
    return frame(<div className="oh-institution-home" data-institution-home="true">
      {error&&<div role="alert">{error}</div>}
      {roundNote}
      {foundingOpen ? <div className="oh-institution-home-inner">
        <button type="button" className="oh-ic-text-link oh-tap-row"
          onClick={() => { setFoundingOpen(false); setError(""); }}>← Back to institutions</button>
        <FoundInstitutionForm playerCountry={playerCountry} playerFlag={playerFlag} value={founding} onChange={setFounding}
          onCancel={() => setFoundingOpen(false)} onSubmit={foundInstitution}
          busy={busy === "found"} polities={allPolities} />
      </div> : <InstitutionCommandCenter
        view={homeView} onViewChange={setHomeView} model={commandBriefing}
        playerCountry={playerCountry} gameDate={gameDate} personalRows={personalRows}
        allRows={allRows} institutionQuery={institutionQuery} onQueryChange={setInstitutionQuery}
        sourceFor={sourceFor}
        onOpenInstitution={(row) => { setSelectedId(row.institution.id); setSection("overview"); setError(""); }}
        onOpenIssue={(institutionId, destination, issueRef) => {
          setSelectedIssue({ institutionId, issueRef });
          setSelectedId(institutionId);
          setSection(destination==="agenda"&&issueRef?.startsWith("proposal:")?"council":destination);
          setError("");
        }}
        onOpenVote={openVotingAttention} channelByInstitution={channelByInstitution}
        unreadIds={unreadIds} Emblem={Emblem} />}
    </div>);
  }

  const institution = selectedView.institution;
  const topics = selectedRow.member ? topicsForInstitution(commandBriefing, institution.id,
    selectedIssue?.institutionId === institution.id ? selectedIssue.issueRef : "") : [];

  const activeCouncilAutomation = list(councilAutomation).find((entry) => lower(entry?.institutionId) === lower(institution.id));
  const officeOpen = hasInstitutionOffice(institution) && !isSharedMultiplayerSession();
  const activeDiscussion = selectedRow.member && commandBriefing.ownAgenda.find(item =>
    item.institutionId===institution.id && item.status==="raised");
  const agendaCount = topics.length + Number(!!activeDiscussion) + (selectedView.activeProposals?.length || 0);
  const liveSource = sourceFor(activeDiscussion);
  const topic = topics.find(item => selectedIssue?.institutionId === institution.id && selectedIssue.issueRef === item.issueRef);
  const proposals=list(selectedView.activeProposals);
  const target=selectedIssue?.institutionId===institution.id?selectedIssue.issueRef:"";
  const specific=proposals.find(p=>"proposal:"+p.id===target);
  const readingThread=selectedIssue?.institutionId===institution.id&&selectedIssue?.discussionOnly;
  const current=specific||(!readingThread&&!topic&&!activeDiscussion&&proposals.length===1&&!target?proposals[0]:null);
  const councilTitle=topic?.focus||liveSource?.title||"Council discussion";
  const allowed=selectedRow.member&&selectedView.canParticipate&&lower(institution.status)!=="dissolved";
  const rule=selectedView.charterView?.defaultRule;
  const rights=new Map();
  if(rule&&rule.type!=="unspecified"){
    for(const polity of institutionEligibleVoters(institution,rule)){
      const veto=institutionVetoHolder(institution,rule,polity);
      const points=rule.type==="weighted"?institutionVoteWeight(rule,polity):1;
      rights.set(lower(polity),{veto,description:points+(points===1?" vote":" voting points")+(veto?" · "+vetoText(rule):"")});
    }
  }
  const goProposal=p=>{
    setSelectedIssue({institutionId:institution.id,issueRef:"proposal:"+p.id});
    setTabling(false);setSection("council");
  };
  const showAgenda=()=>{setSelectedIssue(null);setTabling(false);setSection("agenda");};
  const compose=()=>{setTabling(true);setSection("agenda");};
  const members=()=>{setInviteTarget("");setInviteStatus("member");setMemberPage("roster");setSection("members");};
  const discussing=section==="council"&&selectedRow.member;
  const sectionKey=section==="agenda"?"council":section==="documents"?"charter":section;
  const tabs=[["overview", "Overview"], ...(selectedRow.member ? [["council", "Council"]] : []),
    ["members","Members"],["decisions","Decisions"],["charter","Charter"],...(officeOpen?[["contact","Contact office"]]:[])];
  const summary=p=>{
    const due=p.playerEligible&&!p.playerBallot&&p.status==="voting";
    return <article className="ia-card ia-stack" data-due={due||undefined} key={p.id}>
      <div className="ia-row"><strong className="ia-label">{due?"Your vote is needed":p.playerBallot?"You voted "+p.playerBallot.choice:humanize(p.status)}</strong>
        {p.status==="voting"&&<span>{p.ballotsRecorded} / {p.eligibleVoters} ballots</span>}</div>
      <h3 data-no-translate>{p.title}</h3>
      {p.summary&&<p data-no-translate>{p.summary}</p>}
      <button type="button" className={due?"ef-ia-primary":""} onClick={()=>goProposal(p)}>{due?"Review vote →":"Review proposal →"}</button>
    </article>;
  };
  const activity=activeDiscussion&&<section className="ef-ia-live ia-card ia-stack">
    <small>{activeDiscussion.actorPolity} · {formatGameDateReadable(activeDiscussion.date) || activeDiscussion.date}</small>
    <h3>{liveSource?.title||"Council discussion"}</h3>
    {liveSource?.summary&&<p>{liveSource.summary}</p>}
    <button type="button" disabled={Boolean(busy)} onClick={()=>openCouncil(null)}>Open discussion</button>
  </section>;
  const thread=discussing&&<>
    <div className="ef-ia-subject">
      <h3>{current?"Discussion":councilTitle}</h3>
      <span><AtlasIcon name="lock"/>Visible to Council members</span>
    </div>
    {topic&&sourceFor({sourceRef:topic.issueRef})?.summary&&<p>{sourceFor({sourceRef:topic.issueRef}).summary}</p>}
      {panelOpen && section === "council" && topic && selectedChannel && selectedIssue?.openingGameId &&
        selectedIssue.player === playerCountry && selectedIssue.date === gameDate && !isSharedMultiplayerSession() &&
        <CouncilOpening key={JSON.stringify([selectedIssue.openingGameId,institution.id,topic.issueRef,selectedChannel.id])}
          target={{gameId:selectedIssue.openingGameId,institutionId:institution.id,channelId:selectedChannel.id,
            issueRef:topic.issueRef,player:playerCountry,date:gameDate}}
          source={sourceFor({sourceRef:topic.issueRef})} onSaved={onAdoptResult}/>}
      {section === "council" && activeCouncilAutomation && <div data-institution-council-automation="true">{activeCouncilAutomation.kind === "vote" ? "Member governments are casting formal ballots…" : "Council members are considering the tabled matter…"}</div>}
    {selectedChannel&&renderCouncil?<div ref={threadRef} className="oh-ic-council-thread" data-institution-council-pane="embedded">{renderCouncil(selectedChannel)}</div>:
      <div className="ia-card ia-stack">
        <button type="button" disabled={Boolean(busy)} onClick={()=>openCouncil()}>{busy==="council"?"Opening…":"Open Council"}</button>
      </div>}
  </>;
  return frame(<div data-institution-shell="persistent" className="oh-institution-detail">
    <div data-institution-header="persistent" className="oh-institution-detail-heading oh-ic-detail-heading">
      <button type="button" className="oh-ic-dossier-back" onClick={()=>{setSelectedId(""); setError("");}} aria-label="Back to institutions">‹</button>
      <Emblem institution={institution} size={compact?36:58}/>
      <div className="ef-ia-identity">
        <h2 data-no-translate>{institution.name || institution.id}</h2>
        <div data-institution-facts="persistent"><Facts view={selectedView}/></div>
      </div>
      {institution.status!=="active"&&<SmallPill>{humanize(institution.status)}</SmallPill>}
    </div>
    <div data-institution-tabs="persistent" role="tablist" aria-label="Institution sections" className="oh-ic-detail-tabs">
      {tabs.map(([key,label])=><button type="button" role="tab" aria-selected={sectionKey===key} className="oh-ic-dossier-tab" key={key}
        disabled={Boolean(busy)} onClick={()=>{
          setError("");
          if(key==="members")return members();
          if(key==="council"&&sectionKey==="council")return showAgenda();
          return key === "council" && selectedRow.member ? openCouncil() : setSection(key);
        }}>{label}{key==="council"&&agendaCount>0&&<span> ({agendaCount})</span>}</button>)}
    </div>
    {error&&<div role="alert">{error}</div>}
    {roundNote}
    <div ref={contentRef} data-institution-content={section} className="oh-ic-detail-content">
      {section==="contact"&&officeOpen&&<InstitutionOffice playerFlag={playerFlag} Emblem={Emblem}
        key={JSON.stringify([getLibraryState()?.activeGameId,playerCountry,institution.id])}
        onCouncil={selectedRow.member?()=>openCouncil(null):null}
        world={world} institution={institution} player={playerCountry} onSaved={()=>onAdoptResult?.({})}/>}
      {section === "overview" && <div data-institution-overview="focused" className="oh-ic-overview ia-stack">
        <section className="ia-stack" data-institution-current-business="true">
          <div className="ia-row"><h2>{selectedRow.member?"In the Council":"Overview"}</h2>
            {selectedView.canTableProposal&&<button type="button" onClick={compose}>+ Table a matter</button>}
          </div>
          {selectedPendingLifecycle.length>0&&<button type="button" onClick={members}>Review membership ({selectedPendingLifecycle.length}) →</button>}
          {proposals.slice(0,1).map(summary)}
          {!proposals.length&&activity}
          {!proposals.length&&!activity&&topics.length>0&&<InstitutionQueue topics={topics.slice(0,1)} world={world} gameDate={gameDate} onCouncil={openCouncil} busy={Boolean(busy)}/>}
          {selectedRow.member&&<div className="ia-row">
            {agendaCount>1&&<button type="button" onClick={showAgenda}>All Council business ({agendaCount}) →</button>}
            {!agendaCount&&<><p>No open proposals or discussions.</p><button type="button" disabled={Boolean(busy)} onClick={()=>openCouncil()}>Open Council</button></>}
          </div>}
          {!selectedRow.member&&<button type="button" onClick={members}>View membership options →</button>}
        </section>
        {selectedRow.member&&<section className="ia-stack">
          <h3>Your delegation</h3>
          <div className="ia-row"><Country polity={playerCountry}/><SmallPill>{institutionMembershipDisplayLabel(selectedView.member)}</SmallPill></div>
          <p>{rights.get(lower(playerCountry))?.description||"No vote on ordinary proposals."}</p>
          {rights.has(lower(playerCountry))&&<p>{ruleText(rule)}</p>}
          <button type="button" onClick={members}>View members →</button>
        </section>}
        <section className="ia-stack">
          <h3>About {institution.shortName||institution.name}</h3>
          {overviewPurpose&&<p data-no-translate>{overviewPurpose}</p>}
          <button type="button" onClick={()=>setSection("charter")}>Charter and documents →</button>
        </section>
        <section className="ia-stack" data-institution-recent-activity="true">
          <h3>Recent activity</h3>
          {recentActivity.length?recentActivity.map(entry=><button type="button" key={entry.id} className="ia-row ia-history" onClick={()=>{
            if(entry.id.startsWith("membership:"))members();
            else {setSelectedIssue({institutionId:institution.id,issueRef:entry.id});setSection("decisions");}
          }}><strong>{entry.title}</strong><span>{entry.detail}</span><time>{formatGameDateReadable(entry.date)||entry.date}</time></button>):<p>No recent activity.</p>}
        </section>
      </div>}
      {section === "agenda" && selectedRow.member && <div className="oh-ic-agenda ia-stack" data-institution-agenda-workspace="true">
        <header className="ia-row"><h2>Council business</h2>
          {selectedView.canTableProposal&&<button type="button" aria-expanded={tabling} onClick={()=>setTabling(v=>!v)}>{tabling?"Cancel":"+ Table a matter"}</button>}
        </header>
        {selectedView.canTableProposal && tabling && <div data-institution-table-proposal="true" className="oh-ic-proposal-composer ia-card ia-stack">
          <div>Table a matter</div>
          <div>Open a Council debate first, or move a ready matter directly to a formal ballot.</div>
          <input value={proposalTitle} onChange={(e) => setProposalTitle(e.target.value)} aria-label="Proposal title" placeholder="Proposal title" maxLength={160} />
          <textarea value={proposalSummary} onChange={(e) => setProposalSummary(e.target.value)} aria-label="Proposal summary" placeholder="What should the institution decide?" maxLength={4000} rows={3} />
          <div>
            <button disabled={Boolean(busy) || !proposalTitle.trim()} onClick={() => createProposal("debate")}>Open for debate</button>
            <button disabled={Boolean(busy) || !proposalTitle.trim()} onClick={() => createProposal("vote")}>Put to vote now</button>
          </div>
        </div>}
        {selectedView.openBallots?.some(p=>p.unresolvedNpcVoters>0)&&<p>When a formal vote opens, one bounded Council round immediately prompts unresolved eligible AI ballots. Any ballots still unresolved remain eligible for the normal post-turn follow-up.</p>}
        <div className="oh-ic-agenda-grid ia-stack">
          {proposals.map(summary)}
          {activity}
          {topics.length>0&&<InstitutionQueue topics={topics} world={world} gameDate={gameDate} onCouncil={openCouncil} busy={Boolean(busy)}/>}
          {!activeDiscussion&&<button type="button" disabled={Boolean(busy)} onClick={()=>openCouncil(null)}>Open Council</button>}
        </div>
      </div>}
      {section === "council" && selectedRow.member && <div className="ia-council ia-stack">
        <div className="ia-row ia-floor">
          <button type="button" onClick={showAgenda}>‹ All Council business ({agendaCount})</button>
          {section === "council" && selectedPendingActions > 0 && !current&&<button type="button" onClick={showAgenda}>Action required ({selectedPendingActions}) →</button>}
          {selectedView.canTableProposal&&<button type="button" onClick={compose}>+ Table a matter</button>}
        </div>
        {current&&<ProposalCard key={JSON.stringify([institution.id,current.id,playerCountry,current.status,panelOpen])} proposal={current} view={selectedView} busy={Boolean(busy)} onVote={vote} onSubmit={submit} onAmend={amend} onResolveAmendment={resolveAmendment} onRequestAmendmentDecision={requestAmendmentDecision}/>}
        {!readingThread&&!current&&!topic&&!activeDiscussion&&<>
          {proposals.map(summary)}
          {topics.length>0&&<InstitutionQueue topics={topics} world={world} gameDate={gameDate} onCouncil={openCouncil} busy={Boolean(busy)}/>}
        </>}
        {thread}
      </div>}
      {section === "members" && <div data-institution-members-workspace="true" className="oh-ic-members ia-stack">
        {memberPage==="invite"&&allowed?<section data-institution-lifecycle-controls="true" className="ia-stack ia-invite">
          <button type="button" onClick={members}>‹ Members</button>
          <h2>Invite a country</h2>
          <p>Choose who to invite and the role you want to offer.</p>
          <strong className="ia-label">Choose a country</strong>
            <PolityMultiPicker value={inviteTarget} onChange={setInviteTarget} polities={invitePolities} notes={inviteNotes} label="Search a government…" multiple={false} />
          <label>Proposed role
            <select data-institution-invite-status="true" value={inviteStatus} onChange={(e) => setInviteStatus(e.target.value)}><option value="member">{MEMBER_STATUS_LABELS.member}</option>{INVITABLE_LOWER_STATUSES.filter((status) => list(institution?.charter?.lifecycle?.accession?.allowedStatuses).includes(status)).map((status) => <option key={status} value={status}>{MEMBER_STATUS_LABELS[status]}</option>)}</select>
          </label>
          <p>{rule?.type!=="unspecified"&&rule?.eligibleStatuses?.includes(inviteStatus)?"This role can vote on ordinary proposals.":"This role has no vote on ordinary proposals."}</p>
          <label>Message to the government
            <textarea rows={4} value={inviteReason} onChange={e=>setInviteReason(e.target.value)} placeholder="Reason or proposed terms (optional)" maxLength={1200}/>
          </label>
          <p>Sending an invitation does not add a member.</p>
          <div className="ia-row">
            <button type="button" onClick={members} disabled={Boolean(busy)}>Cancel</button>
            <button type="button" className="ef-ia-primary" disabled={Boolean(busy)||!invitePolities.includes(inviteTarget)} onClick={invitePolity}>Send invitation</button>
          </div>
        </section>:<>
          <div className="ia-row">
            <h2>Members</h2>
            {allowed&&<button type="button" className="ef-ia-primary" onClick={()=>setMemberPage("invite")}>+ Invite a country</button>}
            {allowed&&<button type="button" aria-expanded={memberPage==="manage"} aria-label="Membership actions" onClick={()=>setMemberPage(memberPage==="manage"?"roster":"manage")}>•••</button>}
          </div>
          {rule&&<p>{rights.size} / {selectedView.members.length} can vote. {ruleText(rule)}</p>}
          {allowed&&memberPage==="manage"&&<section className="ia-card ia-stack">
            <h3>Membership actions</h3>
            <textarea value={lifecycleReason} onChange={e=>setLifecycleReason(e.target.value)} placeholder="Reason for withdrawal, disciplinary motion or dissolution proposal (optional)" rows={2} maxLength={1200}/>
            <div className="ia-row">
              <button disabled={Boolean(busy)} onClick={withdraw}>Withdraw from institution</button>
              <button disabled={Boolean(busy)} onClick={() => proposeLifecycle("dissolve")}>Propose dissolution</button>
            </div>
          </section>}
        {selectedPendingLifecycle.length > 0 && <section className="oh-ic-members-pending">
          <div>Pending membership business</div>
          <div>{[...selectedPendingLifecycle].sort((a,b)=>Number(b.id===target)-Number(a.id===target)).map((entry) => <LifecycleCaseCard key={entry.id} entry={entry} institutionName={institution.name} busy={Boolean(busy)} opening={busy === `open-lifecycle:${entry.id}`} canRespond={lower(entry?.polity) === lower(playerCountry) && ["invitation", "founding-invitation"].includes(lower(entry?.kind)) && ["pending", "negotiating"].includes(lower(entry?.status))} canOpenNegotiation={lower(entry?.initiatedBy) === lower(playerCountry) && ["invitation", "founding-invitation"].includes(lower(entry?.kind)) && ["pending", "negotiating"].includes(lower(entry?.status))} canRetract={lower(entry?.initiatedBy) === lower(playerCountry) && ["pending", "negotiating", "pending-approval"].includes(lower(entry?.status))} canCancelApplication={lower(entry?.polity) === lower(playerCountry) && lower(entry?.kind) === "application" && ["pending", "negotiating", "pending-approval"].includes(lower(entry?.status))} onRespond={(decision) => respondToLifecycleCase(entry, decision)} onOpenNegotiation={() => openLifecycleNegotiation(entry)} onRetract={() => retractLifecycleCase(entry)} onCancelApplication={() => cancelApplication(entry)} />)}</div>
        </section>}
        {!selectedPendingLifecycle.some(entry=>lower(entry.polity)===lower(playerCountry))&&
        (!selectedRow.member || playerMayRise) && lower(institution.status) !== "dissolved" && <div data-institution-accession-controls="true" className="oh-ic-members-control ia-card ia-stack">
          <div>Request accession</div>
          <div>The charter determines whether a vote is required.</div>
          <textarea value={applicationReason} onChange={(e) => setApplicationReason(e.target.value)} placeholder="Why is your government seeking membership?" rows={2} maxLength={1200} />
          <div>
            <button disabled={Boolean(busy) || selectedPendingLifecycle.some((entry) => lower(entry.polity) === lower(playerCountry))} onClick={() => applyForMembership("member")}>Request membership</button>
            {!selectedRow.member && list(institution?.charter?.lifecycle?.accession?.allowedStatuses).includes("observer") && <button disabled={Boolean(busy) || selectedPendingLifecycle.some((entry) => lower(entry.polity) === lower(playerCountry))} onClick={() => applyForMembership("observer")}>Request observer status</button>}          </div>
        </div>}
          <InstitutionRoster key={institution.id} members={selectedView.members} player={playerCountry} rights={rights}
            canManage={allowed} actions={member=><div className="ia-stack">
              <textarea rows={2} maxLength={1200} value={discipline?.polity===member.polity?discipline.reason:""} onChange={e=>setDiscipline({polity:member.polity,reason:e.target.value})} placeholder="Reason for withdrawal, disciplinary motion or dissolution proposal (optional)"/>
              <div className="ia-row">
              {lower(member.status) === "suspended" ? <button disabled={Boolean(busy)} onClick={() => proposeLifecycle("reinstate", member.polity)}>Propose reinstatement</button> : <button disabled={Boolean(busy)} onClick={() => proposeLifecycle("suspend", member.polity)}>Propose suspension</button>}
              <button disabled={Boolean(busy)} onClick={() => proposeLifecycle("expel", member.polity)}>Propose expulsion</button>
              </div>
            </div>}/>
        {selectedHistory.length > 0 && <details><summary>Membership history ({selectedHistory.length})</summary><div>{[...selectedHistory].reverse().map((entry) => <div className="ia-row ia-history" key={entry.id}><span>{entry.polity ? `${entry.polity} · ` : ""}{humanize(entry.action)}{entry.reason ? ` · ${entry.reason}` : ""}</span>{entry.date && <span>{(formatGameDateReadable(entry.date) || entry.date)}</span>}</div>)}</div></details>}
        </>}
      </div>}
      {section === "charter" && <div data-institution-charter-workspace="true" className="oh-ic-charter ia-stack">
        <h2>How decisions work</h2>
        <section className="ia-card ia-stack">
          <h3>{rule?.label}</h3>
          <VoteGuide rule={rule} eligible={rights.size} canVeto={rights.get(lower(playerCountry))?.veto}/>
          <button type="button" onClick={members}>{rights.size} voting members →</button>
          {list(selectedView.charterView?.proposalRules).map(entry=><details key={entry.type}>
            <summary>{entry.label} · {entry.rule.label}</summary>
            <VoteGuide rule={entry.rule} eligible={institutionEligibleVoters(institution,entry.rule).length}/>
          </details>)}
        </section>
        {institution.charter?.lifecycle&&<section className="ia-stack">
          <h3>Membership rules</h3>
          {institution.charter.lifecycle.note&&<p data-no-translate>{institution.charter.lifecycle.note}</p>}
          <LifecycleRuleRow label="Joining" rule={institution.charter.lifecycle.accession}/>
          <LifecycleRuleRow label="Leaving" rule={institution.charter.lifecycle.withdrawal}/>
          <LifecycleRuleRow label="Expulsion" rule={institution.charter.lifecycle.expulsion}/>
          <LifecycleRuleRow label="Dissolution" rule={institution.charter.lifecycle.dissolution}/>
          <div className="ia-values">
            {list(institution.charter.lifecycle.purpose).length > 0 && <div><div>Purpose</div><div>{institution.charter.lifecycle.purpose.join("; ")}</div></div>}
            {institution.charter.lifecycle.identity?.politicalCharacter && <div><div>Political character</div><div>{institution.charter.lifecycle.identity.politicalCharacter}</div></div>}
            {list(institution.charter.lifecycle.identity?.geographicScope).length > 0 && <div><div>Geographic scope</div><div>{institution.charter.lifecycle.identity.geographicScope.join(", ")}</div></div>}
            {list(institution.charter.lifecycle.identity?.primaryThreatModel).length > 0 && <div><div>Primary threats</div><div>{institution.charter.lifecycle.identity.primaryThreatModel.join(", ")}</div></div>}
          </div>
        </section>}
        <h3>Charter and documents</h3>
        {selectedView.charterView?.note&&<p data-no-translate>{selectedView.charterView.note}</p>}
        <button type="button" onClick={()=>setSection("documents")}>Documents ({readableDocs.length}) →</button>
      </div>}
      {section === "decisions" && <div className="oh-ic-decisions ia-stack">
        <h2>Decisions</h2>
        {selectedView.decisionHistory?.length?[...selectedView.decisionHistory].sort((a,b)=>Number("proposal:"+b.id===target)-Number("proposal:"+a.id===target))
          .map(proposal=><DecisionCard key={JSON.stringify([institution.id,proposal.id])} proposal={proposal} playerCountry={playerCountry} onDiscuss={selectedRow.member&&selectedChannel?()=>openCouncil(null):null}/>):
          <InstitutionEmpty title="No recorded formal decisions" description={selectedRow.member?"Results appear here when voting closes.":"Only members can read the Council record."}/>}
      </div>}
      {section === "documents" && <div className="oh-ic-documents ia-stack">
        <MarkdownStyleInjector />
        <button type="button" onClick={()=>setSection("charter")}>‹ Charter</button>
        <h2>Documents</h2>
        <div className="oh-ic-document-register">{readableDocs.length ? readableDocs.map((report) => <div className="oh-ic-document-card ia-card ia-stack" key={report.id}><div><strong>{report.title}</strong>{report.dateline && <span>{report.dateline}</span>}</div><div>{report.from ? `From ${report.from} · ` : ""}{report.visibleTo === null ? "published" : report.visibleTo?.some((name) => lower(name) === lower(playerCountry)) ? "held by your government" : "intercepted copy"}</div><Markdown bare className="timeline-markdown">{report.body}</Markdown></div>) : <InstitutionEmpty title="No accessible documents" description="No institution-related documents are currently readable by your government. Delivered and accessible records will appear here." symbol={"\u25a4"} />}
        </div>
      </div>}
    </div>
  </div>);
}
