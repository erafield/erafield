import { projectChatThread, threadAsSeenBy } from "../../runtime/chatThreads.js";
import { isChatVisibleTo } from "./chatVisibility.js";

const key = (name) => String(name ?? "").trim().toLowerCase();

// A shared request must satisfy every seat, even when only one speaker was tagged.
// A guest projection has already made its viewer implicit. A stored owner, when
// present, still owns the original thread after hosting stops.
export const sharedChatView = ({ entry, events, table, implicitOwner, projected = projectChatThread(events) }) => {
  const hidden = { messages: [], polls: [] };
  const owner = key(entry.player) || key(implicitOwner);
  const retired = new Set((entry.retiredFor ?? []).map(key));
  if (!owner || !table.length || table.some((name) => !key(name) || retired.has(key(name)))) return hidden;
  const readers = table.filter((name) => key(name) !== owner);
  if (!readers.every((name) => isChatVisibleTo(projected, name))) return hidden;

  // Intersect the actual event windows. Current membership alone cannot say
  // who was present before a join or during a temporary absence.
  let { messages, polls } = projected;
  for (const name of readers) {
    if (!messages.length && !polls.length) break;
    const seen = threadAsSeenBy(events, name);
    const ids = new Set(seen.messages.map((line) => line.id));
    messages = messages.filter((line) => ids.has(line.id));
    if (polls.length) {
      // A known poll can acquire a private option or vote while a seat is away.
      // Compare the entire canonical projection before quoting its tally.
      const known = new Set(seen.polls.map((poll) => JSON.stringify(poll)));
      polls = polls.filter((poll) => known.has(JSON.stringify(poll)));
    }
  }
  return { messages, polls };
};

// Apply the same rule to the transcript, structured terms and reply authority.
// Older proposals with no message link can be discussed by the two parties alone.
export const sharedPeaceOffer = (offer, tableId, table, shownMessages) => {
  if (!tableId || offer?.chatId !== tableId) return false;
  if (offer.messageId) return shownMessages.some((message) => message.id === offer.messageId);
  const seats = new Set(table.map(key));
  return seats.size === 2 && key(offer.from) !== key(offer.to) && seats.has(key(offer.from)) && seats.has(key(offer.to));
};
