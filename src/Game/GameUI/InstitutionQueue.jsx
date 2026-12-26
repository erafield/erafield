/*! erafield — member briefing topics before a formal proposal. AGPL-3.0-or-later. */
import React from "react";
import { isSharedMultiplayerSession } from "../../multiplayer/client/sharedGameBridge.js";
import { useRuntimeState } from "../../runtime/useRuntimeState.js";
import { resolveCanonicalInstitutionIssue } from "../../runtime/institutionIssueRouting.js";
import { formatGameDateReadable } from "../../runtime/gameDates.js";
import "./institutionQueue.css";

export default function InstitutionQueue({ topics, world, gameDate, onCouncil, busy }) {
  const events = useRuntimeState("events");
  return <section className="ef-institution-queue">
    <header>
      <strong className="ia-label">Awaiting discussion</strong>
      <p>{isSharedMultiplayerSession()?"No vote is required.":"Opening a discussion asks an AI delegation to speak first. No vote is required."}</p>
    </header>
    {topics.map((item, index) => {
      const source = resolveCanonicalInstitutionIssue({world, events, date:gameDate, issueRef:item.issueRef});
      return <details key={item.issueRef} open={index === 0}>
        <summary><strong>{item.focus}</strong>
          {item.date && <time dateTime={item.date}>{formatGameDateReadable(item.date) || item.date}</time>}
        </summary>
        {source?.summary && <p>{source.summary}</p>}
        {source?.participants.length > 0 && <p>{source.participants.join(" · ")}</p>}
        <button type="button" className="oh-ic-text-action" disabled={busy} onClick={()=>onCouncil(item)}>Open discussion</button>
      </details>;
    })}
  </section>;
}
