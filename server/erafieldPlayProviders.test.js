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
        assert.equal(result,stream);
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
