import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { buildSync } from "esbuild";
import { playCommandCode } from "../scripts/erafield-play-gate.mjs";

const origin = "https://staging.erafield.net";
const geminiModel = "gemini-3.1-flash-lite";
const geminiBase = "https://generativelanguage.googleapis.com/v1beta/models/";
const commandBase = "https://api.commandcode.ai/provider/v1/";
const player = "Aland";
const speaker = "Borealia";
const openingMessage = "Our port authority can open a second inspection berth on Friday.";
const jump = {
    events: [{
        date: "2026-01-03",
        title: "Port inspections agreed",
        description: "The two port authorities scheduled the first joint inspections.",
        impacts: {},
    }],
    stopDate: "2026-01-11",
    summary: "Negotiations cleared the inspection plan.",
    clearActions: false,
};
const note = {
    chat: {
        countries: [speaker],
        title: "Harbor update",
        speaker,
        openingMessage,
    },
};

const { outputFiles } = buildSync({
    stdin: {
        contents: [
            'export { callAI, sendDiplomaticMessageOnceOff } from "./src/Game/AI/main.jsx";',
            'export { getGameplayTool } from "./src/Game/AI/gameplaySchemas.js";',
            'export { applyQuickAiSetup, applyTemplateAiSetup, COMMANDCODE_TEMPLATE, isFallbackListConfigured } from "./src/Game/AI/providerConfig.js";',
            'export { unreadNotificationItems, markNotificationItemsRead } from "./src/Game/GameUI/notificationInbox.js";',
            'export { maybeSendIdleDiplomacy, simulateTimelineJump } from "./src/Game/AI/gameplay.js";',
            'export { refreshLibraryCatalog } from "./src/runtime/library.js";',
        ].join("\n"),
        resolveDir: fileURLToPath(new URL("../", import.meta.url)),
    },
    bundle: true,
    format: "iife",
    globalName: "game",
    platform: "browser",
    write: false,
    jsx: "automatic",
    logOverride: {"empty-import-meta":"silent"},
    define: {
        "import.meta.url": '"https://staging.erafield.net/fixture/entry.js"',
        "import.meta.env": JSON.stringify({ BASE_URL: "/", VITE_ERAFIELD_PRIVATE_WEB: true, VITE_OH_WEB: true }),
    },
});

