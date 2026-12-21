// An opt-in, standalone rule travels with the scenario's existing plain text.
// Only an unambiguous per-event range is machine-readable. Conditional prose,
// prompts about other writing and arbitrary player text remain untouched.
const rangeLine = /^[ \t]*(?:Each|Every) event description must be (?:between (\d+) and (\d+)|(\d+)[ \t]*[-–][ \t]*(\d+)) (?:English )?words(?:, including the final event)?\.?[ \t]*$/gim;

export const validEventRange = (min, max) =>
  Number.isSafeInteger(min) && Number.isSafeInteger(max) && min > 0 && max >= min;

export function readEventRange(rules) {
  const matches = [...String(rules ?? "").matchAll(rangeLine)];
  if (!matches.length) return null;
  const [line] = matches;
  const min = Number(line[1] ?? line[3]), max = Number(line[2] ?? line[4]);
  if (matches.length !== 1 || !validEventRange(min, max)) return { conflict: true };
  return { min, max, start: line.index, end: line.index + line[0].length };
}

export function setEventRange(rules, range) {
  const current = readEventRange(rules);
  if (current?.conflict || (range && !validEventRange(range.min, range.max))) return rules;
  const line = range ? "Each event description must be between " + range.min + " and " + range.max + " words, including the final event." : "";
  if (!current) return line && rules ? line + (rules.includes("\r\n") ? "\r\n" : "\n") + rules : line;
  if (range && range.min === current.min && range.max === current.max) return rules;
  const before = rules.slice(0, current.start);
  const after = rules.slice(current.end);
  if (!range) return after ? before + after.replace(/^\r?\n/, "") : before.replace(/\r?\n$/, "");
  // A custom rule may specify English or use its author's own spacing.
  // The recognized grammar contains exactly two numbers.
  const numbers = [range.min, range.max];
  return before + rules.slice(current.start, current.end).replace(/\d+/g, () => String(numbers.shift())) + after;
}

export function eventWritingReminder(brief, range) {
  if (!range || range.conflict) return brief;
  const { min, max } = range;
  // Models tend to undershoot. Keep the aim inside the chosen range.
  const aim = max - Math.round((max - min) / 6);
  return brief + "\nEach description alone: " + min + "-" + max + " words. Aim for " + aim + ".";
}

// Diagnostics only. A missed prose target must never reroll a valid turn.
export function checkEventLengths(events, range) {
  if (!range || range.conflict) return null;
  const words = events.map(event => (String(event?.description ?? "").match(/\S+/gu) ?? []).length);
  return { min: range.min, max: range.max, words,
    outside: words.filter(n => n < range.min || n > range.max).length };
}
