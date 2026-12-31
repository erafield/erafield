import test from "node:test";
import vm from "node:vm";
import {buildSync} from "esbuild";
import assert from "node:assert/strict";
import { createPlayKeys, playProviderFetch, playEndpointAllowed } from "../src/runtime/web/playProviders.js";
import gate, { playPolicy, playCommandCode } from "../scripts/erafield-play-gate.mjs";
import { localPreviewOptions, PREVIEW_CSP } from "../scripts/erafield-web-preview.mjs";

const command = "https://api.commandcode.ai/provider/v1";
const google = "https://generativelanguage.googleapis.com/v1beta/models/gemini";
const key = "test-fixture";
const destinations = [
    "http://127.0.0.1:11434/v1/chat/completions", "https://custom.example/inference/v2/messages", "https://api.openai.com/v1/chat/completions",
    "https://api.anthropic.com/v1/messages", "https://api.anthropic.com/v1/messages/batches",
    "https://openrouter.ai/api/v1/chat/completions", "https://api.groq.com/openai/v1/chat/completions",
    google + ":generateContent", google + ":streamGenerateContent?alt=sse",
];
test("provider transport requires explicit direct policy on both private hosts", async () => {
    const password="A".repeat(32);
    const headers={Authorization:"Basic "+btoa("admin:"+password)};
    for(const mode of [undefined, "yes", "DIRECT", "direct"]) {
        const env={ERAFIELD_PLAY_PROVIDERS:mode, ERAFIELD_PLAY_PASSWORD:password,ASSETS:{fetch:async()=>new Response("ok")}};
        const page=await gate.fetch(new Request("https://erafield.net/play/",{headers}),env);
        const preview=localPreviewOptions(process.cwd(),mode);
        assert.equal(page.headers.get("content-security-policy"),preview.preview.headers["Content-Security-Policy"]);
        assert.equal((await gate.fetch(new Request("https://erafield.net/play/"),env)).status,401);
        assert.equal((await gate.fetch(new Request("https://erafield.net/play/ai",{method:"POST",headers}),env)).status,405);
        if(mode!=="direct") assert.equal(playPolicy(mode),PREVIEW_CSP);
    }
    const policy=playPolicy("direct");
    assert.match(policy,/connect-src 'self' https: http: blob: data:;/);
    assert.deepEqual(policy.split(";").slice(2),PREVIEW_CSP.split(";").slice(2));
});

test("direct calls preserve streams, cancellation and session identity without browser credentials or redirects", async () => {
    for (const url of [...destinations, "http://localhost:1234/v1/models","https://api.anthropic.com/v1/messages/batches/id_1/results"]) {
        const gemini=url.startsWith(google), get=/\/(models|results)$/.test(url);
        const signal=new AbortController().signal;
        const stream=new Response("data: reply\n\n");
        const headers=gemini?{}:{"Authorization":"Bearer "+key,"CommandCode-Session-Id":"opaque"};
        const result=await playProviderFetch(url,{method:get?"GET":"POST",headers,signal,credentials:"include",redirect:"follow"},
            gemini?key:undefined, async (address,init)=>{
                assert.equal(address,url);
                assert.ok(!address.includes(key));
                assert.equal(init.credentials,"omit");
                assert.equal(init.redirect,"error");
                assert.equal(init.cache,"no-store");
                assert.equal(init.mode,"cors");
                assert.equal(init.referrerPolicy,"no-referrer");
                assert.equal(init.signal,signal);
                if(gemini)assert.equal(init.headers.get("x-goog-api-key"),key);
                else assert.equal(init.headers.get("commandcode-session-id"),"opaque");
                return stream;
            });
        assert.equal(await result.text(),"data: reply\n\n");
    }
});

