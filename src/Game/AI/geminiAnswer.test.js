// How a Gemini task's answer is asked for, request by request, against a fake
// fetch (geminiAnswer.js askGeminiAnswer).
// Run: node --test src/Game/AI/geminiAnswer.test.js
//
// A player's log, 2026-11-10, Gemini with the lookup functions on and the skip's
// events shown as they are written: every skip's first request declared the
// skip's function and 25 lookup functions, 400 "Request contains an invalid
// argument" (the function's grammar ceiling), then was asked again the old way
// and arrived whole, so no event appeared until all of them had. A watched skip
// with lookups is now split: its lookup round declares the lookup functions
// alone, and its answer declares none and streams as JSON text.
import { readFileSync } from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";

import {
  askGeminiAnswer,
  extractGeminiToolInput,
  geminiAnswersAsText,
  geminiRequestSettings,
  geminiDeclaredChars,
  geminiFunctionCallRefusals,
  geminiJsonAnswerRefusals,
  geminiRequestForm,
  GEMINI_TEXT_ANSWER_NOTE,
} from "./geminiAnswer.js";
import { appendLookupRound } from "./toolTurns.js";
import { createStreamedEventReader } from "./streamedEvents.js";
import { getGameplayTool, getGameplayToolForCustomStatSheet } from "./gameplaySchemas.js";
import { readCompositionValue } from "../../runtime/statIndexDefinitions.js";
import { LOOKUP_TOOLS } from "./lookupTools.js";
import { toGeminiSchema } from "./geminiSchema.js";

const MODEL = "gemini-3.5-flash-lite";
const SKIP = getGameplayTool("jumpForward");
const LOOKUPS = LOOKUP_TOOLS.slice(0, 5);
const ANSWER = {
  events: [
    { date: "1941-03-05", title: "Supreme Soviet elections", description: "The party is returned." },
    { date: "1941-03-12", title: "The thaw stalls the front", description: "Mud holds both armies." },
    { date: "1941-03-25", title: "Raids on Plymouth", description: "The docks burn." },
  ],
  summary: "A quiet month.",
};

const reset = () => {
  geminiJsonAnswerRefusals.clear();
  geminiFunctionCallRefusals.clear();
};

// A streamed reply, one frame per piece, as Gemini sends it (no [DONE]: the
// last frame's finishReason ends it).
const sse = (frames) => {
  const encoder = new TextEncoder();
  return {
    ok: true,
    status: 200,
    headers: { get: (name) => (String(name).toLowerCase() === "content-type" ? "text/event-stream" : null) },
    body: new ReadableStream({
      start(controller) {
        for (const frame of frames) controller.enqueue(encoder.encode(`data: ${JSON.stringify(frame)}\r\n\r\n`));
        controller.close();
      },
    }),
  };
};
const textReply = (text, pieces = 6) => {
  const size = Math.ceil(text.length / pieces);
  const chunks = [];
  for (let at = 0; at < text.length; at += size) chunks.push(text.slice(at, at + size));
  return sse(chunks.map((chunk, index) => ({
    candidates: [{ content: { role: "model", parts: [{ text: chunk }] }, ...(index === chunks.length - 1 ? { finishReason: "STOP" } : {}) }],
  })));
};
const callsReply = (calls) => sse([{
  candidates: [{
    content: { role: "model", parts: calls.map(([name, args], index) => ({ functionCall: { name, args }, ...(index === 0 ? { thoughtSignature: "sig-1" } : {}) })) },
    finishReason: "STOP",
  }],
}]);
const refused = (message = "Request contains an invalid argument.") => ({
  ok: false,
  status: 400,
  headers: { get: () => "application/json" },
  payload: { error: { code: 400, message, status: "INVALID_ARGUMENT" } },
});

// The provider's side of a call (main.jsx callGemini hands the real ones), with
// every request kept as it was sent.
const fakeGemini = (replies) => {
  const queue = [...replies];
  const requests = [];
  const io = {
    fetch: async (url, init) => {
      requests.push({ url, body: JSON.parse(init.body) });
      const next = queue.shift();
      if (!next) throw new Error(`request ${requests.length} was not expected`);
      return next;
    },
    url: (stream) => (stream ? "https://gemini.test/m:streamGenerateContent?alt=sse" : "https://gemini.test/m:generateContent"),
    retryOrFail: async () => { throw new Error("busy"); },
    sleep: async () => {},
    readErrorPayload: async (response) => response.payload ?? {},
    readJsonAnswer: async (response) => response.json,
    refusedRequestError: (message, failure) => Object.assign(new Error(message), { providerFailure: failure }),
    retriesSpentError: () => new Error("retries spent"),
    failIfClosedEarly: () => {},
    keepProseClosedEarly: () => {},
    canRetryBeforeDeadline: () => true,
    waitingCannotFix: (failure) => failure.kind === "unusable" || failure.kind === "spent",
    retryableStatuses: new Set([429, 502, 503, 504, 529]),
    overloadedRetryDelay: 0,
  };
  return { io, requests, left: () => queue.length };
};

