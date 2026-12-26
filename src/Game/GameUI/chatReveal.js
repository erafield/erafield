/*! Open Historia — saying a group turn a line at a time © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Run the tests: node --test src/Game/GameUI/chatReveal.test.js
//
// The timing of a group turn said a line at a time (AI/chatActions.js
// planChatReveal). The first step is said when the turn arrives; each later one
// waits `pauseMs` while its speaker is shown typing, then is said. `pauseMs`
// may be a number or a function, so the panel can choose a fresh delay per line.
// The panel (chat.jsx) says a step by writing it into the thread, so a step not said yet
// exists only here — and stopping, when the player cuts in or leaves the
// thread, hands back what is left, for the panel to drop or to say at once.
//
// Import-free, with the clock passed in, so the timing is tested under node.

// `onTyping(step)` is called when a step's speaker starts typing, and with null
// when nobody is; `onSay(step)` says a step and returns false when it could not
// (the turn then ends: nothing after it can be said either); `onEnd()` is called
// once, however the turn ends.
export const startChatReveal = ({
    steps = [],
    pauseMs = 0,
    moderated = false,
    onTyping = () => {},
    onSay = () => true,
    onEnd = () => {},
    schedule = setTimeout,
    cancel = clearTimeout,
} = {}) => {
    const left = Array.isArray(steps) ? [...steps] : [];
    let timer = null;
    let running = true;

    const end = () => {
        running = false;
        timer = null;
        onTyping(null);
        onEnd();
    };
    // A turn has already been generated. Only delivery waits for the player.
    let generation = 0;
    const advance = () => {
        if (!running || !left.length) return;
        generation++;
        if (timer !== null) cancel(timer);
        timer = null;
        if (onSay(left.shift()) === false) { left.length = 0; end(); return; }
        typeNext();
    };
    const typeNext = () => {
        if (!running) return;
        if (!left.length) { end(); return; }
        onTyping(left[0]);
        if (moderated) return;
        const id = ++generation;
        const requestedPause = typeof pauseMs === "function" ? pauseMs(left[0]) : pauseMs;
        const delay = Number.isFinite(Number(requestedPause)) ? Math.max(0, Number(requestedPause)) : 0;
        timer = schedule(() => {
            if (id !== generation) return;
            timer = null;
            advance();
        }, delay);
    };
    typeNext();

    return {
        get running() { return running; },
        get moderated() { return moderated; },
        allow(step) {
            if (moderated && step === left[0]) advance();
        },
        setModerated(value) {
            if (!running || moderated === value) return;
            moderated = value;
            generation++;
            if (timer !== null) cancel(timer);
            timer = null;
            typeNext();
        },
        // Ends the turn where it stands and hands back the steps not said yet.
        stop() {
            if (!running) return [];
            if (timer !== null) cancel(timer);
            const rest = left.splice(0);
            end();
            return rest;
        },
    };
};

// The log a step is written onto. The thread as the panel holds it now, when
// that still has everything this turn wrote — so a vote the player cast in
// between stays under the step — and otherwise the turn's own copy. The first
// step always takes the turn's copy: it holds the player's line, which the
// stored log may not have yet.
export const logForNextStep = ({ turnLog = [], wroteAny = false, chatId, liveChatId, liveLog } = {}) => {
    const lastWritten = wroteAny ? turnLog.at(-1)?.id : "";
    if (!lastWritten || String(liveChatId) !== String(chatId) || !Array.isArray(liveLog)) return turnLog;
    return liveLog.some((event) => event?.id === lastWritten) ? liveLog : turnLog;
};

// Only gate a locally staged turn. Keep the parent authoritative for edits,
// removals and background debates. Older messages may predate stable ids.
export function councilPresentation(canonical, staged, pending) {
    if (!pending) return canonical;
    const ids = new Set(staged.map(line => line.id).filter(id => id != null).map(String));
    return canonical.filter((line, i) => line.id == null
        ? line.text === staged[i]?.text && line.speaker === staged[i]?.speaker
        : ids.has(String(line.id)));
}

// A clerk's records arrive alongside the preceding speaker, never "typing".
export function councilSteps(steps) {
    const result = [];
    for (const step of steps) {
        if (step.speaker && step.speaker.toLowerCase() !== "system") result.push({ ...step, events: [...step.events] });
        else {
            if (!result.length) result.push({ speaker: "", events: [] });
            result.at(-1).events.push(...step.events);
        }
    }
    return result;
}

// Compact consecutive ballot receipts for the same subject, on screen only.
// Keep the original text verbatim, including older records without metadata.
export function ballotGroups(entries) {
    const groups = new Map();
    let run;
    for (const { msg, index } of entries) {
        const subject = msg.role === "system" && /^.+? cast a recorded ballot on (.+)\.$/.exec(msg.text)?.[1];
        if (!subject) { run = null; continue; }
        if (subject !== run?.subject || msg.time !== run.time) {
            run = { subject, time: msg.time, lines: [msg] };
            groups.set(index, run);
        } else {
            run.lines.push(msg);
            groups.set(index, { lines: [] });
        }
    }
    return groups;
}
