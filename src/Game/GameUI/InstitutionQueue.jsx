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
      <strong>Awaiting discussion</strong>
      <p>{isSharedMultiplayerSession() ? "These topics are waiting for a delegation to speak. No vote is required." : "Opening a topic in Council requests an AI delegation’s opening statement. No vote is required."}</p>
    </header>
    {topics.map((item, index) => {
      const source = resolveCanonicalInstitutionIssue({world, events, date:gameDate, issueRef:item.issueRef});
      return <details key={item.issueRef} open={index === 0}>
        <summary><strong>{item.focus}</strong>
          {item.date && <time dateTime={item.date}>{formatGameDateReadable(item.date) || item.date}</time>}
        </summary>
        {source?.summary && <p>{source.summary}</p>}
        {source?.participants.length > 0 && <p>{source.participants.join(" · ")}</p>}
        <button type="button" className="oh-ic-text-action" disabled={busy} onClick={()=>onCouncil(item)}>Open Council</button>
      </details>;
    })}
  </section>;
}