// The lookup conversation as main.jsx runWithLookups holds it: rounds while the
// limit allows, each round's calls answered and appended, the rounds answered so
// far (carried ones too) handed to the provider.
const askSkip = async (io, { watched = true, maxRounds = 2, carried = 0, lookups = LOOKUPS, onToolStream } = {}) => {
  let conversation = [{ role: "user", parts: [{ text: "Simulate March 1941." }] }];
  const answered = [];
  for (let round = 0; ; round += 1) {
    const requireOutputTool = carried + round >= maxRounds;
    const result = await askGeminiAnswer(io, {
      model: MODEL,
      systemPrompt: "SYSTEM PROMPT",
      history: conversation,
      tool: SKIP,
      lookupTools: lookups,
      requireOutputTool,
      lookupRoundsAnswered: carried + round,
      generationConfig: { thinkingConfig: { thinkingBudget: 8192 } },
      ...(watched ? { onToolStream: onToolStream ?? (() => {}) } : {}),
    });
    const calls = Array.isArray(result?.lookupCalls) ? result.lookupCalls : [];
    if (!calls.length || result?.toolInput || requireOutputTool) return { result, answered };
    const results = calls.map((call) => ({ id: call.id, name: call.name, response: { answer: `${call.name} answered` } }));
    answered.push(...calls);
    conversation = appendLookupRound(conversation, calls, results);
  }
};

const declaredNames = (body) => (body.tools?.[0]?.functionDeclarations ?? []).map((entry) => entry.name);
const contractPart = (body) => body.system_instruction.parts.slice(1).map((part) => part.text).join("");

test("a watched skip that looks things up: its lookup round declares the lookups alone, and its answer declares nothing and streams", async () => {
  reset();
  const { io, requests, left } = fakeGemini([
    callsReply([["war_ledger", {}], ["storylines", {}]]),
    textReply(JSON.stringify(ANSWER)),
  ]);
  const progress = [];
  const shown = [];
  const reader = createStreamedEventReader({ onEvent: (event) => shown.push({ title: event.title, frames: progress.length }) });
  const { result, answered } = await askSkip(io, {
    onToolStream: (piece) => {
      progress.push(piece);
      if (typeof piece?.json === "string") reader.pushJson(piece.json);
    },
  });
  reader.finish();

  assert.equal(requests.length, 2, "two requests, as a skip with one lookup round always cost");
  assert.equal(left(), 0);
  const [round, final] = requests.map((request) => request.body);

  // The round: the lookup functions alone, free to ask or to answer.
  assert.deepEqual(declaredNames(round), LOOKUPS.map((entry) => entry.name));
  assert.equal(declaredNames(round).includes(SKIP.name), false, "the skip's function, the one with the grammar ceiling, is not sent");
  assert.deepEqual(round.toolConfig, { functionCallingConfig: { mode: "AUTO" } });
  assert.equal(round.generationConfig.responseMimeType, undefined, "Gemini refuses a mime type beside functions");
  const [, note, format] = round.system_instruction.parts.map((part) => part.text);
  assert.equal(note, GEMINI_TEXT_ANSWER_NOTE, "the prompt's lookup rules speak of an output function: the request says there is none");
  assert.match(format, /^\[Answer Format\]/, "and the contract is in the prompt");
  assert.equal(round.system_instruction.parts.length, 3);
  assert.match(requests[0].url, /streamGenerateContent\?alt=sse/);

  // The answer: no function, the mime type, the same contract, the round in the history.
  assert.equal(final.tools, undefined);
  assert.equal(final.toolConfig, undefined);
  assert.equal(final.generationConfig.responseMimeType, "application/json");
  assert.deepEqual(final.generationConfig.thinkingConfig, { thinkingBudget: 8192 });
  assert.equal(contractPart(final), contractPart(round), "the prompt and its contract are the same on both, for the cache");
  assert.equal(final.system_instruction.parts[0].text, round.system_instruction.parts[0].text);
  assert.match(requests[1].url, /streamGenerateContent\?alt=sse/, "streamed");
  const [ask, calls, responses] = final.contents;
  assert.equal(ask.role, "user");
  assert.deepEqual(calls.parts.map((part) => part.functionCall.name), ["war_ledger", "storylines"]);
  assert.equal(calls.parts[0].thoughtSignature, "sig-1", "Gemini 3's signature goes back on its call");
  assert.deepEqual(responses.parts.map((part) => part.functionResponse.name), ["war_ledger", "storylines"]);
  assert.equal(answered.length, 2);

  // Read as the answer, and seen as it was written.
  assert.deepEqual(result.toolInput, ANSWER);
  assert.equal(result.answeredAsText, true);
  assert.ok(progress.length >= 6, "the text arrived in pieces");
  assert.deepEqual(shown.map((entry) => entry.title), ANSWER.events.map((event) => event.title));
  assert.ok(shown[0].frames < progress.length, "the first event was shown before the answer was complete");
});

test("a watched skip that looks nothing up is answered by its first request, as text", async () => {
  reset();
  const { io, requests } = fakeGemini([textReply(JSON.stringify(ANSWER))]);
  const pieces = [];
  const { result } = await askSkip(io, { onToolStream: (piece) => pieces.push(piece) });
  assert.equal(requests.length, 1);
  assert.deepEqual(declaredNames(requests[0].body), LOOKUPS.map((entry) => entry.name));
  assert.equal(requests[0].body.toolConfig.functionCallingConfig.mode, "AUTO");
  assert.deepEqual(result.toolInput, ANSWER);
  assert.equal(result.answeredAsText, true);
  assert.ok(pieces.length >= 6 && pieces.every((piece) => piece.name === "" && typeof piece.json === "string"));
});

test("an answer in the round that does not parse whole goes back as text, for the task's salvage", async () => {
  reset();
  const fenced = `\`\`\`json\n${JSON.stringify(ANSWER)}\n\`\`\``;
  const { io, requests } = fakeGemini([textReply(fenced)]);
  const { result } = await askSkip(io);
  assert.equal(requests.length, 1);
  assert.equal(result.toolInput, null);
  assert.equal(result.rawText, fenced);
});

