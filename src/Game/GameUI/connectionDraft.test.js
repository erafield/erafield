import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createConnectionDraft, changeConnectionDraft, changeDraftProvider, connectionDraftDirty, planConnectionSave, commitConnectionDraft } from "./connectionDraft.js";

const storage = new Map();
globalThis.localStorage = {
    getItem:key=>storage.get(key)??null,
    setItem:(key,value)=>storage.set(key,String(value)),
    removeItem:key=>storage.delete(key),
    key:i=>[...storage.keys()][i]??null,
    get length(){return storage.size;},
};
const config=await import("../AI/providerConfig.js");
const allowed=config.PROVIDER_OPTIONS.filter(o=>o.value!==config.AGENT_PROVIDER).map(o=>o.value);
const draft=(provider,name,extra={})=>createConnectionDraft(null,{provider,name,...extra});
const change=(d,patch)=>Object.entries(patch).reduce((a,[k,v])=>changeConnectionDraft(a,k,v),d);
test.beforeEach(()=>{storage.clear();storage.set("ai_gemini_default_chain_v3","1");config.getConnections();});

test("creating and cancelling a draft never writes canonical storage",()=>{
    const initial=new Map(storage);
    const d=change(createConnectionDraft(),{name:"cancelled",apiKey:"FAKE_TEST_KEY"});
    assert.equal(connectionDraftDirty(d),true);
    assert.deepEqual(storage,initial);
    assert.equal(connectionDraftDirty(createConnectionDraft()),false);
});
test("three sequential saves use stable distinct IDs and do not touch the fallback order",()=>{
    const initial=config.getConnections().length, models=config.getFallbackList();
    const rows=[draft("gemini","Google test",{apiKey:"FAKE_GOOGLE"}),draft("openai-compatible","Gateway test",{endpoint:"https://gateway.invalid/v1",apiKey:"FAKE_GATEWAY"}),draft("anthropic","Claude test",{apiKey:"FAKE_ANTHROPIC"})];
    const ids=rows.map(d=>{const r=commitConnectionDraft(d,config,allowed);assert.equal(r.ok,true);return r.id;});
    assert.equal(new Set(ids).size,3);
    assert.equal(config.getConnections().length,initial+3);
    assert.deepEqual(config.getFallbackList(),models);
    assert.deepEqual(config.getConnections().filter(c=>ids.includes(c.id)).map(c=>c.name),rows.map(r=>r.fields.name));
});
test("saved connection edits keep ID, linked model and task preference; cancel leaves key untouched",()=>{
    const r=commitConnectionDraft(draft("openai-compatible","gateway",{endpoint:"https://gateway.invalid/v1",apiKey:"FAKE_ORIGINAL"}),config,allowed);
    const id=r.id,entry=config.addEntry({connectionId:id,model:"test-model"});config.setTaskPick("advisor",entry);
    const stored=config.getConnections().find(c=>c.id===id);
    const discarded=change(createConnectionDraft(stored),{apiKey:"FAKE_DISCARDED"});
    assert.equal(connectionDraftDirty(discarded),true);
    assert.equal(config.getConnections().find(c=>c.id===id).apiKey,"FAKE_ORIGINAL");
    const result=commitConnectionDraft(change(createConnectionDraft(stored),{name:"renamed"}),config,allowed);
    assert.equal(result.id,id);
    assert.equal(config.getConnections().find(c=>c.id===id).apiKey,"FAKE_ORIGINAL");
    assert.equal(config.getFallbackList().find(e=>e.id===entry).connectionId,id);
    assert.equal(config.getTaskPick("advisor"),entry);
});
test("switching provider clears incompatible draft fields and never changes saved credentials until save",()=>{
    const d=draft("openai-compatible","Gateway",{endpoint:"https://gateway.invalid/v1",apiKey:"FAKE_KEY",customParams:'{"top_p":0.9}',toolStrict:true,suggestedModel:"some-model"});
    const id=commitConnectionDraft(d,config,allowed).id;
    const saved=config.getConnections().find(c=>c.id===id);
    const changed=changeDraftProvider(createConnectionDraft(saved),"anthropic-compatible",allowed);
    assert.deepEqual(changed.fields,{provider:"anthropic-compatible",name:"Gateway",apiKey:"",endpoint:"",customParams:"",toolStrict:false,suggestedModel:""});
    assert.equal(config.getConnections().find(c=>c.id===id).apiKey,"FAKE_KEY");
    const roundtrip=changeDraftProvider(changed,"openai-compatible",allowed);
    assert.equal(roundtrip.fields.apiKey,"");
    const result=commitConnectionDraft(change(changed,{endpoint:"https://another.invalid/v1",apiKey:"FAKE_NEW"}),config,allowed);
    assert.equal(result.id,id);
    assert.equal(config.getConnections().find(c=>c.id===id).apiKey,"FAKE_NEW");
});
test("reject unavailable provider, malformed endpoints and non-object JSON before writes",()=>{
    const initial=new Map(storage);
    for(const endpoint of ["file:///tmp/x","javascript:alert(1)","https://user:pass@gateway.invalid/v1","https://gateway.invalid/#fragment","not a URL"]){
        assert.equal(commitConnectionDraft(draft("openai-compatible","bad",{endpoint}),config,allowed).reason,"endpoint");
    }
    for(const customParams of ["[1]","null","{",'"string"',"1"]){
        assert.equal(commitConnectionDraft(draft("gemini","bad",{customParams}),config,allowed).reason,"params");
    }
    assert.equal(commitConnectionDraft(draft("agent","blocked"),config,allowed).reason,"provider");
    assert.deepEqual(storage,initial);
});
test("stale draft fails closed on concurrent update or deletion",()=>{
    const id=commitConnectionDraft(draft("gemini","A",{apiKey:"FAKE_ORIGINAL"}),config,allowed).id;
    const d=change(createConnectionDraft(config.getConnections().find(c=>c.id===id)),{name:"draft"});
    config.updateConnection(id,{apiKey:"FAKE_CHANGED_ELSEWHERE"});
    assert.equal(commitConnectionDraft(d,config,allowed).reason,"stale");
    assert.equal(config.getConnections().find(c=>c.id===id).apiKey,"FAKE_CHANGED_ELSEWHERE");
    config.removeConnection(id);
    assert.equal(commitConnectionDraft(d,config,allowed).reason,"stale");
});
test("unchanged edit never calls update and legacy invalid parameters are not silently erased",()=>{
    const id=config.addConnection({provider:"gemini",name:"Legacy",customParams:"{"});
    const old=config.getConnections().find(c=>c.id===id);
    const readOnly={...config,updateConnection:()=>{throw new Error("unexpected update");}};
    assert.equal(commitConnectionDraft(createConnectionDraft(old),readOnly,allowed).kind,"unchanged");
    assert.equal(commitConnectionDraft(change(createConnectionDraft(old),{name:"Legacy renamed"}),config,allowed).ok,true);
    assert.equal(config.getConnections().find(c=>c.id===id).customParams,"{");
});
test("empty and duplicate new drafts do not add records; same provider with different credentials remains supported",()=>{
    const before=config.getConnections().length;
    assert.equal(commitConnectionDraft(createConnectionDraft(),config,allowed).reason,"empty");
    const d=draft("gemini","Shared",{apiKey:"FAKE_ONE"});
    assert.equal(commitConnectionDraft(d,config,allowed).ok,true);
    assert.equal(commitConnectionDraft(d,config,allowed).reason,"duplicate");
    assert.equal(commitConnectionDraft(change(d,{apiKey:"FAKE_TWO"}),config,allowed).ok,true);
    assert.equal(config.getConnections().length,before+2);
});
test("private UI uses draft controls and common guarded close and navigation",()=>{
    const s=readFileSync(new URL("./settings.jsx",import.meta.url),"utf8");
    const p=s.slice(s.indexOf("const PrivateConnectionsSection ="),s.indexOf("const ConnectionsSection ="));
    assert.ok(p.includes("commitConnectionDraft(draft,{getConnections,addConnection,updateConnection},allowed)"));
    assert.ok(!p.includes("<ApiProviderSelector"));
    assert.ok(p.includes("providerOptionsFor("));
    assert.ok(p.includes("Save &amp; add another"));
    assert.ok(p.includes("getTaskRoutingSnapshot")||p.includes("readFallbackView(true)"));
    assert.ok(s.includes("onSectionChange={changeSettingsSection}"));
    assert.ok(s.includes("onClose={closeSettings}"));
    assert.ok(s.includes("if (!discardConnectionDraft())return false;"));
    assert.ok(s.includes("connectionDraftDirty(connectionDraft)"));
});
