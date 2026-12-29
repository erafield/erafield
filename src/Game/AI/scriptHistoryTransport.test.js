/*! erafield - scripted history transport tests. AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { HISTORY_TASK, historySendGuard } from "./scriptHistoryTransport.js";
import { askForHistory } from "./historyAdjudication.js";
import { judgeHistoryEvents } from "./scriptedHistoryEvidence.js";
import { askGeminiAnswer } from "./geminiAnswer.js";

const history = { taskKey: HISTORY_TASK };

test("only eligibility rejects shared routing, a late carrier, aborted pacing and a second send", () => {
  assert.equal(historySendGuard({ taskKey: "jumpForward" }, () => true), null);
  assert.throws(() => historySendGuard(history, () => true), /single-player/);
  let shared = false;
  const before = historySendGuard(history, () => shared);
  shared = true;
  assert.throws(before, /single-player/);
  const controller = new AbortController();
  const afterWait = historySendGuard({ ...history, signal: controller.signal }, () => false);
  controller.abort(new Error("left game"));
  assert.throws(afterWait, /left game/);
  const send = historySendGuard(history, () => false);
  send();
  assert.throws(send, /twice/);
  assert.doesNotThrow(historySendGuard(history, () => false));
});

test("production dispatch checks before carrier and each provider POST, including cross-route fallback", () => {
  const main = readFileSync(new URL("./main.jsx", import.meta.url), "utf8");
  const call = main.slice(main.indexOf("export async function callAI("));
  assert.match(call, /historySendGuard\(providerOpts, \(\) => isSharedMultiplayerSession\(\) \|\| roundCarried\(\)\);\s*const carried = carriedCall/);
  assert.match(call, /onSend: checkHistorySend \? \(\) => \{ checkHistorySend\(\); live\?\.sent\(\); \} : live\?\.sent/);
  assert.match(call, /!checkHistorySend && isTelemetryEnabled\(\)/);
  assert.match(main, /if \(options\.taskKey === HISTORY_TASK\) throw error;\s*const aborted/);
  assert.match(main, /onSend\?\.\(\);\s*const response = await providerFetch\([^;]+?chat\/completions[^;]+?taskKey,/);
  assert.match(main, /onSend\?\.\(\);\s*let response;\s*if \(compatible\)[^;]+?messages[^;]+?taskKey/);
  assert.match(main, /signal: init.signal,\s*taskKey,\s*onTransport: observer/);
  assert.match(main, /onSend\?\.\(\);\s*return sendGemini/);
  assert.match(main, /onSend: pacing \? undefined : onSend/);
});

const evidence = { campaignId: "test", date: "1936-09-15", world: {},
  events: [{ id: "withdrawal", date: "1936-09-12", title: "Coalition exits" }] };
const episode = { id: "premier", text: "Premier departs", trigger: { mode: "history" } };
const model = { provider: "gemini", id: "fixture", model: "gemini-fixture" };

test("the native Gemini adapter round-trips the actual history tool with one simulated streamed POST", async () => {
  const posts = [];
  const call = (systemPrompt, messages, opts) => askGeminiAnswer({
    url: () => "fixture.invalid",
    retryableStatuses: new Set(),
    fetch: async (_, init) => {
      const body = JSON.parse(init.body);
      posts.push(body);
      const name = body.tools[0].functionDeclarations[0].name;
      const args = { decisions: [{ eventId: episode.id, verdict: "justified", refs: ["event:withdrawal"],
        reason: "The coalition withdrew.", outcomes: [] }] };
      const frame = { candidates: [{ content: { role: "model", parts: [{ functionCall: { name, args } }] }, finishReason: "STOP" }] };
      return new Response("data: " + JSON.stringify(frame) + "\r\n\r\n", { headers: { "content-type": "text/event-stream" } });
    },
  }, { ...opts, systemPrompt, history: messages, model: model.model, onSend: historySendGuard(opts, () => false) });
  const result = await judgeHistoryEvents([episode], { ...evidence, ask: question => askForHistory(question, {
    requests: { historyLeft: 1, budget: { take: () => true } },
    call, routing: { entries: [model] },
  }) });
  assert.equal(posts.length, 1);
  assert.equal(result.premier.verdict, "justified");
  assert.deepEqual(posts[0].toolConfig.functionCallingConfig.allowedFunctionNames, ["submit_history_verdicts"]);
});

test("the real Gemini schema negotiation cannot issue a second POST after a refusal", async () => {
  let posts = 0;
  const io = {
    url: () => "fixture.invalid", retryableStatuses: new Set(), waitingCannotFix: () => false,
    fetch: async () => { posts++; return { ok: false, status: 400 }; },
    readErrorPayload: async () => ({ error: { code: 400, message: "Invalid function declaration." } }),
  };
  await assert.rejects(askGeminiAnswer(io, {
    ...history, model: model.model, retries: 1, history: [], systemPrompt: "fixture",
    tool: { name: "submit_history_verdicts", description: "fixture", schema: { type: "object", properties: {} } },
    onSend: historySendGuard(history, () => false),
  }), /twice/);
  assert.equal(posts, 1);
});