test("only one round is asked the split way: after it the answer is due, whatever rounds the limit has left", async () => {
  reset();
  const { io, requests } = fakeGemini([callsReply([["war_ledger", {}]]), textReply(JSON.stringify(ANSWER))]);
  await askSkip(io, { maxRounds: 6 });
  assert.equal(requests.length, 2);
  assert.equal(requests[1].body.tools, undefined);
  assert.equal(requests[1].body.generationConfig.responseMimeType, "application/json");
});

test("a round answered on an earlier attempt counts: the next attempt asks for the answer at once", async () => {
  reset();
  const { io, requests } = fakeGemini([textReply(JSON.stringify(ANSWER))]);
  const { result } = await askSkip(io, { carried: 1, maxRounds: 3 });
  assert.equal(requests.length, 1);
  assert.equal(requests[0].body.tools, undefined);
  assert.equal(requests[0].body.generationConfig.responseMimeType, "application/json");
  assert.deepEqual(result.toolInput, ANSWER);
});

test("with no round left in the budget the first request is the answer, with no function declared", async () => {
  reset();
  const { io, requests } = fakeGemini([textReply(JSON.stringify(ANSWER))]);
  await askSkip(io, { maxRounds: 0 });
  assert.equal(requests.length, 1);
  assert.equal(requests[0].body.tools, undefined);
  assert.equal(requests[0].body.generationConfig.responseMimeType, "application/json");
});

test("a model that refuses the JSON-text answer is asked again at once as the function call, and so for the session", async () => {
  reset();
  const mime = "Function calling with a response mime type: 'application/json' is unsupported";
  const { io, requests } = fakeGemini([
    callsReply([["war_ledger", {}]]),
    refused(mime),
    sse([{ candidates: [{ content: { role: "model", parts: [{ functionCall: { name: SKIP.name, args: ANSWER } }] }, finishReason: "STOP" }] }]),
  ]);
  const { result } = await askSkip(io, { maxRounds: 1 });
  assert.equal(requests.length, 3, "the refused one, and the same answer asked as a call");
  const call = requests[2].body;
  assert.deepEqual(declaredNames(call), [SKIP.name, ...LOOKUPS.map((entry) => entry.name)]);
  assert.deepEqual(call.toolConfig.functionCallingConfig, { mode: "ANY", allowedFunctionNames: [SKIP.name] }, "the round limit is spent: only the answer");
  assert.equal(call.generationConfig.responseMimeType, undefined);
  assert.deepEqual(result.toolInput, ANSWER);
  assert.equal(result.answeredAsText, undefined);
  assert.equal(geminiJsonAnswerRefusals.has(MODEL), true);

  // The next skip of the session is asked as the call from its first request.
  const next = fakeGemini([sse([{ candidates: [{ content: { role: "model", parts: [{ functionCall: { name: SKIP.name, args: ANSWER } }] }, finishReason: "STOP" }] }])]);
  const again = await askSkip(next.io);
  assert.equal(next.requests.length, 1);
  assert.deepEqual(declaredNames(next.requests[0].body), [SKIP.name, ...LOOKUPS.map((entry) => entry.name)]);
  assert.equal(next.requests[0].body.toolConfig.functionCallingConfig.mode, "ANY");
  assert.deepEqual(again.result.toolInput, ANSWER);
});

test("a skip that is not watched keeps the function call, its lookups beside it", async () => {
  reset();
  const { io, requests } = fakeGemini([
    callsReply([["war_ledger", {}]]),
    sse([{ candidates: [{ content: { role: "model", parts: [{ functionCall: { name: SKIP.name, args: ANSWER } }] }, finishReason: "STOP" }] }]),
  ]);
  const { result } = await askSkip(io, { watched: false });
  assert.equal(requests.length, 2);
  for (const { body } of requests) {
    assert.deepEqual(declaredNames(body), [SKIP.name, ...LOOKUPS.map((entry) => entry.name)]);
    assert.equal(body.toolConfig.functionCallingConfig.mode, "ANY");
    assert.equal(body.generationConfig.responseMimeType, undefined);
  }
  assert.deepEqual(result.toolInput, ANSWER);
});

test("a function call with lookups refused as a request is asked again the split way, once, and so for the session", async () => {
  reset();
  const { io, requests } = fakeGemini([refused(), textReply(JSON.stringify(ANSWER))]);
  const { result } = await askSkip(io, { watched: false });
  assert.equal(requests.length, 2);
  assert.ok(declaredNames(requests[0].body).includes(SKIP.name));
  assert.deepEqual(declaredNames(requests[1].body), LOOKUPS.map((entry) => entry.name));
  assert.deepEqual(result.toolInput, ANSWER);
  assert.equal(geminiFunctionCallRefusals.has(MODEL), true);
  assert.equal(geminiAnswersAsText(MODEL, { watched: false }), true);
});

test("a refused key or a request too big is not asked again in another form", async () => {
  reset();
  const { io, requests } = fakeGemini([{ ...refused("API key not valid. Please pass a valid API key."), status: 400 }]);
  await assert.rejects(askSkip(io), /API key not valid/);
  assert.equal(requests.length, 1);
  assert.equal(geminiJsonAnswerRefusals.size, 0);
});

test("a skip with no lookup functions is the one streamed JSON-text request it was", async () => {
  reset();
  const { io, requests } = fakeGemini([textReply(JSON.stringify(ANSWER))]);
  const { result } = await askSkip(io, { lookups: null });
  assert.equal(requests.length, 1);
  assert.equal(requests[0].body.tools, undefined);
  assert.equal(requests[0].body.system_instruction.parts.length, 2, "the prompt and the contract, with no note about lookups it has not got");
  assert.match(contractPart(requests[0].body), /^\[Answer Format\]/);
  assert.equal(requests[0].body.generationConfig.responseMimeType, "application/json");
  assert.deepEqual(result.toolInput, ANSWER);
});

