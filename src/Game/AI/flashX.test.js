import assert from "node:assert/strict";
import test from "node:test";
import { isCommandFlashX, refusedFlashXEffort, shouldUseLowFlashXEffort } from "./flashX.js";

const endpoint = "https://api.commandcode.ai/provider/v1";
const model = "z-ai/glm-5.3-flashx";
const turn = { wantsReasoning:true, taskKey:"jumpForward", tool:{name:"submit_jump_result"}, customParams:{} };

test("FlashX is specific to the exact model and Command Code route", () => {
    assert.equal(isCommandFlashX(endpoint + "/", model), true);
    for (const other of [model.slice(0, -1), model + "-other", "glm-5.3-flashx", ""]) {
        assert.equal(isCommandFlashX(endpoint, other), false);
    }
    for (const other of [endpoint + "?x=1", endpoint + "/alias", "https://other.invalid/provider/v1", "http://api.commandcode.ai/provider/v1"]) {
        assert.equal(isCommandFlashX(other, model), false);
    }
});

test("automatic low effort is restricted to reasoning-enabled timeline tasks", () => {
    assert.equal(shouldUseLowFlashXEffort(turn), true);
    assert.equal(shouldUseLowFlashXEffort({...turn, taskKey:"autoJumpForward"}), true);
    for (const patch of [{taskKey:"advisor"}, {taskKey:"idleDiplomacy"}, {tool:null}, {tool:{name:"other"}}, {wantsReasoning:false}]) {
        assert.equal(shouldUseLowFlashXEffort({...turn,...patch}), false);
    }
    for (const key of ["reasoning_effort","reasoning","thinking","enable_thinking","thinking_budget"]) {
        assert.equal(shouldUseLowFlashXEffort({...turn,customParams:{[key]:null}}), false);
    }
    assert.equal(shouldUseLowFlashXEffort({...turn,customParams:{top_p:0.95}}), true);
});

test("only an effort-specific rejection qualifies for the compatibility retry", () => {
    assert.equal(refusedFlashXEffort({error:{param:"reasoning_effort"}}, ""), true);
    assert.equal(refusedFlashXEffort({}, "Unsupported parameter: reasoning_effort"), true);
    assert.equal(refusedFlashXEffort({}, "reasoning_effort must be high"), true);
    assert.equal(refusedFlashXEffort({error:{param:"tools"}}, "invalid reasoning_effort"), false);
    for (const message of ["invalid schema","unsupported streaming","invalid tool","unknown model","rate limit","reasoning_effort"]) {
        assert.equal(refusedFlashXEffort({},message), false);
    }
});
