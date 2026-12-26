/*! erafield — external diplomatic correspondence. AGPL-3.0-or-later. */
import React, { useEffect, useRef, useState } from "react";
import { sendOfficeLetter } from "../AI/institutionCorrespondence.js";
import { correspondenceFor, MAX_LETTER } from "../../runtime/institutionCorrespondence.js";
import { formatGameDateReadable } from "../../runtime/gameDates.js";
import "./institutionOffice.css";

export default function InstitutionOffice({ world, player, institution, onSaved, playerFlag, onCouncil, Emblem }) {
  const [draft,setDraft] = useState("");
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const [receipt,setReceipt] = useState(null);
  const pending = useRef(null);
  const end = useRef(null);
  const rows = correspondenceFor(world,institution.id,player);
  useEffect(() => () => pending.current?.abort(), []);
  useEffect(() => { if(rows?.length||receipt)end.current?.scrollIntoView({block:"nearest"}); }, [rows?.length, receipt]);
  useEffect(() => {
    if (receipt && rows?.length !== receipt.index) setReceipt(null);
  }, [rows?.length, receipt]);
  if (!rows) return <p role="alert">Could not read this correspondence.</p>;
  const messages = receipt && rows.length === receipt.index ? [...rows, receipt.exchange] : rows;
  const submit = async e => {
    e.preventDefault();
    if (pending.current || !draft.trim()) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setError("");
    try {
      const exchange = await sendOfficeLetter({player, institutionId:institution.id, text:draft, signal:controller.signal});
      if (controller.signal.aborted) return;
      setReceipt({exchange, index:rows.length});
      setDraft("");
      onSaved?.();
    } catch (problem) {
      if (!controller.signal.aborted) setError(problem?.message || "Could not reach the diplomatic office.");
    } finally {
      pending.current = null;
      setBusy(false);
    }
  };
  return <section className="ef-institution-office" aria-label="External correspondence">
    <header>
      <h2>{institution.shortName || institution.name} diplomatic office</h2>
      <div className="ia-card ia-stack"><strong>Your message goes to the office, outside the Council.</strong>
        <p>Replies do not bind the members.</p>
        {onCouncil&&<button type="button" onClick={onCouncil}>Address member governments instead →</button>}
      </div>
    </header>
    <div role="log" aria-live="polite">
      {!messages.length && <p>No correspondence yet.</p>}
      {messages.map(({date, question, reply}, index) => <article key={index}>
        <time>{formatGameDateReadable(date)}</time>
        <div className="ef-ia-correspondent">{playerFlag}<div><strong>{player}</strong><p>{question}</p></div></div>
        <div className="ef-ia-correspondent">{Emblem && <Emblem institution={institution} size={36}/>}<div><strong>{institution.name}</strong><p>{reply}</p></div></div>
      </article>)}
      <div ref={end} />
    </div>
    <form onSubmit={submit}>
      <strong>From {player}</strong>
      <textarea aria-label="Diplomatic message" placeholder="Write a diplomatic message…" rows={4}
        maxLength={MAX_LETTER} value={draft} disabled={busy} onChange={e=>setDraft(e.target.value)}/>
      {error && <p role="alert">{error}</p>}
      <footer>
        <small>Send shares this message, recent correspondence and relevant public events with your AI provider.</small>
        {busy ? <button type="button" onClick={()=>pending.current?.abort()}>Cancel</button>
          : <button type="submit" disabled={!draft.trim()}>Send to {institution.shortName || institution.name}</button>}
      </footer>
    </form>
  </section>;
}