test("a reply in words (no output function) is a plain request, and its text is the answer", async () => {
  reset();
  const { io, requests } = fakeGemini([{ ok: true, status: 200, headers: { get: () => "application/json" }, json: { candidates: [{ content: { parts: [{ text: "Sire." }] } }] } }]);
  const reply = await askGeminiAnswer(io, { model: MODEL, systemPrompt: "S", history: [{ role: "user", parts: [{ text: "Hello" }] }] });
  assert.equal(reply, "Sire.");
  assert.match(requests[0].url, /:generateContent$/);
  assert.equal(requests[0].body.tools, undefined);
});

test("the request forms, by what a call has", () => {
  assert.equal(geminiRequestForm({}), "plain");
  assert.equal(geminiRequestForm({ tool: SKIP }), "call");
  assert.equal(geminiRequestForm({ tool: SKIP, lookupCount: 3 }), "call");
  assert.equal(geminiRequestForm({ tool: SKIP, asText: true }), "json");
  assert.equal(geminiRequestForm({ tool: SKIP, asText: true, lookupCount: 3 }), "lookups");
  assert.equal(geminiRequestForm({ tool: SKIP, asText: true, lookupCount: 3, lookupRoundsAnswered: 1 }), "json");
  assert.equal(geminiRequestForm({ tool: SKIP, asText: true, lookupCount: 3, requireOutputTool: true }), "json");
});

test("what a request declares is weighed as Gemini is sent it, the lookup functions beside the skip's counted", () => {
  const alone = JSON.stringify(toGeminiSchema(SKIP.schema)).length;
  assert.equal(geminiDeclaredChars([SKIP]), alone, "the skip's function alone is weighed as it always was");
  const beside = LOOKUP_TOOLS.reduce((sum, entry) => sum + JSON.stringify(toGeminiSchema(entry.schema)).length, 0);
  assert.equal(geminiDeclaredChars([SKIP, ...LOOKUP_TOOLS]), alone + beside);
  assert.ok(beside > 4000, "the lookup functions are thousands of characters: what tipped the player's skips over");
  assert.equal(geminiDeclaredChars([null, undefined]), 0);
});

