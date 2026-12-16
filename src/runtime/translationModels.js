/*! Open Historia — which languages a translation model on the device covers © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// What no language pack has (a scenario's names and descriptions, a map's
// region names, the interface of a language with no pack) is translated on the
// device by a small open model, where one translates English into the
// player's language well. A language with a model is played in only once the
// player has seen its size and said yes (translator.js switchLanguage); no
// translation is an AI request unless the player turns on Translate with my AI
// (aiTranslation.js), which needs the model all the same and falls back to it.
// A language with a pack and no model shows
// what its pack has, and an answer that fails the checks below stays English.
//
// The models are Opus-MT (Language Technology Research Group, University of
// Helsinki; https://github.com/Helsinki-NLP/Opus-MT), one per language pair,
// using pinned ONNX files served by erafield. Only the selected model is
// downloaded: 108 to 152 MB, int8. A language is listed only where a trial on
// the game's own kind of text (polity names, scenario blurbs) read right; vi,
// hi and uk renamed places or ran on (as en-sv did for sv, before the North
// Germanic model en-gmq, which keeps the places), and ja, ko, pl, tr, bn, fa,
// th and ur have no model small enough. NLLB-200 (CC BY-NC, so not usable here)
// and M2M100 (about 640 MB) were the multilingual alternatives.
//
// Pure: the worker (translationWorker.js) and the translator call it, and the
// tests call it directly.

import { baseLanguage } from "../../server/translationModelCatalog.js";
export { MODEL_FILES, MODEL_HOST, TRANSLATION_MODELS, translationModelFor, modelSources, sourceFileUrl, modelFileUrl } from "../../server/translationModelCatalog.js";

// "112 MB": decimal megabytes, as the model host and the operating system's
// download dialogs count them.
export const formatModelSize = (bytes) => `${Math.max(1, Math.round((Number(bytes) || 0) / 1e6))} MB`;

// ---------------------------------------------------------------------------
// The player's answer to the download prompt, per language, kept on this
// device: "yes" (downloaded, and in use) or "no" (the game stayed English).

export const MODEL_CHOICE_PREFIX = "oh:translation-model:";
export const modelChoiceKey = (language) => `${MODEL_CHOICE_PREFIX}${baseLanguage(language)}`;
export const readModelChoice = (value) => (value === "yes" || value === "no" ? value : "");

// ---------------------------------------------------------------------------
// Batching.
//
// The model runs in a worker on one thread, a few hundred milliseconds a short
// string. A batch is small, so the queue keeps moving and a panel that opens
// meanwhile is not left waiting behind a hundred names; and bounded by
// characters, since padding makes every row of a batch as long as its longest.
export const MODEL_BATCH_STRINGS = 8;
export const MODEL_BATCH_CHARS = 1200;

export const planModelBatch = (strings, { maxStrings = MODEL_BATCH_STRINGS, maxChars = MODEL_BATCH_CHARS } = {}) => {
  const batch = [];
  let chars = 0;
  for (const text of strings ?? []) {
    if (batch.length >= maxStrings) break;
    const length = String(text).length;
    if (batch.length && chars + length > maxChars) break;
    batch.push(text);
    chars += length;
  }
  return batch;
};

// Rows of similar length together: a short name padded to a paragraph's length
// costs the paragraph's time. Indices, so the answers go back in order.
export const groupByLength = (strings, { maxRows = 4 } = {}) => {
  const order = strings.map((text, index) => ({ index, length: String(text).length }))
    .sort((a, b) => a.length - b.length);
  const groups = [];
  for (let at = 0; at < order.length; at += maxRows) {
    groups.push(order.slice(at, at + maxRows).map((row) => row.index));
  }
  return groups;
};

// The model reads a few hundred words at most, and translates a sentence best
// on its own. A long string is cut into pieces: its lines, and a long line into
// sentences; `join` puts the translated pieces back with the same breaks.
export const MODEL_PIECE_CHARS = 400;

export const splitForModel = (text, { maxChars = MODEL_PIECE_CHARS } = {}) => {
  // Each part is a piece to translate (a number: its index in `pieces`) or
  // text kept as it is (line breaks, the spaces between sentences).
  const pieces = [];
  const parts = [];
  const keep = (raw) => { if (raw) parts.push(raw); };
  const add = (chunk) => {
    const [, lead, body, trail] = /^(\s*)([\s\S]*?)(\s*)$/.exec(chunk);
    keep(lead);
    if (body) {
      parts.push(pieces.length);
      pieces.push(body);
    }
    keep(trail);
  };
  for (const unit of String(text ?? "").match(/[^\n]+|\n+/g) || []) {
    if (unit.startsWith("\n")) keep(unit);
    else if (unit.length <= maxChars) add(unit);
    else unit.split(/(?<=[.!?…;:])(\s+)/).forEach((chunk, at) => (at % 2 ? keep(chunk) : add(chunk)));
  }
  return {
    pieces,
    join: (translated) => parts.map((part) => (typeof part === "number" ? translated[part] ?? "" : part)).join(""),
  };
};

// ---------------------------------------------------------------------------
// What of the model's answer may be kept.
//
// A small model sometimes runs on (repeating a word or a mark to the end of its
// budget), echoes its language token, or drops a number. Such an answer is not
// kept; the string stays English.

const PLACEHOLDER = /\{\{\s*[^}]+?\s*\}\}|\$\{[^}]*\}/g;
const ARABIC_INDIC = /[٠-٩۰-۹]/g;
const westernDigits = (text) => text.replace(ARABIC_INDIC, (digit) => String((digit.charCodeAt(0) & 0xf) % 10));
const numbersIn = (text) => (westernDigits(String(text)).match(/\d+/g) || []).sort();

export const acceptModelOutput = (source, output) => {
  const english = String(source ?? "").trim();
  const text = String(output ?? "").trim();
  if (!text || !english) return null;
  if (/>>\w+<</.test(text)) return null;
  // The English kept and something made up after it ("Scenarios" →
  // "Scenarios Formand", "Wessex" → "Wessex Ordförande").
  if (text.length > english.length && text.toLowerCase().startsWith(english.toLowerCase())) return null;
  // Runaway: far longer than any translation of it would be.
  if (text.length > english.length * 3 + 24) return null;
  // The same few characters again and again ("- - - -", "豆腐 豆腐 豆腐").
  if (/(.{1,16}?)(?:\s*\1){4,}/u.test(text) && !/(.{1,16}?)(?:\s*\1){4,}/u.test(english)) return null;
  // Every placeholder, and every number, survives, and no number is made up
  // ("Military junta" → "Militares, 9000").
  const slots = (value) => (value.match(PLACEHOLDER) || []).map((slot) => slot.replace(/\s+/g, "")).sort();
  if (slots(english).join("\n") !== slots(text).join("\n")) return null;
  const wanted = numbersIn(english);
  const got = numbersIn(text);
  if (wanted.some((number) => !got.includes(number))) return null;
  if (got.some((number) => !wanted.includes(number))) return null;
  return text;
};