test("invalid addresses, unencrypted public hosts, queries, relay paths and unsupported operations never reach fetch", async () => {
    let calls=0;
    for(const url of ["http://public.example/v1/chat/completions","/api/ai/relay","https://erafield.net/api/ai/relay",
        "file:///tmp/llm/messages","https://user@api.commandcode.ai/provider/v1/messages",
        "http://192.168.example.com/v1/messages",command+"/messages?secret="+key,command+"/models",
        command+"/messages#x",command+"/x",google+":generateContent?key="+key,"https://api.anthropic.com/v1/files"]) {
        await assert.rejects(playProviderFetch(url,{method:"POST"},undefined,()=>calls++),err=>!err.message.includes(key));
    }
    await assert.rejects(playProviderFetch(command+"/messages",{method:"POST"},key,()=>calls++));
    assert.equal(playEndpointAllowed("openai-compatible", command + "/"),true);
    assert.equal(playEndpointAllowed("openai-compatible", command + "?key=x"),false);
    assert.equal(playEndpointAllowed("openai-compatible", "https://127.0.0.1/v1"),true);
    assert.equal(playEndpointAllowed("anthropic-compatible", command),true);
    await assert.rejects(playProviderFetch(command+"/chat/completions",{method:"POST"},undefined,()=>calls++),/Enter your API key/);
    assert.equal(calls,0);
    await assert.rejects(playProviderFetch("https://custom.example/v1/messages",{method:"POST",headers:{"x-api-key":key}},undefined,()=>{calls++;throw new TypeError(key)}), /browser could not reach/);
    assert.equal(calls,1);
    const abort=new DOMException("cancelled","AbortError");
    await assert.rejects(playProviderFetch("https://custom.example/v1/messages",{method:"POST",headers:{"x-api-key":key}},undefined,()=>{throw abort}),err=>err===abort);
});

test("web keys never enter persistent settings and cannot follow a connection across destinations or reloads",()=>{
    const keys=createPlayKeys();
    const row={id:"a",provider:"openai-compatible",endpoint:command,apiKey:key};
    let stored;
    keys.save([row],rows=>{stored=rows});
    assert.ok(!JSON.stringify(stored).includes(key));
    assert.deepEqual(keys.redactionEntries(),[["play_api_key",key]]);
    assert.deepEqual(keys.load(stored),[row]);
    for (const patch of [{id:"b"},{provider:"gemini"},{endpoint:"https://openrouter.ai/api/v1"}])
        assert.equal(keys.load([{...row,...patch}])[0].apiKey,"");
    assert.equal(createPlayKeys().load([row])[0].apiKey,"");
    assert.throws(()=>keys.save([],()=>{throw new Error("quota")}));
    assert.deepEqual(keys.load(stored),[row]);
    keys.save([],()=>{});
    assert.deepEqual(keys.redactionEntries(),[]);
    assert.equal(keys.load(stored)[0].apiKey,"");
});

test("custom bases support local and remote addresses without a vendor list",async()=>{
    for (const base of ["http://localhost:11434/v1","http://[::1]:11434/v1","http://192.168.10.2:3000/api/v1",
        "https://gateway.example:4433/org/some-model/v1","https://another.example/abc"]) {
        for(const provider of ["openai-compatible","anthropic-compatible"]) {
            assert.equal(playEndpointAllowed(provider,base),true);
            const url=base+(provider==="openai-compatible"?"/chat/completions":"/messages");
            await playProviderFetch(url,{method:"POST"},undefined,(target,init)=>{
                assert.equal(target,url);
                assert.equal(init.credentials,"omit");
                assert.equal([...init.headers].length,0);
            });
        }
    }
    for (const base of ["https://user@custom.example/v1","data:text/plain,x","https://erafield.net/v1","http://example.com/v1","http://127.evil.net/v1"])
        assert.equal(playEndpointAllowed("openai-compatible",base),false);
});

