// Feed refreshes read the same campaign as a turn, but only need a news digest.
// Keep the full scenario, event history and the player's templates on disk intact.
export const isVoxFeed = (task) => task === "rostraFeed" || task === "placeFeed";

export const feedHistoryOptions = {
  longEventLimit: 8,
  eventLimit: 8,
  consolidatedHistoryMaxChars: 640,
  longEventHistoryMaxChars: 3200,
  eventHistoryMaxChars: 3200,
};

const excerpt = (value, limit) => {
  const text = String(value ?? "").trim();
  if (text.length <= limit) return text;
  const head = text.slice(0, limit - 1).replace(/[\uD800-\uDBFF]$/, "");
  const end = Math.max(head.lastIndexOf("\n"), head.lastIndexOf(". "), head.lastIndexOf(" "));
  return (end > limit * 0.8 ? head.slice(0, end) : head).trimEnd() + "…";
};

// The normal ranker chooses events. A single very long story must not push
// all the other headlines (or its own headline) out of the character budget.
export const feedEventLine = (date, title, digest) =>
  "- " + date + ": " + excerpt(title, 110) + (digest ? " — " + excerpt(digest, 240) : "");

// Preserve the setting's opening, then favour rules mentioning the reader,
// the place or public reporting. Keep the chosen paragraphs in source order.
function settingExcerpt(value, focus, limit) {
  const text = String(value ?? "").trim();
  if (text.length <= limit) return text;
  const names = focus.map(name => String(name || "").trim().toLowerCase()).filter(name => name.length > 2);
  const paragraphs = text.split(/\n+|(?<=[.!?])\s+/).map(line => line.trim()).filter(Boolean);
  const chosen = new Map();
  let room = limit;
  function take(i) {
    if (chosen.has(i) || room < 60) return;
    const line = excerpt(paragraphs[i], Math.min(room - 1, 520));
    room -= line.length + 1;
    chosen.set(i, line);
  }
  take(0);
  for (const [i, line] of paragraphs.entries()) {
    if (room < 60) break;
    const lower = line.toLowerCase();
    if (names.some(name => lower.includes(name)) || /\b(?:social media|censorship|press freedom|public opinion|vox|rostra)\b/.test(lower)) take(i);
  }
  for (let i = 1; i < paragraphs.length && room >= 60; i++) take(i);
  return [...chosen].sort(([a], [b]) => a - b).map(([, line]) => line).join("\n");
}

export function compactFeedVariables(variables) {
  const next = { ...variables };
  const place = Boolean(next.placeFeedPlace);
  next.simulationRules = settingExcerpt(next.simulationRules, [next.playerPolity, next.placeFeedPlace], place ? 950 : 1850);
  for (const [key, cap] of Object.entries({
    worldBeforeRoundOne: place ? 410 : 850,
    worldBeforeRoundOneText: place ? 410 : 850,
    canonicalWarContext: place ? 550 : 950,
    groupsContext: 500, playerGroupContext: 320,
    placeFeedPlaceDetails: 850, placeFeedRostra: 750,
  })) {
    if (key in next) next[key] = excerpt(next[key], cap);
  }
  return next;
}

// A compatible provider can report a rejected output format inside a 200
// response. Only explicit format failures should advance the normal ladder.
export function feedFormatRejected(task, mode, error) {
  if (!isVoxFeed(task) || !error?.providerRefusal || error.providerRefusal.busy || error.name === "AbortError") return false;
  const detail = error.providerRefusal.detail || "";
  if (mode === "json_schema" || mode === "json_object") {
    return /(?:response[_ -]?format|json[_ -]?(?:schema|object)).{0,80}(?:unsupported|not supported|invalid)|(?:does not support|unsupported|invalid).{0,40}(?:response[_ -]?format|json[_ -]?(?:schema|object))/i.test(detail);
  }
  if (mode !== "tool") return false;
  return /(?:tool|function)[ _-]*(?:call|arguments?|calling|use|choice|s)?[^.\n]{0,80}(?:could not be parsed|failed to parse|not supported|unsupported|invalid json)|(?:cannot parse|failed to parse|unsupported|invalid|does not support)\s+(?:a |the )?(?:tool|function)[ _-]*(?:calls?|arguments?|calling|use|choice|s)\b/i.test(detail);
}