function openBrowser(useGemini, stored = new Map(), customBase) {
    const credential = useGemini ? "fixture-gemini-secret" : "fixture-command-secret";
    const calls = [];
    const upstream = [];
    const diagnostics = [];
    const documents = new Map(Object.entries({
        game:{country:player, gameDate:"2026-01-01", startDate:"2026-01-01", round:1},
        actions:[], chat:[], events:[], advisor:[], colors:{}, prompts:{},
        world:{
            polityOverrides:{ QAB:{code:"QAB", name:speaker} },
            politicalActors:{schemaVersion:6, byPolity:{
                [speaker]:{
                    polityKey:speaker, politicalSystem:{type:"republic",representation:"electoral"},
                    government:{form:"Republic"}, goals:["Maintain access to the harbor."], parties:[], powerBlocs:[],
                },
            }},
        },
    }));
    const commits = [];

    let answer;
    const fetch = async (target, options = {}) => {
        const url = new URL(target, origin);
        if (url.pathname === "/api/library") return Response.json({
            activeGameId:"fixture-game", token:"fixture-catalog",
            games:[{id:"fixture-game",name:"Port talks",country:player,scenarioId:"fixture-scenario"}],
            scenarios:[{id:"fixture-scenario",features:{idleDiplomacy:{enabled:true,averageMinutes:1}}}],
        });
        if (url.pathname === "/api/runtime/turn-commit" && options.method === "PUT") {
            const committed = JSON.parse(options.body);
            if (committed.expectedGameId !== "fixture-game") return Response.json({error:"Wrong campaign"}, {status:400});
            commits.push(committed);
            for (const name of documents.keys()) if (Object.hasOwn(committed,name)) documents.set(name,committed[name]);
            return Response.json({assets:committed,transactionId:"fixture-turn"});
        }
        const document = /^\/api\/runtime\/json\/(\w+)$/.exec(url.pathname)?.[1];
        if (documents.has(document)) return Response.json(documents.get(document));

        if (customBase && url.href.startsWith(customBase + "/")) {
            calls.push([url.href,options]);
            return answer(url,JSON.parse(options.body),false);
        }
        if (url.href.startsWith(geminiBase)) {
            calls.push([url.href, options]);
            return answer(url, JSON.parse(options.body), true);
        }
        if (url.origin === origin && url.pathname === "/play/_ai/command-code/chat/completions") {
            calls.push([url.pathname, options]);
            const headers = new Headers(options.headers);
            headers.set("Origin", origin);
            headers.set("Sec-Fetch-Site", "same-origin");
            headers.set("Content-Length", String(Buffer.byteLength(options.body)));
            headers.set("Cookie", "site-session-fixture");
            return playCommandCode(new Request(url, {...options,headers}), async (address, init) => {
                upstream.push([address, init]);
                const body = new TextDecoder().decode(init.body);
                return answer(new URL(address), JSON.parse(body), false);
            });
        }
        // The entire renderer's fetch surface is synthetic, including optional local assets.
        return new Response(null, {status:404});
    };
    const storage = {
        getItem(name) { return stored.get(name) ?? null; },
        setItem(name, value) { stored.set(name, String(value)); },
        removeItem(name) { stored.delete(name); },
        key(index) { return [...stored.keys()][index] ?? null; },
        get length() { return stored.size; },
    };
    const record = (...entries) => diagnostics.push(entries.map(entry => entry instanceof Error ? entry.stack : String(entry)).join(" "));
    const context = {
        fetch, Headers, Response, Request, URL, URLSearchParams, TextEncoder, TextDecoder, TextDecoderStream,
        TextEncoderStream, ReadableStream, TransformStream, AbortController, AbortSignal, DOMException,
        Error, TypeError, structuredClone, setTimeout, clearTimeout, performance, crypto,
        localStorage: storage, location:new URL(origin), console:{ log:record, warn:record, error:record, info:record, debug:record },
    };
    vm.runInNewContext(outputFiles[0].text, context, {filename:"erafield-browser-fixture.js"});
    const game = context.game;
    return {
        game, calls, upstream, stored, diagnostics, credential, documents, commits,
        configure() {
            if (useGemini) game.applyQuickAiSetup({provider:"gemini", model:geminiModel, apiKey:credential});
            else game.applyTemplateAiSetup(game.COMMANDCODE_TEMPLATE, credential);
        },
        reply(value) { answer = value; },
    };
}

function answerWith(value, tool = null) {
    return (url, body, useGemini) => {
        const stream = useGemini ? url.search === "?alt=sse" : body.stream;
        const geminiParts = tool ? [{functionCall:{name:tool.name, args:value}}] : [{text:value}];
        const textOrCall = tool ? {tool_calls:[{index:0, id:"call_fixture", type:"function",
            function:{ name:tool.name, arguments:JSON.stringify(value) }}]} : {content:value};
        const data = useGemini
            ? {candidates:[{content:{role:"model",parts:geminiParts},finishReason:"STOP"}]}
            : {choices:[{index:0, [stream ? "delta" : "message"]:textOrCall, finish_reason:tool ? "tool_calls" : "stop"}]};
        const json = JSON.stringify(data);
        return stream
            ? new Response("data: " + json + "\n\n" + (useGemini ? "" : "data: [DONE]\n\n"), {headers:{"content-type":"text/event-stream"}})
            : Response.json(data);
    };
}

const user = text => [{role:"user",parts:[{text}]}];

