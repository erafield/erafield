import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stepNativeNumber } from "./stepNativeNumber.js";

// Test the delegation boundary, not a second numeric implementation.
// Chromium's actual stepping and React's controlled input route are exercised
// separately in the isolated packed renderer.
function fixture({value="12",next="13",min="",max="",step="1",disabled=false,readOnly=false,badInput=false,fieldset=false}={}) {
    const calls=[];
    class Input {
        get value(){return this.raw;}
        set value(v){this.raw=v;calls.push(["setter",v]);}
    }
    class Event {constructor(type,options){this.type=type;this.bubbles=options.bubbles;}}
    const probe={value,step,min,max,valueAsNumber:Number(next),removeAttribute:k=>calls.push(["remove",k]),setAttribute:(k,v)=>calls.push(["attribute",k,v]),
        stepUp(){calls.push(["up"]);this.value=next;},stepDown(){calls.push(["down"]);this.value=next;}};
    const input=Object.assign(new Input(),{raw:value,type:"number",min,max,step,disabled,readOnly,validity:{badInput},
        matches:s=>s===":disabled"&&fieldset,cloneNode:deep=>{calls.push(["clone",deep]);return probe;},
        ownerDocument:{defaultView:{HTMLInputElement:Input,Event}},dispatchEvent:e=>calls.push(["event",e.type,e.bubbles])});
    return {input,probe,calls};
}
test("native stepping publishes only one normal input event",()=>{
    const {input,calls}=fixture();
    assert.equal(stepNativeNumber(input,1),true);
    assert.deepEqual(calls,[["clone",false],["up"],["setter","13"],["event","input",true]]);
});
test("disabled, inherited disabled, read-only and malformed input never reach the native setter",()=>{
    for(const flags of [{disabled:true},{readOnly:true},{badInput:true},{fieldset:true}]){
        const {input,calls}=fixture(flags);
        assert.equal(stepNativeNumber(input,1),false);assert.deepEqual(calls,[]);
    }
});
test("reject unchanged or out-of-range native result without dispatch",()=>{
    for(const args of [{next:"12"},{next:"13",max:"12"},{next:"-1",min:"0"},{next:"Infinity"}]){
        const {input,calls}=fixture(args);
        assert.equal(stepNativeNumber(input,1),false);assert.ok(!calls.some(c=>c[0]==="setter"||c[0]==="event"));
    }
});
test("unrestricted fraction delegates to native unit increments using the current fraction as step base",()=>{
    const {input,probe,calls}=fixture({value:"0.25",next:"1.25",min:"0",step:"any"});
    assert.equal(stepNativeNumber(input,1),true);
    assert.equal(probe.step,"1");assert.ok(calls.some(c=>c[0]==="attribute"&&c[1]==="value"&&c[2]==="0.25"));
    assert.deepEqual(calls.at(-1),["event","input",true]);
});
test("native input, finite keyboard semantics and private opt-in remain intact",()=>{
    const source=readFileSync(new URL("./AtlasNumberInput.jsx",import.meta.url),"utf8");
    assert.ok(source.includes('if (!PRIVATE_BUILD) return <input {...inputProps}/>'));
    assert.ok(source.includes('onKeyDown?.(event)'));
    assert.ok(source.includes('props.step !== "any"'));
    assert.ok(source.includes('tabIndex={-1}'));
    assert.ok(source.includes('type:"number"'));
    const designer=readFileSync(new URL("../Game/GameUI/DesignerMilitaryControls.jsx",import.meta.url),"utf8");
    assert.ok(designer.includes('ok=onAccept(raw)'));
    assert.ok(designer.includes('setScratch(ok?null:raw)'));
    assert.ok(designer.includes('onBlur={()=>{setScratch(null);setInvalid(false);}}'));
});