test("main.jsx tells Gemini how many rounds are answered, and hands every Gemini task to askGeminiAnswer", () => {
  const main = readFileSync(new URL("./main.jsx", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  assert.match(main, /const requireOutputTool = outputOnly \|\| carried \+ round >= maxRounds;/);
  assert.match(main, /const result = await dispatch\(conversation, \{ lookupTools: tools, requireOutputTool, lookupRoundsAnswered: carried \+ round(?:, [^}]*)? \}\);/);
  const callGemini = main.slice(main.indexOf("async function callGemini("), main.indexOf("// Extra output tokens allowed when reasoning is on"));
  assert.match(callGemini, /lookupRoundsAnswered = 0,/);
  assert.match(callGemini, /return await askGeminiAnswer\(\{/);
  assert.match(callGemini, /\n {12}lookupRoundsAnswered,\n/);
  assert.match(callGemini, /\n {12}onToolStream,\n/);
  // The call's line in the log says a watched answer streams.
  assert.match(main, /streaming: Boolean\(providerOpts\.onChunk \|\| providerOpts\.onToolStream\),/);
});

test("paced Gemini tasks route streamed quota errors to the existing bounded quota policy",async()=>{
  reset();
  const quotaError={code:429,status:"RESOURCE_EXHAUSTED",details:[{quotaId:"GenerateRequestsPerMinutePerProjectPerModel-FreeTier"},{retryDelay:"20s"}]};
  const {io,requests}=fakeGemini([sse([{error:quotaError}]),callsReply([[SKIP.name,ANSWER]])]);
  const seen=[];
  io.retryStreamQuota=async(error,attempt)=>{seen.push({error,attempt});return true;};
  const result=await askGeminiAnswer(io,{model:MODEL,systemPrompt:"S",history:[],tool:SKIP,retries:3});
  assert.deepEqual(result.toolInput,ANSWER);
  assert.deepEqual(seen,[{error:quotaError,attempt:1}]);
  assert.equal(requests.length,2);
  const spent={...quotaError,details:[{quotaId:"GenerateRequestsPerDayPerProjectPerModel-FreeTier"},{retryDelay:"20s"}]};
  const next=fakeGemini([sse([{error:spent}]),callsReply([[SKIP.name,ANSWER]])]);
  next.io.retryStreamQuota=async(error,attempt)=>{assert.deepEqual(error,spent);assert.equal(attempt,1);throw Object.assign(new Error("provider quota spent"),{providerFailure:{kind:"spent"}});};
  await assert.rejects(askGeminiAnswer(next.io,{model:MODEL,systemPrompt:"S",history:[],tool:SKIP,retries:3}),e=>e.providerFailure?.kind==="spent");
  assert.equal(next.requests.length,1);
});

const small = { name:"submit_stats", description:"Record population", schema:{type:"object",properties:{population:{type:"number"}}} };
const askTask = (io, taskKey, tool, overrides={}) => askGeminiAnswer(io,{
  model:MODEL,taskKey,tool,systemPrompt:"Return the requested data.",
  history:[{role:"user",parts:[{text:"Run this task."}]}],...overrides,
});
test("Flash Lite: an oversized skip refusal cannot steer a later stats request",async()=>{
  reset();
  const stats={population:42};
  const {io,requests}=fakeGemini([refused(),textReply(JSON.stringify(ANSWER)),callsReply([[small.name,stats]]),textReply(JSON.stringify(ANSWER))]);
  const first=await askTask(io,"jumpForward",SKIP);
  const next=await askTask(io,"countryStats",small);
  const repeat=await askTask(io,"jumpForward",SKIP);
  assert.deepEqual(first.toolInput,ANSWER);
  assert.deepEqual(declaredNames(requests[2].body),[small.name]);
  assert.deepEqual(next.toolInput,stats);
  assert.equal(requests[3].body.generationConfig.responseMimeType,"application/json");
  assert.deepEqual(repeat.toolInput,ANSWER);
  assert.equal(requests.length,4);
});
test("Flash Lite: a JSON refusal affects its task only and a later successful switch replaces it",async()=>{
  reset();
  const watch={onToolStream:()=>{}};
  const {io,requests}=fakeGemini([refused(),callsReply([[SKIP.name,ANSWER]]),textReply('{"population":42}'),refused(),textReply(JSON.stringify(ANSWER)),textReply(JSON.stringify(ANSWER))]);
  await askTask(io,"jumpForward",SKIP,watch);
  await askTask(io,"countryStats",small,watch);
  assert.equal(requests[2].body.generationConfig?.responseMimeType,"application/json");
  await askTask(io,"jumpForward",SKIP,watch);
  await askTask(io,"jumpForward",SKIP,watch);
  assert.deepEqual(declaredNames(requests[3].body),[SKIP.name]);
  assert.equal(requests[5].body.generationConfig.responseMimeType,"application/json");
});
test("Flash Lite: a failed fallback inside an HTTP 200 stream does not teach a preference",async()=>{
  reset();
  const {io,requests}=fakeGemini([refused(),sse([{error:{code:400,message:"Request rejected"}}]),callsReply([[SKIP.name,ANSWER]])]);
  await assert.rejects(askTask(io,"jumpForward",SKIP));
  await askTask(io,"jumpForward",SKIP);
  assert.deepEqual(declaredNames(requests[2].body),[SKIP.name]);
});
test("Flash Lite: buffered thought summaries never enter prose or streamed JSON fallback",async()=>{
  reset();
  const buffered=text=>({ok:true,status:200,headers:{get:()=>"application/json"},
    json:{candidates:[{finishReason:"STOP",content:{parts:[{thought:true,text:"unrelated summary"},{text}]}}]}});
  const {io}=fakeGemini([buffered("Our reply."),buffered(JSON.stringify(ANSWER))]);
  assert.equal(await askTask(io,"letter",null),"Our reply.");
  assert.deepEqual((await askTask(io,"jumpForward",SKIP,{onToolStream:()=>{}})).toolInput,ANSWER);
});
test("Flash Lite: custom sampling keeps JSON mode and the task's base settings",async()=>{
  reset();
  const {io,requests}=fakeGemini([textReply(JSON.stringify(ANSWER))]);
  await askTask(io,"jumpForward",SKIP,{onToolStream:()=>{},generationConfig:{temperature:0.3},customParams:{generationConfig:{topP:0.9}}});
  assert.deepEqual(requests[0].body.generationConfig,{temperature:0.3,topP:0.9,responseMimeType:"application/json"});
});

test("Flash Lite: an incomplete alternate response never changes future routing",async()=>{
  reset();
  const {io}=fakeGemini([refused(),sse([{candidates:[{finishReason:"MAX_TOKENS",content:{parts:[{text:JSON.stringify(ANSWER)}]}}]}])]);
  await askTask(io,"jumpForward",SKIP);
  assert.equal(geminiAnswersAsText(MODEL,{taskKey:"jumpForward"}),false);
});
test("Flash Lite: the planner and sender honor the same task and model boundaries",async()=>{
  reset();
  const {io}=fakeGemini([refused(),textReply(JSON.stringify(ANSWER))]);
  await askTask(io,"jumpForward",SKIP);
  assert.equal(geminiAnswersAsText(MODEL,{taskKey:"jumpForward"}),true);
  assert.equal(geminiAnswersAsText(MODEL,{taskKey:"autoJumpForward"}),false);
  assert.equal(geminiAnswersAsText("gemini-3.1-flash-lite",{taskKey:"jumpForward"}),false);
  const main=readFileSync(new URL("./main.jsx",import.meta.url),"utf8").replace(/\r\n/g,"\n");
  assert.ok(main.includes("!geminiAnswersAsText(model, { watched, taskKey })"));
  assert.match(main,/return await askGeminiAnswer\(\{[^]*?\}, \{\s+model,\s+taskKey,\s+systemPrompt,/);
});
test("Flash Lite: preserve chat limits and explicit overrides without mutating settings",()=>{
  const base={maxOutputTokens:2400,thinkingConfig:{thinkingBudget:8192},temperature:0.6};
  const custom={generationConfig:{temperature:0,thinkingConfig:{thinkingLevel:"minimal"}},safetySettings:[]};
  const before=structuredClone([base,custom]);
  assert.deepEqual(geminiRequestSettings(base,custom),{generationConfig:{maxOutputTokens:2400,temperature:0,thinkingConfig:{thinkingLevel:"minimal"}},safetySettings:[]});
  assert.deepEqual([base,custom],before);
  assert.deepEqual(geminiRequestSettings({},{}),{});
  assert.equal(geminiRequestSettings(base,{generationConfig:{maxOutputTokens:600}}).generationConfig.maxOutputTokens,600);
});

test("Flash Lite: a finished skip missing only event description opening quotes keeps all effects in one request", async () => {
  reset();
  const answer = structuredClone(ANSWER);
  answer.events[0].impacts = { politicalActorOps: [{ op: "set-government", polityKey: "Neris" }] };
  answer.events[1].description = 'He said "description" at the hearing.\nThe report follows.';
  const raw = JSON.stringify(answer, null, 2).replaceAll('"description":', 'description":');
  const { io, requests } = fakeGemini([textReply(raw)]);
  const result = await askTask(io, "jumpForward", SKIP, { onToolStream: () => {} });
  assert.equal(requests.length, 1);
  assert.equal(result.rawText, raw);
  assert.deepEqual(result.toolInput, answer);
});

test("Gemini skip quote recovery rejects incomplete, duplicate, nested and unrelated fields", async () => {
  const valid = JSON.stringify(ANSWER, null, 2);
  const damaged = valid.replace('"description":', 'description":');
  for (const raw of [
    damaged.slice(0, -2),
    damaged.replace('description":', '"description":"conflict",\n      description":'),
    damaged.replace('description":', 'description":"a",\n      description":'),
    valid.replace('"title":', 'title":'),
    valid.replace('"summary":', 'description":'),
    valid.replace('"description":', '"impacts":{"id":1,\n      description":"wrong level"}, "description":'),
    damaged.replace('"summary":', 'summary":'),
  ]) {
    reset();
    const { io } = fakeGemini([textReply(raw)]);
    const result = await askTask(io, "jumpForward", SKIP, { onToolStream: () => {} });
    assert.equal(result.toolInput, null);
  }
  for (const finishReason of ["MAX_TOKENS", "SAFETY"]) {
    reset();
    const { io } = fakeGemini([sse([{ candidates: [{ content: { parts: [{ text: damaged }] }, finishReason }] }])]);
    const result = await askTask(io, "jumpForward", SKIP, { onToolStream: () => {} });
    assert.equal(result.toolInput, null);
  }
});

const interruptedSkip = text => sse([
  { candidates: [{ content: { role: "model", parts: [{ text }] } }] },
  { error: { code: 503, status: "UNAVAILABLE", message: "This model is currently experiencing high demand." } },
]);

test("Flash Lite: an overload halfway through the first event reaches the task's busy path without a transport retry", async () => {
  reset();
  const { io, requests } = fakeGemini([interruptedSkip('{\n  "events": [\n    {"description": "Unfin')]);
  await assert.rejects(askTask(io, "jumpForward", SKIP, { onToolStream: () => {} }),
    error => error.providerRefusal?.busy === true);
  assert.equal(requests.length, 1);
});

test("Flash Lite: an overload after a complete answer or a salvageable event preserves the response", async () => {
  reset();
  const partial = '{"events":[' + JSON.stringify(ANSWER.events[0]) + '],"summary":"Cut';
  const { io, requests } = fakeGemini([interruptedSkip(JSON.stringify(ANSWER)), interruptedSkip(partial)]);
  const watched = { onToolStream: () => {} };
  assert.deepEqual((await askTask(io, "jumpForward", SKIP, watched)).toolInput, ANSWER);
  assert.equal((await askTask(io, "jumpForward", SKIP, watched)).rawText, partial);
  assert.equal(requests.length, 2);
});

test("Modern Day skips keep the board and history within Gemini's declaration budget", async () => {
  const { flattenStatSheetRows } = await import("../../runtime/statIndexDefinitions.js");
  const { FOLDED_SKIP_SCHEMA_BUDGET, fitSkipRiders } = await import("./foldedSkip.js");
  const { foldJumpTool, getGameplayToolForCustomStatSheet, withEventActors, withEventImpacts,
    withFrontOrders, withSocialPosts, withWarFigures } = await import("./gameplaySchemas.js");
  const rows = flattenStatSheetRows(JSON.parse(readFileSync(new URL("../../../server/seed/default/stats.json", import.meta.url), "utf8")));
  const wanted = { board: true, history: true, agentReports: true };
  for (const taskKey of ["jumpForward", "autoJumpForward"]) {
    reset();
    const custom = getGameplayToolForCustomStatSheet(taskKey, rows, { custom: true });
    const lean = withSocialPosts(withWarFigures(withFrontOrders(withEventImpacts(withEventActors(custom, true)))), true, { polls: true });
    const tool = foldJumpTool(lean, wanted);
    const { geminiSkipNeedsText, geminiSplitChars } = await import("./geminiAnswer.js");
    assert.ok(geminiDeclaredChars([lean]) > FOLDED_SKIP_SCHEMA_BUDGET);
    assert.ok(geminiSkipNeedsText(lean));
    assert.equal(geminiSkipNeedsText(SKIP), false);
    const sizeOf = riders => geminiSplitChars(foldJumpTool(lean, riders), LOOKUP_TOOLS);
    const fit = fitSkipRiders({ wanted, historyDue: true, sizeOf });
    assert.ok(fit.fits);
    assert.ok(fit.riders.board);
    const opts = { model: MODEL, taskKey, tool, lookupTools: LOOKUP_TOOLS, systemPrompt: "Timeline", history: [] };
    const original = structuredClone(tool.schema);
    for (const watched of [false, true]) {
      const { io, requests } = fakeGemini([textReply(JSON.stringify(ANSWER))]);
      const result = await askGeminiAnswer(io, { ...opts, ...(watched ? { onToolStream: () => {} } : {}) });
      assert.deepEqual(result.toolInput, ANSWER);
      assert.equal(requests.length, 1);
      const body = requests[0].body;
      assert.deepEqual(declaredNames(body), LOOKUP_TOOLS.map(x => x.name));
      const outline = body.system_instruction.parts.at(-1).text;
      assert.match(outline, /projectOps/);
      assert.match(outline, /"history"/);
      assert.match(outline, /benefitVersion/);
      assert.equal(geminiSplitChars(tool, LOOKUP_TOOLS), Math.max(outline.length, geminiDeclaredChars(LOOKUP_TOOLS)));
      assert.ok(geminiDeclaredChars(LOOKUP_TOOLS) <= FOLDED_SKIP_SCHEMA_BUDGET);
    }
    const plain = fakeGemini([textReply(JSON.stringify(ANSWER))]);
    await askGeminiAnswer(plain.io, { ...opts, lookupRoundsAnswered: 1 });
    assert.equal(plain.requests[0].body.tools, undefined);
    assert.equal(plain.requests[0].body.generationConfig.responseMimeType, "application/json");
    const refusal = fakeGemini([refused()]);
    await assert.rejects(askGeminiAnswer(refusal.io, opts), /invalid argument/i);
    assert.equal(refusal.requests.length, 1, "never retry with a known oversized function");
    assert.deepEqual(tool.schema, original);
    assert.equal(geminiAnswersAsText(MODEL, { taskKey }), false, "small requests retain their routing");
  }
});

test("a Gemini skip omits only repeated custom stat notes covered by the live sheet", async () => {
  const { flattenStatSheetRows, describeStatSheetDefinition } = await import("../../runtime/statIndexDefinitions.js");
  const sheet = JSON.parse(readFileSync(new URL("../../../server/seed/default/stats.json", import.meta.url), "utf8"));
  const rows = flattenStatSheetRows(sheet);
  const tool = getGameplayToolForCustomStatSheet("jumpForward", rows, { custom: true });
  const original = structuredClone(tool);
  const livePrompt = definition => "[Scenario National Stats Sheet — LIVE]\n" + describeStatSheetDefinition(definition) + "\n\nFormatting prefixes/suffixes are display metadata only.";
  const prompt = livePrompt(sheet);
  const send = async (systemPrompt, requestTool = tool) => {
    reset();
    const { io, requests } = fakeGemini([textReply(JSON.stringify(ANSWER))]);
    await askGeminiAnswer(io, { model: MODEL, taskKey: "jumpForward", tool: requestTool, systemPrompt, history: [], onToolStream: () => {} });
    return requests[0].body.system_instruction.parts.at(-1).text;
  };
  const full = await send("Timeline");
  const compact = await send(prompt);
  const fields = text => text.split("\n").map(line => line.split("  // ")[0]);
  assert.deepEqual(fields(compact), fields(full));
  assert.deepEqual(tool, original);
  // The current seed has 17 native, read-only metrics. Only the seven
  // writable rows have descriptions in the answer schema to deduplicate.
  for (const row of rows.filter(row => !row.nativeMetric && row.description)) {
    assert.ok(full.includes(row.description), row.key);
    assert.ok(!compact.includes(row.description), row.key);
  }
  assert.match(compact, /integer basis points sum exactly 10000/);
  const note = rows.find(row=>row.key==="innovation").description;
  assert.ok(full.includes(note));
  assert.ok(!compact.includes(note));
  assert.ok((await send(prompt.replace("innovation =", "another ="))).includes(note));
  assert.ok((await send(prompt.replace(note, "Different guidance."))).includes(note));
  assert.equal(await send(prompt.split("\n").slice(1).join("\n")), full);

  // Keep the large-sheet budget check independent of the seed's mix of
  // native and author-defined metrics.
  const survey = Array.from({ length: 8 }, (_, i) => ({
    key: "surveyIndex" + i, label: "Survey index " + i, kind: "index",
    description: "Survey " + i + " measures the quarterly trend in private investment, accounting for price changes, regional concentration, policy interventions, access to finance, political instability and disruption of supply chains.",
  }));
  const large = { ...sheet, sections: [...sheet.sections, { key: "survey", label: "Survey", stats: survey }] };
  const largeTool = getGameplayToolForCustomStatSheet("jumpForward", flattenStatSheetRows(large), { custom: true });
  const before = await send("Timeline", largeTool);
  const after = await send(livePrompt(large), largeTool);
  assert.deepEqual(fields(after), fields(before));
  assert.ok(before.length - after.length > 1500);
});

const compositionRows = [
  ...["religion", "ethnicComposition"].map(key => ({
    key, label: key, kind: "composition", composition: { mode: "dynamic", maxCategories: 6, totalMetric: "totalPopulation" },
  })),
  { key: "economy", label: "Economy", kind: "composition", composition: {
    categories: ["a", "b"].map(key => ({ key, label: key, color: "#123456" })),
  } },
];
const sheetTool = getGameplayToolForCustomStatSheet("countryStatSheet", compositionRows, { custom: true });
const dynamic = shares => ({ kind: "composition", mode: "dynamic", shares });
const fixed = { kind: "composition", shares: { a: 4800, b: 5200 } };
const groups = [{ name: "Group A", basisPoints: 6000 }, { name: "Group B", basisPoints: 3180 }];
const wire = { customStats: {
  religion: dynamic({ groups, Other: 820 }),
  ethnicComposition: dynamic({ groups: [{ name: "Group C", basisPoints: 10000 }], Other: 0 }),
  economy: fixed,
} };
const native = { customStats: {
  religion: dynamic({ "Group A": 6000, "Group B": 3180, Other: 820 }),
  ethnicComposition: dynamic({ "Group C": 10000, Other: 0 }),
  economy: fixed,
} };

test("Gemini can return named National Stats groups with mandatory Other in one streamed call", async () => {
  reset();
  const original = structuredClone(sheetTool);
  const { io, requests } = fakeGemini([callsReply([[sheetTool.name, wire]])]);
  const result = await askGeminiAnswer(io, { model: MODEL, taskKey: "countryStatSheet", tool: sheetTool, history: [], lookupTools: LOOKUPS });
  assert.equal(requests.length, 1);
  const fields = requests[0].body.tools[0].functionDeclarations[0].parameters.properties.customStats.properties;
  for (const key of ["religion", "ethnicComposition"]) {
    const shares = fields[key].properties.shares;
    assert.deepEqual(shares.required, ["groups", "Other"]);
    assert.equal(shares.properties.Other.minimum, 0);
    assert.deepEqual(shares.properties.groups.items.required, ["name", "basisPoints"]);
    assert.equal(shares.properties.groups.items.properties.basisPoints.minimum, 1);
    assert.match(shares.properties.groups.description, /Between 1 and 5/);
    assert.doesNotMatch(JSON.stringify(shares), /additionalProperties|minProperties|maxProperties|maxItems|minItems/);
    assert.ok(readCompositionValue(result.toolInput.customStats[key], compositionRows[0].composition));
  }
  assert.deepEqual(fields.economy, toGeminiSchema(original.schema.properties.customStats.properties.economy));
  assert.deepEqual(result.toolInput, native);
  assert.deepEqual(sheetTool, original);
  assert.equal(geminiDeclaredChars([sheetTool]), JSON.stringify(requests[0].body.tools[0].functionDeclarations[0].parameters).length);
});

test("Gemini Stats JSON fallback shows the named keys and accepts native readings unchanged", async () => {
  reset();
  const { io, requests } = fakeGemini([refused(), textReply(JSON.stringify(native))]);
  try {
    const result = await askGeminiAnswer(io, { model: MODEL, taskKey: "countryStatSheet", tool: sheetTool, history: [] });
    assert.equal(requests.length, 2);
    assert.match(contractPart(requests[1].body), /1 to 5 named category keys/);
    assert.deepEqual(result.toolInput, native);
    assert.equal(result.answeredAsText, true);
  } finally { reset(); }
});

test("no lost duplicate, invented share, or coercion can make an invalid distribution valid", () => {
  const decode = value => extractGeminiToolInput({ candidates: [{ content: { parts: [
    { functionCall: { name: sheetTool.name, args: { customStats: { religion: value } } } },
  ] } }] }, sheetTool).customStats.religion;
  for (const shares of [
    { Other: 820 }, { Other: 10000, groups: [] }, { groups }, { Other: 821, groups },
    { Other: 820, groups: [groups[0], ...groups] },
    { Other: 820, groups: [groups[0], { ...groups[1], name: "group A" }] },
    { Other: 820, groups, extra: 0 }, { Other: 820, groups: [groups[0], { ...groups[1], extra: 1 }] },
    { Other: 820, groups: [groups[0], { ...groups[1], basisPoints: "3180" }] },
    { Other: 820, groups: [groups[0], { ...groups[1], name: "Other" }] },
    { Other: 820, groups: [groups[0], { ...groups[1], name: "__proto__" }] },
    { Other: 4000, groups: Array.from({ length: 6 }, (_, i) => ({ name: "A" + i, basisPoints: 1000 })) },
  ]) assert.equal(readCompositionValue(decode(dynamic(shares)), compositionRows[0].composition), null);
  assert.deepEqual(decode(native.customStats.religion), native.customStats.religion);
});

test("event stats decode only at declared composition paths and leave the input unchanged", () => {
  const jump = getGameplayToolForCustomStatSheet("jumpForward", compositionRows, { custom: true });
  const stats = { ...wire, label: wire.customStats.religion };
  const args = { events: [{ impacts: { polityChanges: [{ stats }] } }] };
  const result = extractGeminiToolInput({ candidates: [{ content: { parts: [
    { functionCall: { name: jump.name, args } },
  ] } }] }, jump);
  const decoded = result.events[0].impacts.polityChanges[0].stats;
  assert.deepEqual(decoded.customStats, native.customStats);
  assert.equal(decoded.label, stats.label);
  assert.equal(stats.customStats.religion.shares.groups, groups);
});

test("Flash Lite avoids the repeated near-limit skip refusal without changing the schema or smaller tasks",async()=>{
  reset();
  const large=structuredClone(SKIP);
  large.schema.description="Large timeline";
  large.schema.description+=" ".repeat(Math.max(0,29870-geminiDeclaredChars([large])));
  // Use visible text since conversion may trim whitespace.
  large.schema.description=large.schema.description.replace(/ /g,"x");
  assert.ok(geminiDeclaredChars([large])>=29376);
  const original=structuredClone(large);
  const stats={population:42};
  const {io,requests}=fakeGemini([textReply(JSON.stringify(ANSWER)),callsReply([[small.name,stats]])]);
  assert.deepEqual((await askTask(io,"jumpForward",large)).toolInput,ANSWER);
  assert.deepEqual(large,original);
  assert.equal(requests[0].body.generationConfig.responseMimeType,"application/json");
  assert.deepEqual((await askTask(io,"countryStats",small)).toolInput,stats);
  assert.deepEqual(declaredNames(requests[1].body),[small.name]);
  assert.equal(requests.length,2);
  assert.equal(geminiFunctionCallRefusals.size,0);
});