test("Command Code preserves the UUID without passing site credentials upstream", async()=>{
    const origin="https://erafield.net", session=crypto.randomUUID();
    for(const suffix of ["chat/completions","messages","models"]) {
        const method=suffix==="models"?"GET":"POST";
        const body=method==="GET"?undefined:'{"model":"test","messages":[]}';
        const headers=new Headers({"CommandCode-Session-Id":session});
        if(suffix==="messages")headers.set("x-api-key",key);else headers.set("Authorization","Bearer "+key);
        let count=0;
        const response=await playProviderFetch(command+"/"+suffix,{method,headers,body},undefined,async(route,init)=>{
            assert.equal(route,"/play/_ai/command-code/"+suffix);
            assert.equal(init.credentials,"same-origin");
            assert.equal(init.headers.has("Authorization"),false);
            init.headers.set("Origin",origin);
            init.headers.set("Sec-Fetch-Site","same-origin");
            init.headers.set("Authorization","Basic private-site-login");
            init.headers.set("cookie","never");
            if(body)init.headers.set("Content-Length",String(body.length));
            return playCommandCode(new Request(origin+route,init),async(url,up)=>{
                count++;
                assert.equal(url,command+"/"+suffix);
                assert.equal(up.redirect,"manual");
                assert.equal(up.headers.has("cookie"),false);
                assert.equal(up.headers.has("x-erafield-provider-key"),false);
                if(body)assert.equal(up.headers.get("CommandCode-Session-Id"),session);
                if(suffix==="messages")assert.equal(up.headers.get("x-api-key"),key);
                else assert.equal(up.headers.get("authorization"),"Bearer "+key);
                return new Response("data: reply\n\n",{headers:{"Content-Type":"text/event-stream","Set-Cookie":"no"}});
            });
        });
        assert.equal(count,1);
        assert.equal(response.status,200);
        assert.equal(response.headers.has("set-cookie"),false);
        assert.equal(await response.text(),"data: reply\n\n");
    }
});

test("private relay requires authentication, opt-in mode, same-origin and exactly one supported operation",async()=>{
    const url="https://erafield.net/play/_ai/command-code/chat/completions";
    const password="A".repeat(32), env={ERAFIELD_PLAY_PASSWORD:password,ERAFIELD_PLAY_PROVIDERS:"direct"};
    const make=(headers={},target=url)=>new Request(target,{method:"POST",headers});
    assert.equal((await gate.fetch(make(),env)).status,401);
    const auth={Authorization:"Basic "+btoa("admin:"+password)};
    assert.equal((await gate.fetch(make(auth),{...env,ERAFIELD_PLAY_PROVIDERS:""})).status,404);
    assert.equal((await gate.fetch(make(auth),env)).status,403);
    assert.equal((await gate.fetch(make(auth,url+"?target=evil"),env)).status,404);
    assert.equal((await gate.fetch(make(auth,url+"/other"),env)).status,404);
    const requestHeaders={...auth,Origin:"https://erafield.net","sec-fetch-site":"same-origin","X-erafield-Provider-Key":key};
    assert.equal((await gate.fetch(make(requestHeaders),env)).status,400);
    assert.equal((await gate.fetch(make({...requestHeaders,Origin:"https://evil.example"}),env)).status,403);
});

test("browser connections keep keys per tab, require re-entry after moving servers and allow keyless local models",()=>{
    const output=buildSync({stdin:{contents:'export * from "./src/Game/AI/providerConfig.js";export {redactSecrets} from "./src/runtime/debugLog.js";',resolveDir:process.cwd()},bundle:true,format:"iife",globalName:"game",write:false,platform:"browser",define:{"import.meta.env":JSON.stringify({VITE_ERAFIELD_PRIVATE_WEB:true,VITE_OH_WEB:true})}}).outputFiles[0].text;
    const map=new Map(),storage={get length(){return map.size},key(i){return [...map.keys()][i]},getItem(k){return map.get(k)??null},setItem(k,v){map.set(k,String(v))},removeItem(k){map.delete(k)}};
    function open(){const scope={localStorage:storage,console,URL,Date,setTimeout,clearTimeout,performance,crypto,structuredClone,TextEncoder,AbortController};vm.runInNewContext(output,scope);return scope.game}
    const secret="fixture-random-never-keep-8134";
    let g=open();
    assert.equal(g.isFallbackListConfigured(),false);
    const id=g.applyTemplateAiSetup(g.COMMANDCODE_TEMPLATE,secret).connectionId;
    assert.equal(g.isFallbackListConfigured(),true);
    assert.equal(g.getResolvedFallbackList()[0].apiKey,secret);
    assert(!JSON.stringify([...map]).includes(secret));
    assert(!g.redactSecrets("Provider echoed "+secret).includes(secret));
    g=open();
    assert.equal(g.isFallbackListConfigured(),false);
    assert.equal(g.getResolvedFallbackList()[0].apiKey,"");
    assert.equal(g.applyTemplateAiSetup(g.COMMANDCODE_TEMPLATE,secret).connectionId,id);
    assert.equal(g.getResolvedFallbackList().filter(x=>x.connectionId===id).length,1);
    assert.equal(g.isFallbackListConfigured(),true);
    g.updateConnection(id,{endpoint:"https://openrouter.ai/api/v1"});
    assert.equal(g.isFallbackListConfigured(),false);
    assert(!JSON.stringify([...map]).includes(secret));
    assert.equal(g.getResolvedFallbackList()[0].apiKey,"");
    g=open();
    assert.equal(g.isFallbackListConfigured(),false);
    assert.throws(()=>g.applyQuickAiSetup({provider:"openai-compatible",endpoint:"http://unrelated.example/v1",apiKey:secret}));
    g.applyQuickAiSetup({provider:"anthropic-compatible",endpoint:"https://unrelated.example/v1",apiKey:secret,model:"test"});
    assert(g.isFallbackListConfigured());
    assert(!JSON.stringify([...map]).includes(secret));
    g=open();
    assert(!g.isFallbackListConfigured());
    g.applyQuickAiSetup({provider:"openai-compatible",endpoint:"http://localhost:11434/v1",model:"test"});
    assert(g.isFallbackListConfigured());
    g=open();
    assert(g.isFallbackListConfigured());
});

