import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import {createPlayGate, playPolicy, providerWorkerPath, providerWorkerSource} from "../scripts/erafield-play-gate.mjs";
import {sendBrowserProvider} from "../src/runtime/web/providerWorker.js";

const origin = "https://erafield.net";
const workerURL = origin + providerWorkerPath;
const workerHeaders = {"Sec-Fetch-Dest":"worker","Sec-Fetch-Site":"same-origin"};
const getWorker = (headers = workerHeaders) => new Request(workerURL, {headers});

test("restricted play delivers the dedicated worker behind the same access checks without forwarding", async () => {
    const gate = createPlayGate(() => assert.fail("Custom requests must never reach an erafield relay"));
    const env = {ERAFIELD_PLAY_PROVIDERS:"restricted",ERAFIELD_PLAY_PASSWORD:"a".repeat(32)};
    const active = request => gate.fetch(request, env);
    assert.equal((await active(getWorker())).status, 401);
    const auth = {Authorization:"Basic "+btoa("admin:"+env.ERAFIELD_PLAY_PASSWORD)};
    const privateScript = await active(getWorker({...workerHeaders,...auth}));
    assert.equal(privateScript.status, 200);
    assert.equal(await privateScript.text(), providerWorkerSource);
    assert.equal((await gate.fetch(getWorker({...workerHeaders,...auth}), {...env,ERAFIELD_PLAY_PROVIDERS:"offline"})).status, 404);
    env.ERAFIELD_PLAY_ACCESS = "public";
    const script = await active(getWorker());
    assert.equal(script.status, 200);
    assert.equal(await script.text(), providerWorkerSource);
    assert.match(script.headers.get("content-type"), /javascript/);
    assert.match(script.headers.get("cache-control"), /no-store/);
    assert.match(script.headers.get("content-security-policy"), /default-src 'none'; connect-src https: http:\/\/localhost:\* http:\/\/127\.0\.0\.1:\*;/);
    assert.doesNotMatch(playPolicy("restricted"), /connect-src [^;]*https: /);
    for (const dest of ["document","script","serviceworker","sharedworker","empty"])
        assert.equal((await active(getWorker({...workerHeaders,"Sec-Fetch-Dest":dest}))).status, 403);
    assert.equal((await active(getWorker({...workerHeaders,"Sec-Fetch-Site":"cross-site"}))).status, 403);
    assert.equal((await active(new Request(workerURL+"?to=other",{headers:workerHeaders}))).status, 403);
    assert.equal((await active(new Request(workerURL,{method:"POST",headers:workerHeaders}))).status, 403);
});

// Execute the script actually returned by the standalone Pages gate. Simulate
// only message delivery and the remote provider. Do not touch real profiles.
function installWorker(t, fetch) {
    const workers = [];
    class BrowserWorker {
        constructor(url) {
            assert.equal(url, providerWorkerPath);
            workers.push(this);
            this.self = {
                location:new URL(workerURL),
                postMessage:(value,transfer=[])=>{
                    const data = structuredClone(value,{transfer});
                    queueMicrotask(()=>this.onmessage({data}));
                },
                close() {},
            };
            vm.runInNewContext(providerWorkerSource,{self:this.self,URL,Headers,fetch});
        }
        postMessage(input) {
            const data = structuredClone(input);
            queueMicrotask(()=>{if (!this.terminated) this.self.onmessage({data});});
        }
        terminate() { this.terminated = true; }
    }
    const original = Object.getOwnPropertyDescriptor(globalThis,"Worker");
    Object.defineProperty(globalThis,"Worker",{value:BrowserWorker,configurable:true});
    t.after(()=>{
        if (original) Object.defineProperty(globalThis,"Worker",original);
        else delete globalThis.Worker;
    });
    return workers;
}

const json = {"Content-Type":"application/json"};
const post = (extra={})=>({method:"POST",headers:new Headers({...json,...extra}),body:"{}"});
const get = {method:"GET",headers:new Headers()};
test("browser worker streams to the caller, preserves errors and stops on abort or cancellation",async t=>{
    const urls = [];
    const workers = installWorker(t,async (url,options)=>{
        urls.push(url);
        assert.equal(options.credentials,"omit");
        assert.equal(options.redirect,"error");
        assert.equal(options.mode,"cors");
        assert.equal(options.cache,"no-store");
        assert.equal(options.referrerPolicy,"no-referrer");
        if (url.endsWith("/models")) return Response.json({error:"slow down"},{status:429,headers:{"retry-after":"3"}});
        if (url.endsWith("/messages")) return new Response(null,{status:204});
        return new Response(new ReadableStream({start(controller){
            controller.enqueue(new TextEncoder().encode("data: first\n\n"));
        }}),{headers:{"content-type":"text/event-stream"}});
    });
    const first = await sendBrowserProvider("https://openrouter.ai/api/v1/models",get);
    assert.equal(first.status,429);
    assert.equal(first.headers.get("retry-after"),"3");
    assert.deepEqual(await first.json(),{error:"slow down"});
    assert.equal((await sendBrowserProvider("https://api.anthropic.com/v1/messages",post())).status,204);
    const local="http://localhost:11434/v1/chat/completions";
    const controller=new AbortController();
    const reader=(await sendBrowserProvider(local,{...post(),signal:controller.signal})).body.getReader();
    assert.equal(new TextDecoder().decode((await reader.read()).value),"data: first\n\n");
    controller.abort();
    await assert.rejects(reader.read(),{name:"AbortError"});
    const other=await sendBrowserProvider(local,post());
    await other.body.cancel();
    await assert.rejects(sendBrowserProvider(local,{...post(),signal:AbortSignal.abort()}),{name:"AbortError"});
    assert.equal(urls.length,4);
    assert.ok(workers.every(w=>w.terminated));
});

test("worker rejects unrelated routes, credentials, site services and insecure remote targets before fetch",async t=>{
    let count=0;
    installWorker(t,()=>{count++;return Response.json({});});
    for(const url of [
        origin+"/v1/models","https://api.erafield.net/v1/models","https://api.commandcode.ai/provider/v1/models",
        "https://generativelanguage.googleapis.com/v1beta/models","http://example.test/models","http://192.168.1.1/models",
        "https://player:password@example.test/models","https://example.test/v1/models?key=test",
        "https://example.test/v1/files","https://example.test./v1/models",
    ])await assert.rejects(sendBrowserProvider(url,get),TypeError);
    for(const extra of [{"X-erafield-Provider-Key":"fixture"},{Cookie:"secret"},{Authorization:"Basic fixture"},
        {Authorization:"Bearer fixture","x-api-key":"another"},{"Content-Type":"text/plain"}])
        await assert.rejects(sendBrowserProvider("https://example.test/chat/completions",post(extra)),TypeError);
    assert.equal(count,0);
});