for (const useGemini of [true, false]) {
    const label = useGemini ? "Gemini" : "Command Code";
    test(label + " streams game diplomacy over the private browser transport", async () => {
        const fixture = openBrowser(useGemini);
        const {game, calls, upstream, stored, credential} = fixture;
        fixture.configure();
        assert.equal(game.isFallbackListConfigured(), true);
        await game.refreshLibraryCatalog();
        fixture.reply(answerWith("We can begin with a joint inspection on Friday.\nDIPLOMATIC_MEMORY: Joint inspections begin on Friday."));
        const chunks = [];
        const send = chatId => game.sendDiplomaticMessageOnceOff({
            chatId, playerCountry:player, speakingAs:speaker, participantNames:[player,speaker],
            playerMessage:"Could we start port inspections on Friday?",
            opts:{ retries:1, onChunk: chunk => chunks.push(chunk) },
        });
        const diplomatic = await send("fixture-thread");
        assert.match(diplomatic.reply, /joint inspection on Friday/);
        assert.equal(diplomatic.memorySummary, "Joint inspections begin on Friday.");
        assert.match(chunks.join(""), /joint inspection on Friday/);
        await send("fixture-thread");
        await send("another-thread");

        assert.equal(calls.length, 3);
        for (const [url, options] of calls) {
            assert.ok(!url.includes(credential));
            assert.ok(!options.body.includes(credential));
            assert.equal(options.redirect, "error");
            if (useGemini) {
                assert.match(url, /\/v1beta\/models\/gemini-3\.1-flash-lite:(?:streamGenerateContent\?alt=sse|generateContent)$/);
                assert.equal(options.headers.get("x-goog-api-key"), credential);
                assert.equal(options.credentials, "omit");
            } else {
                assert.equal(url, "/play/_ai/command-code/chat/completions");
                assert.equal(options.headers.get("x-erafield-provider-key"), credential);
                assert.equal(options.headers.has("authorization"), false);
            }
        }
        if (!useGemini) {
            assert.equal(upstream.length, calls.length);
            for (const [url, options] of upstream) {
                assert.equal(url, commandBase + "chat/completions");
                assert.equal(options.headers.get("authorization"), "Bearer " + credential);
                assert.equal(options.headers.has("cookie"), false);
                assert.equal(options.headers.has("x-erafield-provider-key"), false);
            }
            const sessions = upstream.map(([, options]) => options.headers.get("CommandCode-Session-Id"));
            assert.ok(sessions.every(id => /^[a-f0-9-]{36}$/.test(id)));
            assert.equal(sessions[0], sessions[1]);
            assert.equal(new Set(sessions).size, 2);
        }
        assert.ok(!JSON.stringify([...stored]).includes(credential));
        const reloaded = openBrowser(useGemini, stored);
        assert.equal(reloaded.game.isFallbackListConfigured(), false);
        assert.equal(reloaded.calls.length, 0);
    });

    test(label + " browser game rejects a provider error without exposing an echoed key", async () => {
        const fixture = openBrowser(useGemini);
        const {game, credential, calls, diagnostics, stored} = fixture;
        fixture.configure();
        await game.refreshLibraryCatalog();
        fixture.reply(() => Response.json({error:{message:"Key rejected: " + credential, code:"invalid_api_key"}}, {status:401}));
        await assert.rejects(game.callAI("Draft a reply.",user("Send the harbor note."),{taskKey:"diplomacy", retries:1}),
            error => /rejected|no.*entry|fallback/i.test(error.message) && !error.stack.includes(credential));
        assert.equal(calls.length,1);
        assert.ok(!diagnostics.join("\n").includes(credential));
        assert.ok(!JSON.stringify([...stored]).includes(credential));
    });

    test(label + " generates an idle diplomacy notification from a committed synthetic campaign", async () => {
        const fixture = openBrowser(useGemini);
        const {game, documents, commits, calls} = fixture;
        fixture.configure();
        await game.refreshLibraryCatalog();
        fixture.reply(answerWith(note, game.getGameplayTool("idleDiplomacy")));
        const built = await game.maybeSendIdleDiplomacy();
        assert.equal(built?.messages?.[0]?.text, openingMessage, fixture.diagnostics.join("\n"));
        assert.equal(calls.length, 1);
        assert.equal(commits.length, 1);
        assert.equal(commits[0].expectedGameId, "fixture-game");
        const notification = game.unreadNotificationItems(documents.get("chat"), {}, "fixture-game");
        assert.equal(notification.length,1);
        assert.equal(notification[0].sender,speaker);
        assert.equal(notification[0].preview,openingMessage);
        const seen = game.markNotificationItemsRead({},notification,"fixture-game");
        assert.equal(game.unreadNotificationItems(documents.get("chat"),seen,"fixture-game").length,0);
    });

    test(label + " simulates a full timeline jump on a synthetic campaign", async () => {
        const fixture = openBrowser(useGemini);
        const {game, documents, commits, calls} = fixture;
        fixture.configure();
        await game.refreshLibraryCatalog();
        fixture.reply(answerWith(jump, game.getGameplayTool("jumpForward")));
        await game.simulateTimelineJump({days:10, cannedTurn:false});
        assert.equal(calls.length, 1);
        assert.equal(commits.length, 1);
        assert.equal(commits[0].expectedGameId, "fixture-game");
        assert.equal(documents.get("game").round,2);
        assert.equal(documents.get("game").gameDate,jump.stopDate);
        assert.ok(documents.get("events").some(event => event.title === jump.events[0].title));
    });
}