test("Command Code relay rejects provider redirects without forwarding credentials",async()=>{
    for(const status of [301,302,303,307,308]){
        const request=new Request("https://erafield.net/play/_ai/command-code/models",{
            headers:{"Sec-Fetch-Site":"same-origin","X-erafield-Provider-Key":"fixture-only"}
        });
        const calls=[];
        const reply=await playCommandCode(request,async(url,options)=>{
            calls.push([url,options.redirect]);
            return new Response("{}",{status,headers:{"Content-Type":"application/json",Location:"https://other.invalid"}});
        });
        assert.deepEqual(calls,[["https://api.commandcode.ai/provider/v1/models","manual"]]);
        assert.equal(reply.status,502);
        assert.equal(reply.headers.has("location"),false);
    }
});

test("provider replies remove only the sent credential across chunks and preserve HTTP and SSE semantics", async () => {
    const credential = 'qa-"éabc/fixture';
    const encoder = new TextEncoder();
    const text = JSON.stringify({error:{message:"Rejected " + credential, code:"invalid_api_key"}});
    const response = await playProviderFetch("https://custom.example/v1/messages",
        {method:"POST", headers:{"x-api-key":credential}}, undefined, () => {
            const bytes = encoder.encode(text);
            return new Response(new ReadableStream({
                start(controller) {
                    for (const byte of bytes) controller.enqueue(Uint8Array.of(byte));
                    controller.close();
                },
            }), {status:401, headers:{"content-type":"application/json","retry-after":"9","x-fixture":credential}});
        });
    assert.equal(response.status, 401);
    assert.equal(response.headers.get("retry-after"), "9");
    assert.equal(response.headers.get("x-fixture"), "[redacted]");
    assert.deepEqual(await response.json(), {error:{message:"Rejected [redacted]",code:"invalid_api_key"}});

    let controller;
    let cancelled;
    const source = new ReadableStream({
        start(control) { controller = control; },
        cancel(reason) { cancelled = reason; },
    });
    const stream = await playProviderFetch(google + ":streamGenerateContent?alt=sse",
        {method:"POST"}, credential, () => new Response(source, {headers:{"content-type":"text/event-stream"}}));
    assert.equal(stream.headers.get("content-type"), "text/event-stream");
    const reader = stream.body.getReader();
    const decoder = new TextDecoder();
    const first = "data: {\"candidates\":[]}\n\n";
    controller.enqueue(encoder.encode(first));
    assert.equal(decoder.decode((await reader.read()).value), first);
    const reported = encodeURIComponent(credential);
    const partial = reported.slice(0, 9);
    controller.enqueue(encoder.encode("data: rejected " + partial));
    assert.equal(decoder.decode((await reader.read()).value), "data: rejected ");
    controller.enqueue(encoder.encode(reported.slice(partial.length) + "\n\n"));
    assert.equal(decoder.decode((await reader.read()).value), "[redacted]\n\n");
    await reader.cancel("player stopped");
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(cancelled, "player stopped");
});

