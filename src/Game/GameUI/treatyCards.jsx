/*! Open Historia — treaties in a diplomatic chat, on screen © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// In a one-on-one chat with a country or a group (chat.jsx):
//   ProposalBox         the player writes the deal out in their own words and sends
//                       it; the other side's leadership answers it in the same
//                       request and writes the treaty as the game models it
//                       (Game/AI/treatyTalk.js)
//   TreatyCard          a treaty drafted in the chat: what the player proposed, the
//                       treaty as written (its kind, parties, term, terms and
//                       effects), and what became of it; Sign / Decline on a
//                       counter-offer put to the player, Withdraw on their own
//   AgreementsInForce   the agreements in force between the two, each with its
//                       effects and End (pressed twice: breaking one carries out
//                       what it says a breach costs)
//   EffectList          an agreement's effects, as the AI wrote them
//                       (runtime/agreementEffects.js), wherever agreements are listed
//
// Every write goes through gameplayLazy.js playerTreaty: single player only.

import { AgreementDocument, MilitaryTerms } from "./AgreementDocument.jsx";
import React, { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { AGREEMENT_TYPE_LABELS } from "../../runtime/diplomaticViews.js";
import DefenceTerms from "./DefenceTerms.jsx";
import { atOdds, defenceError } from "../../runtime/defenceAgreements.js";
import { airOn, naviesOn } from "../AI/frontsGate.js";
import { warPolityKey } from "../../runtime/warRecord.js";
import { AGREEMENT_EFFECT_LISTS, normalizeAgreementEffects } from "../../runtime/agreementEffects.js";
import { formatEconomicDisplayValue, getActiveEconomicDisplayCurrency, subscribeEconomicDisplayCurrency } from "../../runtime/economicDisplayCurrency.js";

const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const fold = (value) => clean(value).toLowerCase();

export const PROPOSAL_MOST = 1200;

export const EFFECT_LIST_LABELS = Object.freeze({
  onSign: "On signing",
  perYear: "Every year",
  onEnd: "When it ends",
  onBreak: "If broken",
});
export const EFFECT_STAT_LABELS = Object.freeze({
  stability: "Stability",
  "economy.gdp": "GDP",
  "economy.publicDebt": "Public debt",
  "economy.budgetBalance": "Budget balance",
  "economy.gdpGrowth": "GDP growth",
  "economy.inflation": "Inflation",
  "economy.unemployment": "Unemployment",
  "population.total": "Population",
  "military.quality": "Military quality",
  "military.technology": "Military technology",
  "military.land": "Land forces",
  "military.sea": "Navy",
  "military.air": "Air force",
  "military.spending": "Military spending",
});
export const EFFECT_STRENGTH_LABELS = Object.freeze({
  spending: "Forces' funds",
  technology: "Forces' arms",
  quality: "Forces' training",
  land: "Fighters",
  sea: "Boats",
  air: "Aircraft",
});
export const EFFECT_WORD_LABELS = Object.freeze({
  relation: "Relation",
  reputation: "Standing",
  takes: "takes",
  releases: "gives up",
  ceasefire: "Their war goes to a ceasefire",
  warEnds: "Their war ends",
  months: "Term",
  noTerm: "No set term",
  breaker: "The one who breaks it",
  none: "No effects written",
  aYear: "each year",
});
const TREATY_STATUS_LABELS = Object.freeze({
  signed: "Signed",
  declined: "Refused",
  withdrawn: "Withdrawn",
  lapsed: "No longer on the table",
});

const kindOf = (type) => AGREEMENT_TYPE_LABELS[type] ?? AGREEMENT_TYPE_LABELS.other;
const signed = (value) => `${value > 0 ? "+" : ""}${Math.round(value * 100) / 100}`;
const money = (value, displayCurrency) => {
  const amount = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
  return formatEconomicDisplayValue(amount, displayCurrency, { compact: true });
};
const Name = ({ value }) => (fold(value) === "breaker" ? <span>{EFFECT_WORD_LABELS.breaker}</span> : <span data-no-translate>{value}</span>);

// One effect, in a line. `yearly`: a perYear effect, its amount a year's ("$3.00B each year").
const EffectLine = ({ effect, yearly = false, displayCurrency }) => {
  const number = (text) => <span data-no-translate style={{ fontVariantNumeric: "tabular-nums", fontWeight: 760 }}>{text}</span>;
  let body = null;
  if (effect.type === "stat") {
    const percent = effect.stat === "economy.gdp" || effect.stat === "population.total";
    body = <><Name value={effect.party} />: {EFFECT_STAT_LABELS[effect.stat] ? <span>{EFFECT_STAT_LABELS[effect.stat]}</span> : <span data-no-translate>{effect.stat}</span>} {number(`${signed(effect.change)}${percent ? "%" : ""}`)}</>;
  } else if (effect.type === "relation") {
    body = <><Name value={effect.party} /> ↔ <Name value={effect.with} />: {EFFECT_WORD_LABELS.relation} {number(signed(effect.change))}</>;
  } else if (effect.type === "reputation") {
    body = <><Name value={effect.party} />: {EFFECT_WORD_LABELS.reputation} {number(signed(effect.change))}</>;
  } else if (effect.type === "payment") {
    body = <><Name value={effect.from} /> → <Name value={effect.to} />: {number(money(effect.amount, displayCurrency))}</>;
  } else if (effect.type === "strength") {
    body = <><Name value={effect.party} />: {EFFECT_STRENGTH_LABELS[effect.figure] ?? effect.figure} {number(signed(effect.change))}</>;
  } else if (effect.type === "area") {
    body = <><Name value={effect.group} /> {effect.op === "take" ? EFFECT_WORD_LABELS.takes : EFFECT_WORD_LABELS.releases} <span data-no-translate>{effect.region}</span></>;
  } else if (effect.type === "war") {
    body = <span>{effect.op === "end" ? EFFECT_WORD_LABELS.warEnds : EFFECT_WORD_LABELS.ceasefire}</span>;
  }
  return body ? <li style={{ lineHeight: 1.45 }}>{body}{yearly ? <> {EFFECT_WORD_LABELS.aYear}</> : null}</li> : null;
};

// An agreement's effects (runtime/agreementEffects.js), grouped by when they happen.
export const EffectList = ({ effects, compact = false, parties, world, date }) => {
  const displayCurrency = useSyncExternalStore(subscribeEconomicDisplayCurrency, getActiveEconomicDisplayCurrency);
  const shown = normalizeAgreementEffects(effects);
  if (!shown) return <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.5))", fontSize: compact ? "0.6rem" : "0.66rem" }}>{EFFECT_WORD_LABELS.none}</div>;
  return (
    <div data-agreement-effects="true" style={{ display: "flex", flexDirection: "column", gap: "0.25rem", fontSize: compact ? "0.6rem" : "0.68rem", color: "var(--oh-ui-text, #e7e9ea)" }}>
      <div style={{ color: "var(--oh-ui-muted, rgba(255,255,255,0.55))" }}>
        {EFFECT_WORD_LABELS.months}: {shown.months ? <span data-no-translate>{`${shown.months} mo`}</span> : EFFECT_WORD_LABELS.noTerm}
      </div>
      <MilitaryTerms terms={shown.defence} parties={parties} world={world} date={date} />
      {AGREEMENT_EFFECT_LISTS.filter((list) => shown[list]?.length).map((list) => (
        <div key={list}>
          <div style={{ color: "var(--oh-ui-accent, #2bc1f3)", fontSize: "0.58rem", fontWeight: 800, letterSpacing: "0.05em", textTransform: "uppercase" }}>{EFFECT_LIST_LABELS[list]}</div>
          <ul style={{ margin: "0.1rem 0 0", paddingLeft: "1rem" }}>
            {shown[list].map((effect, at) => <EffectLine key={`${list}-${at}`} effect={effect} yearly={list === "perYear"} displayCurrency={displayCurrency} />)}
          </ul>
        </div>
      ))}
    </div>
  );
};

const buttonStyle = (primary, busy = false) => ({
  background: primary ? "var(--oh-ui-accent, #2bc1f3)" : "var(--oh-ui-surface, rgba(255,255,255,0.06))",
  border: `1px solid ${primary ? "var(--oh-ui-accent, #2bc1f3)" : "var(--oh-ui-line, rgba(255,255,255,0.18))"}`,
  borderRadius: "8px",
  color: primary ? "#04141a" : "var(--oh-ui-text, #e7e9ea)",
  cursor: busy ? "wait" : "pointer",
  flex: "1 1 auto",
  fontSize: "0.68rem",
  fontWeight: 800,
  minHeight: "2.3rem",
  padding: "0.35rem 0.6rem",
});


// The proposal belongs to the current bilateral agreement book.
export const ProposalBox = ({ counterpart, busy, onSend, onCancel, player, world, military, date, Flag }) => {
  const dialog = useRef(null);
  const title = useRef(null);
  const [review, setReview] = useState(false);
  useEffect(() => {
    const node = dialog.current;
    node.showModal();
    return () => node.close();
  }, []);
  useEffect(() => {
    title.current.focus({ preventScroll: true });
    dialog.current.querySelector(".ef-proposal-body").scrollTop = 0;
  }, [review]);
  const [rights, setRights] = useState();
  const [months, setMonths] = useState(0);
  const [reverse, setReverse] = useState(false);
  const parties = reverse ? [counterpart, player] : [player, counterpart];
  const relevant = (world?.wars || []).filter(w => w.status === "active").map(w => ({ ...w,
    participants: [...w.sideA, ...w.sideB].map(warPolityKey),
  }));
  const wars = relevant.filter(w => w.participants.includes(warPolityKey(parties[1])) && !w.participants.includes(warPolityKey(parties[0])));
  const [text, setText] = useState("");
  const [said, setSaid] = useState("");
  const [sending, setSending] = useState(false);
  const requested = military && rights ? {
      type: rights.guarantee ? "guarantee" : "military_cooperation", parties,
      effects: { defence: rights, months },
      title: (rights.guarantee ? "Defence guarantee" : rights.volunteers ? "Volunteer deployment" :
        rights.posting ? "Military posting" : rights.liftBlockade ? "Blockade relief" :
        rights.passage ? "Commercial passage" : "Military access") + " - " + parties.join(" / "),
    } : null;
  const proposal = text.trim() || (requested ? "We propose the attached terms for " + requested.title + "." : "");
  const proceed = async () => {
    if (!proposal || sending || busy) return;
    if (requested) {
      if (!Number.isInteger(months) || months < 0 || months > 600) {
        setSaid("Choose 1 to 600 months or leave the term blank.");
        return;
      }
      const problem = defenceError(world, requested);
      if (problem) { setSaid(treatyReasonText(problem)); return; }
    }
    setSaid("");
    if (!review) { setReview(true); return; }
    setSending(true);
    let why = "";
    try {
      why = (await onSend?.(proposal, requested)) || "";
    } catch (error) {
      why = String(error?.message || error || "That could not be done.");
    } finally {
      setSending(false);
    }
    if (why) setSaid(why);
  };
  return createPortal(
    <dialog ref={dialog} data-proposal-box="true" className="ef-proposal" aria-labelledby="ef-proposal-title"
      onKeyDown={event => event.stopPropagation()} onCancel={event => {
        event.preventDefault();
        event.stopPropagation();
        if (!sending) onCancel();
      }}>
      <header>
        <h2 id="ef-proposal-title" ref={title} tabIndex={-1}>{review ? "Review proposal" : "Propose a deal"}</h2>
        <div className="ef-proposal-recipient">{Flag && <Flag country={counterpart} />}<strong data-no-translate>{counterpart}</strong></div>
      </header>
      <div className="ef-proposal-body" onChange={() => setSaid("")}>
        {review ? <AgreementDocument record={{ ...requested, parties, date, title: requested?.title.split(" - ")[0] || "Proposed terms" }}
          viewer={player} world={world} date={date} Flag={Flag} state="Draft" category="Proposal">
          {requested && <EffectList effects={requested.effects} parties={parties} world={world} date={date}/>}
          <p data-no-translate style={{ whiteSpace: "pre-wrap" }}>{proposal}</p>
        </AgreementDocument> : <>
          <label className="ef-proposal-text">Your proposal
            <textarea rows={4} maxLength={PROPOSAL_MOST} value={text}
              placeholder="What should each side agree to?"
              onChange={event => setText(event.target.value)} />
          </label>
          {military && <DefenceTerms world={world} value={rights} onChange={setRights} disabled={sending || busy}
            sender={parties[0]} host={parties[1]} reverse={reverse} onReverse={v => { setReverse(v); setRights(); }}
            air={airOn()} navy={naviesOn()} wars={wars} hostile={atOdds(world, player, counterpart)} />}
          {rights && <label className="ef-proposal-term">Duration in months
            <input type="number" min={0} max={600} step={1} placeholder="Indefinite"
              value={months || ""} onChange={event => setMonths(Number(event.target.value))} disabled={sending || busy} />
          </label>}
        </>}
      </div>
      <footer>
        {said && <div role="alert">{said}</div>}
        <button type="button" disabled={sending} onClick={onCancel}>Cancel</button>
        {review && <button type="button" disabled={sending} onClick={() => { setReview(false); setSaid(""); }}>Edit</button>}
        <button key={String(review)} type="button" className="ef-proposal-next" data-proposal-send={review || undefined}
          disabled={sending || busy || !proposal} onClick={proceed}>{review ? "Send proposal" : "Review proposal"}</button>
      </footer>
    </dialog>, document.body);
};

// A treaty drafted in the chat.
//   offer     a world.treatyOffers entry drafted by a leader (`drafted`)
//   viewer    the player's country
//   onAnswer  (op, offer) => Promise<string>
export const TreatyCard = ({ offer, viewer, onAnswer, world, date, Flag }) => {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const mine = fold(offer?.from) === fold(viewer);
  const toMe = fold(offer?.to) === fold(viewer);
  const open = offer?.status === "open";
  const act = async (op) => {
    if (busy) return;
    setBusy(true);
    setError("");
    let why = "";
    try {
      why = (await onAnswer?.(op, offer)) || "";
    } catch (err) {
      why = String(err?.message || err || "That could not be done.");
    } finally {
      setBusy(false);
    }
    if (why) setError(why);
  };
  const state = open ? (mine ? "Waiting for their answer" : "Pending signature") : TREATY_STATUS_LABELS[offer?.status] ?? "";
  return (
    <div role="group" data-treaty-card={offer?.id}>
      <AgreementDocument record={offer} viewer={viewer} world={world} date={date} Flag={Flag}
        state={state} category={kindOf(offer?.type)} actions={<>
      {error ? <div role="alert" style={{ color: "#fca5a5" }}>{error}</div> : null}
      {open && toMe ? (
        <div style={{ display: "flex", gap: "0.5rem" }}>
          <button type="button" className="oh-tap ef-sign" disabled={busy} onClick={() => act("sign")} style={buttonStyle(true, busy)}>Sign</button>
          <button type="button" className="oh-tap" disabled={busy} onClick={() => act("decline")} style={buttonStyle(false, busy)}>Decline</button>
        </div>
      ) : null}
      {open && mine ? (
        <div style={{ display: "flex", gap: "0.5rem" }}>
          <button type="button" className="oh-tap" disabled={busy} onClick={() => act("withdraw")} style={buttonStyle(false, busy)}>Withdraw</button>
        </div>
      ) : null}
        </>}>
        <EffectList effects={offer?.effects} parties={offer?.parties} world={world} date={date}/>
      </AgreementDocument>
    </div>
  );
};

// The agreements in force between the player and the other side of a chat, with their effects and End.
export const AgreementsInForce = ({ agreements = [], onEnd, world, viewer, date, Flag }) => {
  const [armed, setArmed] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  if (!agreements.length) return null;
  const end = async (agreement) => {
    if (busy) return;
    if (armed !== agreement.id) {
      setArmed(agreement.id);
      return;
    }
    setBusy(agreement.id);
    setError("");
    let why = "";
    try {
      why = (await onEnd?.(agreement)) || "";
    } catch (err) {
      why = String(err?.message || err || "That could not be done.");
    } finally {
      setBusy("");
      setArmed("");
    }
    if (why) setError(why);
  };
  return (
    <div data-agreements-in-force="true">
      {agreements.map((agreement) => {
        const ending = armed === agreement.id;
        return (
          <AgreementDocument key={agreement.id} record={agreement} world={world} viewer={viewer}
            date={date} Flag={Flag} active category={kindOf(agreement.type)}
            state={agreement.status === "suspended" ? "Suspended" : "In force"}
            actions={<button
              type="button"
              className="oh-tap"
              disabled={!!busy}
              onClick={() => end(agreement)}
              onBlur={() => setArmed((value) => (value === agreement.id ? "" : value))}
              style={{ ...buttonStyle(false, busy === agreement.id), flex: "0 0 auto", minHeight: "2.1rem", borderColor: ending ? "#f87171" : "var(--oh-ui-line, rgba(255,255,255,0.18))", color: ending ? "#fca5a5" : "var(--oh-ui-text, #e7e9ea)" }}
            >{ending ? "Confirm end" : "End agreement"}</button>}>
            <EffectList effects={agreement.effects} parties={agreement.parties} world={world} date={date}/>
          </AgreementDocument>
        );
      })}
      {error ? <div role="alert" style={{ color: "#fca5a5", fontSize: "0.66rem" }}>{error}</div> : null}
    </div>
  );
};

export function AgreementHistory({record, world, date, viewer, Flag}) {
  return <AgreementDocument record={record} world={world} date={date} viewer={viewer} Flag={Flag}
    category={kindOf(record.type)} state={[TREATY_STATUS_LABELS[record.status] || record.status,record.endedDate].filter(Boolean).join(" · ")}>
    <EffectList effects={record.effects} parties={record.parties} world={world} date={record.startedDate || date}/>
  </AgreementDocument>;
}

// Why a treaty could not be done, in words for the player.
export const TREATY_REASON_TEXT = Object.freeze({
  "not-open": "That treaty is no longer on the table.",
  "stale-offer": "The terms have changed. Ask for a new offer.",
  "parties": "Only the two countries in this chat can agree to these terms.",
  "stale-actor": "The campaign changed. Send a new proposal.",
  "diplomatic-authority": "One government currently lacks the power to make this treaty decision. Talks can continue.",
  "defence-invalid": "No military rights granted. Ask for exact permissions, force limits and both countries.",
  "volunteer-side": "You already support a different side in this conflict.",
  "volunteer-limit": "The volunteer request exceeds the scenario limit. Check the number of divisions.",
  "defence-war": "Volunteers require a current war that involves the host and excludes the sender.",
  "unread": "No treaty was recorded. Ask for a formal offer with specific terms.",
  "not-yours": "That is not yours to answer.",
  "at-war": "You are at war with each other now.",
});
export const treatyReasonText = (reason) => TREATY_REASON_TEXT[reason] ?? (reason ? "That could not be done." : "");