for (const [label, provider, base, model] of [
    ["OpenRouter", "openai-compatible", "https://openrouter.ai/api/v1", "openai/gpt-oss-20b"],
    ["Ollama", "openai-compatible", "http://localhost:11434/v1", "qwen2.5:7b"],
    ["OpenAI", "openai", "https://api.openai.com/v1", "gpt-4.1"],
    ["Anthropic", "anthropic", "https://api.anthropic.com/v1", "claude-sonnet-4-5"],
    ["Custom Messages", "anthropic-compatible", "https://example.test/gateway/v1", "custom-chat"],
]) {
    test(label + " commits a structured browser turn on the chosen connection", async () => {
        const fixture = openBrowser(false, new Map(), base);
        const {game, calls, commits, documents, stored} = fixture;
        const key = label === "Ollama" ? "" : "fixture-custom-key";
        const messages = provider.startsWith("anthropic");
        game.applyQuickAiSetup({provider,endpoint:base,apiKey:key,model});
        await game.refreshLibraryCatalog();
        const tool = game.getGameplayTool("jumpForward");
        fixture.reply((url,body) => {
            assert.equal(url.href,base + (messages ? "/messages" : "/chat/completions"));
            assert.equal(body.model,model);
            assert.ok(body.tools.some(t => (t.function ?? t).name === tool.name));
            if (!messages) return answerWith(jump,tool)(url,body,false);
            const block = {type:"tool_use",id:"toolu_fixture",name:tool.name,input:jump};
            const response = {type:"message",role:"assistant",content:[block],stop_reason:"tool_use"};
            if (!body.stream) return Response.json(response);
            const events = [
                {type:"message_start",message:{...response,content:[],stop_reason:null}},
                {type:"content_block_start",index:0,content_block:{...block,input:{}}},
                {type:"content_block_delta",index:0,delta:{type:"input_json_delta",partial_json:JSON.stringify(jump)}},
                {type:"content_block_stop",index:0},
                {type:"message_delta",delta:{stop_reason:"tool_use"}},
                {type:"message_stop"},
            ];
            return new Response(events.map(e => "event: " + e.type + "\ndata: " + JSON.stringify(e) + "\n\n").join(""),
                {headers:{"content-type":"text/event-stream"}});
        });
        await game.simulateTimelineJump({days:10,cannedTurn:false});
        assert.equal(calls.length,1);
        const [,request]=calls[0];
        assert.equal(request.credentials,"omit");
        assert.equal(request.headers.get("authorization"),key && !messages ? "Bearer " + key : null);
        assert.equal(request.headers.get("x-api-key"),messages ? key : null);
        assert.equal(commits.length,1);
        assert.equal(documents.get("game").gameDate,jump.stopDate);
        assert.ok(documents.get("events").some(event => event.title === jump.events[0].title));
        if (key) assert.ok(!JSON.stringify([[...stored],commits,fixture.diagnostics]).includes(key));
    });
}

const flashX = "z-ai/glm-5.3-flashx";
async function configureFlashX(stored = new Map(), model = flashX, fast = true) {
    if (fast) stored.set("ai_flashx_fast_turns", "1");
    const f = openBrowser(false, stored);
    f.game.applyTemplateAiSetup({...f.game.COMMANDCODE_TEMPLATE, suggestedModel:model}, f.credential);
    await f.game.refreshLibraryCatalog();
    return f;
}

test("FlashX leaves time skips at provider defaults until the player opts in", async () => {
    for (const stored of [new Map(), new Map([["ai_flashx_fast_turns", "0"]])]) {
        const f = await configureFlashX(stored, flashX, false);
        const bodies = [];
        f.reply((url, body) => {
            bodies.push(body);
            return answerWith(jump, f.game.getGameplayTool("jumpForward"))(url, body, false);
        });
        await f.game.simulateTimelineJump({days:10, cannedTurn:false});
        assert.equal(bodies.length, 1);
        assert.ok(!("reasoning_effort" in bodies[0]));
        assert.equal(f.commits.length, 1);
    }
});