test("browser fetch errors are safe and retain existing fallback and abort classification", async () => {
    const {isUnreachableError} = await import("../src/Game/AI/providerErrors.js");
    const routes = ["https://custom.example/v1/models", command + "/models"];
    for (const url of routes) {
        const headers = {Authorization:"Bearer " + key};
        await assert.rejects(playProviderFetch(url,{headers},undefined,() => { throw new Error(key); }), error => {
            assert.match(error.message, /browser could not reach/);
            assert.ok(isUnreachableError(error));
            assert.ok(!error.stack.includes(key));
            assert.equal(error.cause, undefined);
            return true;
        });
        const controller = new AbortController();
        const abort = new DOMException("cancelled", "AbortError");
        controller.abort(abort);
        await assert.rejects(playProviderFetch(url,{headers,signal:controller.signal},undefined,(target,init) => {
            assert.equal(init.signal,controller.signal);
            throw init.signal.reason;
        }), error => error === abort);
    }
    await assert.rejects(playProviderFetch(routes[0],{headers:{"x-api-key":key + "\ninvalid"}},undefined,() => assert.fail()),
        error => /valid header characters/.test(error.message) && !error.stack.includes(key));
});

test("browser provider routes cannot use alternate ports or aliases of reserved hosts", async () => {
    for (const base of ["https://staging.erafield.net/v1", "https://erafield.net.:123/v1",
        "https://api.commandcode.ai.:443/provider/v1", "https://api.commandcode.ai:8443/provider/v1",
        "https://generativelanguage.googleapis.com./v1", "https://generativelanguage.googleapis.com:8443/v1"]) {
        assert.equal(playEndpointAllowed("openai-compatible",base),false);
        await assert.rejects(playProviderFetch(base + "/messages", {method:"POST"}, undefined, () => assert.fail()));
    }
    for (const url of [google + ":generateContent?", google + ":generateContent#", command + "/models?"]) {
        await assert.rejects(playProviderFetch(url, {method:url.includes("models?") && url.startsWith(command) ? "GET" : "POST"}, undefined, () => assert.fail()));
    }
});

function connectedTransport() {
    // Exercise the same compile-time boundary as a release on erafield.net.
    const build = buildSync({
        entryPoints: ["src/runtime/web/playProviders.js"], bundle: true, format: "iife",
        globalName: "game", write: false, platform: "browser",
        define: { "import.meta.env": JSON.stringify({ VITE_ERAFIELD_PRIVATE_WEB: true, VITE_ERAFIELD_CONNECTED_RELEASE: true }) },
    });
    const scope = {
        location: { origin: "https://erafield.net" }, URL, Headers, Response, TransformStream,
        TextDecoderStream, TextEncoderStream, fetch: () => assert.fail("Unexpected network request"),
    };
    vm.runInNewContext(build.outputFiles[0].text, scope);
    return scope.game;
}

test("connected play accepts compatible HTTPS and local servers with the correct defaults and key requirements", async () => {
    const web = connectedTransport();
    for (const [input, base, required] of [
        [" http://localhost:11434/ ", "http://localhost:11434/v1", false],
        ["http://127.0.0.1:1234", "http://127.0.0.1:1234/v1", false],
        ["https://OpenRouter.ai", "https://openrouter.ai/api/v1", true],
        ["https://openrouter.ai/api/v1/chat/completions/", "https://openrouter.ai/api/v1", true],
        ["http://localhost:11434/v1/models", "http://localhost:11434/v1", false],
        ["https://proxy.example/services/models", "https://proxy.example/services/models", false],
        ["https://proxy.example/v1/messages", "https://proxy.example/v1/messages", false],
        [command + "/chat/completions", command, true],
        ["https://api.groq.com/", "https://api.groq.com/openai/v1", true],
        ["https://api.anthropic.com/v1/", "https://api.anthropic.com/v1", true],
        ["https://api.openai.com", "https://api.openai.com/v1", true],
        ["https://custom.example/My-Path/inference///", "https://custom.example/My-Path/inference", false],
        [command, command, true],
    ]) {
        assert.equal(web.normalizePlayEndpoint("openai-compatible", input), base);
        assert.equal(web.playNeedsKey("openai-compatible", input), required);
        assert.equal(web.playEndpointAllowed("openai-compatible", input), true);
    }
    for (const suffix of ["/messages", "/models/"]) {
        const base = "https://proxy.example/Tenant/v1";
        assert.equal(web.normalizePlayEndpoint("anthropic-compatible", base + suffix), base);
        assert.equal(web.normalizePlayEndpoint("anthropic-compatible", base + "/chat/completions"), base + "/chat/completions");
    }
    for (const provider of ["gemini", "anthropic", "openai"]) {
        assert.equal(web.playEndpointAllowed(provider), true);
        assert.equal(web.playNeedsKey(provider), true);
    }
    for (const base of [
        "http://192.168.10.2:3000/api/v1", "http://host.local/v1", "http://[::1]:11434/v1",
        "http://localhost.example/v1", "https://worker.erafield.net/v1", "https://custom.example/../v1",
        "https://custom.example/%2e%2e/v1", "https://custom.example/a%2Fb", "https://@custom.example",
        "https:custom.example/v1", "https://custom.example/v1?key=test", "https://custom.example/v1#",
    ]) {
        assert.equal(web.normalizePlayEndpoint("openai-compatible", base), "", base);
        assert.equal(web.playEndpointAllowed("anthropic-compatible", base), false, base);
        await assert.rejects(web.playProviderFetch(base + "/models", {}, undefined, () => assert.fail()));
    }
    await assert.rejects(web.playProviderFetch("http://localhost:11434/v1/models", {}, undefined, () => {
        throw new TypeError("fetch failed");
    }), /OLLAMA_ORIGINS=https:\/\/erafield\.net/);
});

