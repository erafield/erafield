/*! erafield | War Room conversation with the generals. AGPL-3.0-or-later (see LICENSE). */
import React, { useId, useLayoutEffect, useRef } from "react";
import { commandTitle } from "../../runtime/fronts/command.js";
import { formatGameDateReadable } from "../../runtime/gameDates.js";
import { WarBadge, WarIcon } from "./WarAtlasKit.jsx";
import "./generalsChat.css";

function Message({ line, nameOf, armyOf }) {
  const own = line.who === "";
  const general = !own && nameOf(line.who);
  return (
    <article className="egc-line" data-ef-speaker={own ? "you" : line.who}>
      <div className="egc-by">
        {own ? <>You</> : <>
          <WarBadge number={line.who + 1} size="1.25em" />
          <div className="egc-command" data-no-translate>
            <strong>{armyOf(line.who)}</strong>
            {general && <span>{general}</span>}
          </div>
        </>}
      </div>
      <div className="egc-text" data-no-translate>{line.text}</div>
    </article>
  );
}

// Only the front record supplies history. Unsent and failed lines belong to
// this request alone and must never appear in a different front's thread.
export function GeneralsChat({
  atlas, tab, conversation, showTalk, talk, sending, took, failure, name, nameOf, allowProposal,
  input, setInput, say, locked, generals, OrderWord, placeName, offline, frozen, drafts,
}) {
  const [proposal,setProposal]=React.useState(false);
  const threadId = useId();
  const thread = useRef(null);
  const toggle = useRef(null);
  const expanded = !atlas || conversation;
  const visible = !atlas || tab === "orders";
  const pending = sending?.battlefield === name ? sending : null;
  const failed = !pending && failure?.battlefield === name ? failure : null;
  const last = talk.findLast(line => line.who !== "");
  const armyOf = command => generals.find(g => g.command === command)?.army || commandTitle(command);
  const blocked = locked || frozen || drafts || !generals.length || Boolean(sending);
  const send = text => {
    if (blocked || !text.trim()) return;
    if (atlas) showTalk(true);
    say(text,proposal && allowProposal && text !== "Report on the front");
  };

  // The persisted history has a line cap. When it's full, a new reply
  // changes the tail even though the number of messages stays the same.
  const tail = talk.at(-1);
  useLayoutEffect(() => {
    const box = thread.current;
    if (box && visible && expanded) box.scrollTop = box.scrollHeight;
  }, [visible, expanded, name, pending, failed, took, talk.length, tail?.who, tail?.at, tail?.text]);

  return (
    <section className={["egc", atlas ? "ewa-chat" : "egc-phone"].join(" ")} data-ef-generals=""
      data-expanded={expanded} hidden={!visible} aria-label="Generals">
      <div className="egc-head">
        {atlas ? (
          <button type="button" ref={toggle} className="egc-toggle" aria-label="Conversation with your generals"
            aria-controls={threadId} aria-expanded={expanded} onClick={() => showTalk(!expanded)}>
            <WarIcon name="chat" size="1.15em" />
            <strong>Generals</strong>
            <WarIcon name="caret" size="1em" className="egc-caret" />
          </button>
        ) : <strong>Generals</strong>}
        {allowProposal && expanded && <button type="button" className="egc-report egc-plan" disabled={blocked} aria-pressed={proposal} onClick={()=>setProposal(!proposal)}>Plan only</button>}
        {offline && !proposal && <span className="egc-local">Local staff</span>}
        {offline && !proposal && !blocked && !input.trim() && (
          <button type="button" className="egc-report" data-ef-front-report=""
            onClick={() => send("Report on the front")}>Front report</button>
        )}
      </div>
      {!expanded && (pending || failed || last) && (
        <button type="button" className="egc-preview" onClick={() => showTalk(true)} aria-controls={threadId}>
          {pending ? <>The generals are conferring.</> : failed ? <>Message failed. View and retry</> : <>
            <strong data-no-translate>{last.at && formatGameDateReadable(last.at, "D MMM") + " · "}{armyOf(last.who)}</strong>
            <span data-no-translate>{last.text}</span>
          </>}
        </button>
      )}
      <div id={threadId} className="egc-history" data-ef-thread="" ref={thread} hidden={!expanded}
        role="log" tabIndex={0} aria-label="Messages with your generals" aria-live="polite">
        {!talk.length && !pending && !failed && (
          <div className="egc-intro">
            <strong data-no-translate>{name}</strong>
            {offline ? <>Ask about the front, an army, supply or command. Use the map to issue orders.</>
              : <>Ask for an assessment or give an order. Accepted orders take effect when time advances.</>}
          </div>
        )}
        {talk.map((line, i) => (
          <React.Fragment key={i + "/" + line.who}>
            {line.at && talk[i - 1]?.at !== line.at && (
              <div className="egc-date" data-no-translate>{formatGameDateReadable(line.at, "D MMM YYYY") || line.at}</div>
            )}
            <Message line={line} nameOf={nameOf} armyOf={armyOf} />
          </React.Fragment>
        ))}
        {(pending || failed) && <Message line={{ who: "", text: (pending || failed).text }} nameOf={nameOf} />}
        {pending && <div role="status" className="egc-status">The generals are conferring.</div>}
        {failed && (
          <div role="alert" className="egc-failure">
            <strong>The generals could not be reached.</strong>
            {failed.reason && <div data-no-translate>{failed.reason}</div>}
            <button type="button" disabled={blocked || Boolean(input.trim())} onClick={() => send(failed.text)}>Try again</button>
          </div>
        )}
        {!pending && !failed && took.length > 0 && (
          <div role="status" className="egc-receipt">
            <strong>Accepted orders</strong>
            {took.map(order => (
              <div key={order.command}>
                <span data-no-translate>{armyOf(order.command)}</span>
                {" · "}<OrderWord order={order.order} />
                {order.objective && <> toward <span data-no-translate>{placeName(order.objective)}</span></>}
              </div>
            ))}
            <small>Carried out when time next passes.</small>
          </div>
        )}
      </div>
      {frozen || drafts || !generals.length ? (
        <div className="egc-lock">
          {frozen ? <>Chat is paused during the ceasefire.</> : drafts ? <>Issue or discard draft routes to chat.</>
            : <>No generals are assigned here.</>}
        </div>
      ) : (
        <form onSubmit={event => { event.preventDefault(); send(input); }}>
          <textarea
            value={input} rows={atlas ? 1 : 2} maxLength={700} disabled={blocked}
            onChange={event => setInput(event.target.value)}
            onFocus={() => { if (atlas) showTalk(true); }}
            onKeyDown={event => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                if (!event.repeat) send(input);
              }
              if (atlas && event.key === "Escape") {
                event.preventDefault();
                showTalk(false);
                toggle.current?.focus();
              }
            }}
            placeholder={proposal ? "Propose a plan toward a city…" : offline ? "Ask your generals..." : "Speak to your generals..."}
            aria-label="Speak to your generals" />
          <button type="submit" className="oh-tap" disabled={blocked || !input.trim()} title="Send" aria-label="Send">
            <WarIcon name="send" size="1.25em" />
          </button>
        </form>
      )}
    </section>
  );
}
