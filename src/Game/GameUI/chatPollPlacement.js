/*! Open Historia - place canonical conversational ballots in transcript history.
 * A poll is already an event in the thread. This is a read-only presentation
 * projection: no duplicate events, no manufactured votes, no reordered history.
 */
const clean = (value) => String(value ?? "").trim();
const list = (value) => Array.isArray(value) ? value : [];

/**
 * Locate each poll_created event against the visible message window.
 *
 * The creator's poll appears after the most recent message in the canonical
 * event sequence. When that message is outside the window, we DO NOT move
 * the old poll to the bottom: the caller may instead show a small "earlier
 * votes" affordance. Polls without a surviving creation event remain visible
 * in a clearly marked legacy/unlinked section, never falsely dated.
 */
export const placeChatPolls = ({
  events = [],
  polls = [],
  visibleMessageIds = [],
  allMessageIds = [],
  unrevealedMessageIds = [],
} = {}) => {
  const byMessage = new Map();
  const before = [];
  const hidden = [];
  const legacy = [];
  const visible = new Set(list(visibleMessageIds).map(clean).filter(Boolean));
  const known = new Set(list(allMessageIds).map(clean).filter(Boolean));
  const unrevealed = new Set(list(unrevealedMessageIds).map(clean).filter(Boolean));
  const source = new Map(list(polls).filter((poll) => clean(poll?.id)).map((poll) => [clean(poll.id), poll]));
  const placed = new Set();
  let lastMessageId = "";
  const log = list(events);
  const firstVisibleMessageIndex = log.findIndex((event) =>
    event?.kind === "message" && visible.has(clean(event.id)));

  for (let index = 0; index < log.length; index += 1) {
    const event = log[index];
    if (event?.kind === "message") {
      lastMessageId = clean(event.id);
      continue;
    }
    if (event?.kind !== "poll_created") continue;
    const id = clean(event.pollId);
    const poll = source.get(id);
    if (!poll || placed.has(id)) continue;
    placed.add(id);

    if (!lastMessageId) {
      // A creation record preceding the first message belongs to the top of
      // the full transcript, not the top of a later truncated history window.
      if (firstVisibleMessageIndex > index && known.size > visible.size) hidden.push(poll);
      else before.push(poll);
    } else if (visible.has(lastMessageId)) {
      byMessage.set(lastMessageId, [...(byMessage.get(lastMessageId) || []), poll]);
    } else if (known.has(lastMessageId) || unrevealed.has(lastMessageId)) {
      hidden.push(poll);
    } else {
      // The source message cannot be resolved in this projection. Do not
      // invent a chronological anchor or silently bury an open ballot.
      legacy.push(poll);
    }
  }

  for (const [id, poll] of source) {
    if (!placed.has(id)) legacy.push(poll);
  }
  return { byMessage, before, hidden, legacy };
};
