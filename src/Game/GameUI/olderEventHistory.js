/*! Open Historia - read-only historical event browsing. AGPL-3.0-or-later. */
import { historyEntryCoversDate, isManualTimelineEvent } from "../../runtime/manualEventTimeline.js";
import { compareGameDates, isGameDate, compareGameDatesNewestFirst } from "../../runtime/gameDates.js";
import { eventMatchesSearch } from "./eventsWorkspace.js";

export const OLDER_EVENT_PAGE_SIZE = 15;

// The turn index is only a recent navigation window, not the event ledger.
// Do not infer old round numbers, restore points, or missing events.
export const olderLedgerEvents = (events, history, unseen = new Set()) => {
    const keptIds = new Set((Array.isArray(history) ? history : []).flatMap(entry => Array.isArray(entry?.eventIds) ? entry.eventIds : []));
    return (Array.isArray(events) ? events : [])
        .map((event, index) => ({ event, index }))
        .filter(({ event }) => typeof event?.id === "string" && event.id && !keptIds.has(event.id) && !unseen.has(event.id))
        .sort((a, b) => compareGameDatesNewestFirst(a.event.date, b.event.date) || b.index - a.index)
        .map(({ event }) => event);
};

// Old saves may have ambiguous ids; never pick one of them as a link target.
export const uniqueLedgerEvent = (events, id) => {
    if (!id) return null;
    const matches = (Array.isArray(events) ? events : []).filter(event => event?.id === id);
    return matches.length === 1 ? matches[0] : null;
};

export const filterOlderEvents = (events, query = "", category = "") => {
    return events.filter(event => (!category || (Array.isArray(event.tags) && event.tags.includes(category))) &&
        eventMatchesSearch(event, query));
};

export const olderEventPage = (events, index = 0) => {
    const page = Math.min(Math.max(0, Math.floor(Number(index) || 0)), Math.max(0, Math.ceil(events.length / OLDER_EVENT_PAGE_SIZE) - 1));
    return events.slice(page * OLDER_EVENT_PAGE_SIZE, (page + 1) * OLDER_EVENT_PAGE_SIZE);
};

// The canonical commit sequence is also the undo/stale-write generation. Do
// not rewrite it to make an Events page. A completed same-day scene belongs
// after the cards of the preceding time skip, with its own durable commit.
// Walk oldest to newest, joining only proven consecutive same-day records;
// never merge two genuine skips just because they share a calendar date.
export const projectTimelineHistory = (history, events, unseen = new Set()) => {
    const pages = [];
    for (const entry of (Array.isArray(history) ? history : []).slice().reverse()) {
        if (!entry || typeof entry !== "object") continue;
        const earlier = pages.at(-1);
        const date = entry?.toDate || entry?.date;
        const previousDate = earlier?.toDate || earlier?.date;
        const round = Number(entry?.round);
        const previousRound = Number(earlier?.latestCommitRound ?? earlier?.round);
        if (entry?.mode === "interactive" && earlier && date && entry.fromDate === date
            && previousDate === date && Number.isInteger(round) && round > 0
            && Number.isInteger(previousRound) && previousRound > 0 && round === previousRound + 1
            && (["jump", "auto", "interactive"].includes(earlier.mode))) {
            pages[pages.length - 1] = {
                ...earlier,
                date: entry?.date || earlier.date,
                toDate: entry?.toDate || earlier.toDate,
                round: earlier.round,
                latestCommitRound: round,
                sceneAppendCount: (earlier.sceneAppendCount || 0) + 1,
                fromDate: earlier.fromDate,
                eventIds: [...new Set([...(earlier.eventIds ?? []), ...(entry.eventIds ?? [])])],
                filedEvents: [...(earlier.filedEvents ?? []), ...(entry.filedEvents ?? [])],
            };
        } else {
            pages.push(entry);
        }
    }
    return placeAuthoredCards(pages.reverse(), events, unseen);
};

// The ledger owns authored dates. Same-day GM records can follow the page
// the reader opens, and older saves may have no link at all. Only project
// unique authored cards. Keep simulation order and the actual undo log intact.
function placeAuthoredCards(pages, events, unseen) {
    if (!Array.isArray(events)) return pages;
    const ledger = new Map();
    for (const event of events) {
        if (event?.id) ledger.set(event.id, ledger.has(event.id) ? null : event);
    }
    const cards = new Map([...ledger].filter(([, event]) => event && isGameDate(event.date)
        && (isManualTimelineEvent(event) || event.source === "game-master" || event.source === "gm-console")));
    const result = [];
    const originals = new Map();
    for (const page of pages) {
        const ids = Array.isArray(page?.eventIds) ? page.eventIds : [];
        const authored = ["manual-event", "game-master"].includes(page.mode)
            || ["manual", "gm-console"].includes(page.source);
        if (authored) for (const id of ids) originals.set(id, page);
        const kept = ids.filter(id => !cards.has(id) && (!authored || ledger.has(id)));
        if (authored && !kept.length) continue;
        result.push(kept.length === ids.length ? page : { ...page, eventIds: kept });
    }
    const byDate = new Map();
    for (const [id, event] of cards) {
        const group = byDate.get(event.date) ?? [];
        group.push(id);
        byDate.set(event.date, group);
    }
    for (const [date, ids] of byDate) {
        // The end of one skip is also the start of the next. Keep cards
        // made on that day with the completed turn, outside the new reveal.
        let index = result.findIndex(page => (page.toDate || page.date) === date);
        if (index < 0) index = result.findIndex(page => historyEntryCoversDate(page, date));
        if (index < 0) {
            const original = originals.get(ids[0]);
            const at = result.findIndex(page => compareGameDates(page.toDate || page.date, date) < 0);
            result.splice(at < 0 ? result.length : at, 0, {
                mode: original?.mode || "manual-event", source: original?.source || "manual",
                round: original?.round, date, fromDate: date, toDate: date, eventIds: ids,
                authoredCards: true,
            });
            continue;
        }
        const page = result[index];
        const eventIds = [...(page.eventIds ?? [])];
        const at = eventIds.findIndex(id => {
            const other = ledger.get(id)?.date;
            return isGameDate(other) && compareGameDates(other, date) > 0;
        });
        // The first id keys the durable disclosure cursor. While a reveal
        // is pending, keep that key and the unread suffix intact.
        const firstHidden = eventIds.findIndex(id => unseen.has(id));
        const sorted = at < 0 ? eventIds.length : at;
        const insert = firstHidden < 0 ? sorted : Math.max(1, Math.min(firstHidden, sorted));
        eventIds.splice(insert, 0, ...ids);
        result[index] = { ...page, eventIds, authoredCards: true };
    }
    return result;
}