test("connected model discovery and generation bind saved keys to their exact providers and base paths", async () => {
    const web = connectedTransport();
    const flow = [
        ["a", "openai-compatible", "https://openrouter.ai", "https://openrouter.ai/api/v1", "/chat/completions"],
        ["b", "anthropic-compatible", "https://custom.example/team", "https://custom.example/team", "/messages"],
        ["c", "anthropic", "", "https://api.anthropic.com/v1", "/messages"],
        ["d", "openai", "", "https://api.openai.com/v1", "/chat/completions"],
    ];
    const rows = flow.map(([id, provider, endpoint]) => ({ id, provider, endpoint, apiKey: key + id }));
    rows.push({ id: "g", provider: "gemini", endpoint: "", apiKey: key + "g" });
    web.playKeys.save(rows, persisted => assert.ok(!JSON.stringify(persisted).includes(key)));
    const replies = [];
    const send = async (target, options) => {
        replies.push(target);
        assert.equal(options.credentials, "omit");
        assert.equal(options.redirect, "error");
        assert.equal(options.referrerPolicy, "no-referrer");
        return new Response(null, {status: 204, headers: { "x-info": key + "a" }});
    };
    const impossible = () => assert.fail("Credential reached an unrelated provider");
    for (const [id, provider, , base, route] of flow) {
        const headers = provider.startsWith("anthropic")
            ? { "x-api-key": key + id, "anthropic-version": "2023-06-01", "anthropic-dangerous-direct-browser-access": "true" }
            : { Authorization: "Bearer " + key + id };
        const reply = await web.playProviderFetch(base + "/models", { headers }, undefined, send);
        if (id === "a") assert.equal(reply.headers.get("x-info"), "[redacted]");
        await web.playProviderFetch(base + route, { headers, method: "POST" }, undefined, send);
        for (const target of [base + "/another/models", "https://other.example/v1/models", command + "/models"]) {
            await assert.rejects(web.playProviderFetch(target, { headers }, undefined, impossible), /destination/);
        }
    }
    const target = "https://custom.example/v1/models";
    for (const headers of [
        { "x-goog-api-key": key + "g" }, { Authorization: "Bearer " + key + "g" },
        { Authorization: "Basic site-login" }, { Cookie: "account" }, { "x-erafield-provider-key": key },
        { Authorization: "Bearer " + key, "x-api-key": key },
    ]) await assert.rejects(web.playProviderFetch(target, { headers }, undefined, impossible), /destination/);
    await web.playProviderFetch(target, { headers: { Authorization: "Bearer new-draft" } }, undefined, send);
    await web.playProviderFetch("http://localhost:11434/v1/models", {}, undefined, send);
    await web.playProviderFetch(google + ":generateContent", { method: "POST" }, key + "g", send);
    assert.equal(replies.length, flow.length * 2 + 3);
});