test("FlashX keeps the provider default on turns with queued player orders even when fast turns are on", async () => {
    const f = await configureFlashX();
    f.documents.set("actions", [{id:"port", text:"Schedule inspections.", title:"Inspections", status:"planned", kind:"action"}]);
    const bodies = [];
    const answer = {...jump, clearActions:true, events:[{...jump.events[0], impacts:{actionIds:["port"]}}]};
    f.reply((url, body) => {
        bodies.push(body);
        return answerWith(answer, f.game.getGameplayTool("jumpForward"))(url, body, false);
    });
    await f.game.simulateTimelineJump({days:10, cannedTurn:false});
    assert.equal(bodies.length, 1);
    assert.ok(!("reasoning_effort" in bodies[0]));
    assert.equal(f.documents.get("actions").find(action => action.id === "port")?.status, "resolved");
});

test("FlashX turns keep the game schema and stream, and make a real campaign commit", async () => {
    const f = await configureFlashX();
    const bodies = [];
    f.reply((url, body) => {
        bodies.push(body);
        return answerWith(jump, f.game.getGameplayTool("jumpForward"))(url, body, false);
    });
    await f.game.simulateTimelineJump({days:10, cannedTurn:false});
    assert.equal(bodies.length, 1);
    const [body] = bodies;
    assert.equal(body.model, flashX);
    assert.equal(body.reasoning_effort, "low");
    assert.equal(body.stream, true);
    assert.equal(body.tool_choice, "required");
    assert.equal(body.tools[0].function.name, "submit_jump_result");
    assert.ok(body.tools.length > 1);
    assert.ok(!("max_tokens" in body));
    assert.equal(f.commits.length, 1);
    assert.equal(f.documents.get("game").round, 2);
    assert.equal(f.documents.get("game").gameDate, jump.stopDate);
    assert.ok(!JSON.stringify([...f.stored]).includes(f.credential));
});

test("FlashX can drop an unsupported automatic effort once without weakening the tool contract", async () => {
    const f = await configureFlashX();
    const bodies = [];
    f.reply((url, body) => {
        bodies.push(body);
        if (bodies.length === 1) return Response.json({error:{
            message:"Unsupported value for reasoning_effort", param:"reasoning_effort",
        }}, {status:400});
        return answerWith(jump, f.game.getGameplayTool("jumpForward"))(url, body, false);
    });
    await f.game.simulateTimelineJump({days:10, cannedTurn:false});
    assert.equal(bodies.length, 2);
    const {reasoning_effort, ...original} = bodies[0];
    assert.equal(reasoning_effort, "low");
    assert.deepEqual(bodies[1], original);
    assert.equal(f.commits.length, 1);
});

test("FlashX keeps non-turn calls, disabled reasoning and explicit parameters unchanged", async () => {
    const f = await configureFlashX();
    const bodies = [];
    f.reply((url, body) => {
        bodies.push(body);
        return answerWith("A message.")(url, body, false);
    });
    await f.game.callAI("Draft a reply.", user("Send the harbor note."), {taskKey:"diplomacy", retries:1});
    assert.ok(!("reasoning_effort" in bodies[0]));

    for (const [model, reasoning, custom, expected] of [
        [flashX, "0", {}, undefined],
        [flashX, "1", {reasoning_effort:"high"}, "high"],
        [flashX, "1", {thinking:{type:"enabled"}}, undefined],
        [flashX, "1", {model:"z-ai/glm-5.3-flash"}, "medium"],
        ["z-ai/glm-5.3-flash", "1", {model:flashX}, "low"],
    ]) {
        const fx = await configureFlashX(new Map([["ai_reasoning_enabled", reasoning]]), model);
        const chain = JSON.parse(fx.stored.get("ai_fallback_list"));
        chain[0].customParamsOverride = JSON.stringify(custom);
        fx.stored.set("ai_fallback_list", JSON.stringify(chain));
        const sent = [];
        fx.reply((url, body) => {
            sent.push(body);
            return answerWith(jump, fx.game.getGameplayTool("jumpForward"))(url, body, false);
        });
        await fx.game.simulateTimelineJump({days:10, cannedTurn:false});
        assert.equal(sent.length, 1);
        assert.equal(sent[0].reasoning_effort, expected);
        for (const [key, value] of Object.entries(custom)) assert.deepEqual(sent[0][key], value);
    }
});
