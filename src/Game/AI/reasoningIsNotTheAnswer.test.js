import assert from "node:assert/strict";
import fs from "node:fs";
import { extractOpenAIMessageText } from "./openAIAnswer.js";
import { applyOpenAIFrame, createOpenAIStreamState, finishOpenAIStream } from "./streamAssembly.js";
import { parseDiplomaticEnvelope } from "../../runtime/diplomaticEnvelope.js";
import test from "node:test";

import { REASONING_ONLY_MESSAGE, REASONING_ONLY_NOTE, UNPARSEABLE_STRUCTURED_TEXT_MESSAGE } from "./providerErrors.js";

// A player's log (2026-10-12): a time skip on an OpenAI-compatible endpoint
// fell back after two requests with "$.events is required." The endpoint
// returned the model's reasoning apart from an answer the model never wrote;
// the reasoning was handed to the JSON reader as the answer, and the first
// fragment of the planning that parsed was taken for the turn. main.jsx and
// gameplay.js do not load under bare node, so their part is read as source.
const main = fs.readFileSync(new URL("./main.jsx", import.meta.url), "utf8");
const gameplay = fs.readFileSync(new URL("./gameplay.js", import.meta.url), "utf8");
const task = gameplay.slice(gameplay.indexOf("const runJsonTask = async"));

const response = message => ({ choices: [{ message }] });
const draft = "Private planning only.";

test("neither prose nor structured tasks substitute reasoning for an answer", () => {
  assert.match(main, /const text = extractOpenAIMessageText\(data\);/);
  assert.doesNotMatch(main, /reasoningFallback/);
  for (const key of ["reasoning", "reasoning_content"]) {
    for (const content of [undefined, null, "", "  ", [], "<think>draft</think>", "<think>unfinished"]) {
      const text = extractOpenAIMessageText(response({ [key]: draft, content }));
      assert.equal(text, "");
      assert.throws(() => parseDiplomaticEnvelope(text), /no visible diplomatic reply/);
    }
    assert.equal(extractOpenAIMessageText(response({ [key]: draft, content: " Yes. " })), "Yes.");
  }
});

test("diplomacy reads only the final answer after a stream is reassembled", () => {
  for (const key of ["reasoning_content", "reasoning"]) {
    const state = createOpenAIStreamState();
    const add = delta => applyOpenAIFrame(state, { choices: [{ delta }] });
    add({ [key]: draft });
    const data = finishOpenAIStream(state);
    assert.equal(data.choices[0].message.reasoning, draft);
    assert.equal(extractOpenAIMessageText(data), "");
    add({ content: "<thi" });
    add({ content: "nk>hidden</think>Agreed.\nDIPLOMATIC_" });
    add({ content: "MEMORY: Both parties agreed." });
    const answer = parseDiplomaticEnvelope(extractOpenAIMessageText(finishOpenAIStream(state)));
    assert.equal(answer.reply, "Agreed.");
    assert.equal(answer.memorySummary, "Both parties agreed.");
  }
});

test("typed reasoning blocks are never flattened into visible content", () => {
  const hidden = ["thinking", "reasoning", "reasoning_content", "analysis"].map(type => ({ type, text: draft }));
  hidden.push({ thought: true, text: draft });
  assert.equal(extractOpenAIMessageText(response({ content: hidden })), "");
  const content = [...hidden, "We ", { text: "are " }, { type: "text", text: "in " }, { type: "output_text", text: "agreement." }];
  assert.equal(extractOpenAIMessageText(response({ content })), "We are in agreement.");
});

test("the reasoning goes back beside an empty answer, under its own name", () => {
  assert.match(main, /const reasoningText = tool && !text \? extractOpenAIReasoning\(data\) : "";/);
  assert.match(main, /const thoughtOnly = reasoningText \? \{ reasoningText \} : \{\};/);
  assert.match(main, /return \{ rawText: text, toolInput: null, \.\.\.thoughtOnly, \.\.\.feedMode \};/);
  // Both names a provider uses for it, and a think block left in the content.
  const reader = main.slice(main.indexOf("function extractOpenAIReasoning"), main.indexOf("function extractOpenAIToolInput"));
  assert.match(reader, /message\?\.reasoning, message\?\.reasoning_content/);
  assert.match(reader, /<think>/);
});

test("reasoning with no answer still steps the structured mode down as it did", () => {
  // The step down read `text`, which used to hold the reasoning. It reads both now.
  assert.match(main, /isProseWithoutPayload\(text \|\| reasoningText\)/);
});

test("the task reads the object its contract asks for, not the first that parses", () => {
  assert.match(task, /const contractKeys = normalizeArray\(tool\?\.schema\?\.required\);/);
  assert.match(task, /extractJsonPayload\(text, \{ prefer: contractFit, fullFit: WHOLE_ANSWER, \.\.\.options \}\)/);
  assert.match(task, /let parsed = response\?\.toolInput \?\? unwrapMimickedToolCall\(readAnswer\(rawText\), tool\?\.name\);/);
  // Whole means the task's own check passes: the tool may ask for a key the
  // check does not insist on.
  assert.match(task, /whole = validateGameplayPayload\(taskKey, shaped, \{ customTurnRows \}\)\.valid === true;/);
});

test("reasoning is read only for a complete answer, and the log says when one was found there", () => {
  assert.match(task, /const reasoningOnly = !rawText && !response\?\.toolInput && Boolean\(reasoningText\);/);
  assert.match(task, /readAnswer\(reasoningText, \{ minFit: WHOLE_ANSWER \}\)/);
  assert.match(task, /the complete answer found inside the reasoning is used\./);
});

test("with no answer, the player is told the model wrote only its reasoning", () => {
  assert.equal(REASONING_ONLY_MESSAGE, "The model wrote only its reasoning and no answer.");
  assert.match(task, /reasoningOnly \? REASONING_ONLY_MESSAGE/);
  assert.match(task, /rawText \? UNPARSEABLE_STRUCTURED_TEXT_MESSAGE/);
  assert.doesNotMatch(task, /PLANNING_PROSE_CHARS/);
  assert.match(UNPARSEABLE_STRUCTURED_TEXT_MESSAGE, /text.*no complete parseable JSON/);
  assert.doesNotMatch(UNPARSEABLE_STRUCTURED_TEXT_MESSAGE, /reasoning/i);
  // The report shows the reasoning labelled, and the retry does not send it back.
  assert.match(REASONING_ONLY_NOTE, /no answer/);
  assert.match(task, /reasoningOnly \? `\$\{REASONING_ONLY_NOTE\}\\n\$\{reasoningText\}` : ""/);
  assert.match(task, /reasoningOnly \? "\(No answer was written\.\)"/);
});
