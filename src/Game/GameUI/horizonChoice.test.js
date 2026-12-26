import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { HORIZON_PRESETS, horizonChoice, confirmHorizon } from "./horizonChoice.js";
import { jumpTargetDate } from "../../runtime/jumpDates.js";

test("the Horizon retains the eight native durations and exact landing semantics", () => {
    assert.deepEqual(HORIZON_PRESETS,[0.25,1,3,7,30,90,180,365]);
    for (const days of HORIZON_PRESETS) assert.deepEqual(horizonChoice(days), {mode:"jump",days});
    assert.equal(jumpTargetDate("1912-01-01",horizonChoice("custom","1","months").days),"1912-01-31");
    assert.equal(jumpTargetDate("1912-01-01",horizonChoice("custom","12","hours").days),"1912-01-02");
    assert.equal(jumpTargetDate("1912-01-01",horizonChoice(0.25).days),"1912-01-01");
});
test("custom duration rejects invalid, nonfinite and unknown inputs", () => {
    for(const v of [""," ","0","-1","NaN","Infinity","1e309"]) assert.equal(horizonChoice("custom",v,"days"),null);
    assert.equal(horizonChoice("custom","1","centuries"),null);
    assert.equal(horizonChoice(2),null);
    assert.equal(horizonChoice(null),null);
});
test("selection alone has no side effects; confirmation uses exactly one native route", () => {
    const calls=[],onJump=days=>calls.push(["jump",days]),onAutoJump=()=>calls.push(["auto"]);
    const confirm=(selection,blocked=false,customValue="2",customUnit="weeks")=>confirmHorizon({selection,blocked,customValue,customUnit,onJump,onAutoJump});
    horizonChoice(7);horizonChoice("auto");horizonChoice("custom","2","weeks");
    assert.deepEqual(calls,[]);
    for(const s of [7,"auto","custom"]) assert.equal(confirm(s,true),false);
    assert.equal(confirm(null),false);assert.equal(confirm("custom",false,"-1"),false);
    assert.deepEqual(calls,[]);
    assert.equal(confirm(7),true);assert.equal(confirm("custom"),true);assert.equal(confirm("auto"),true);
    assert.deepEqual(calls,[["jump",7],["jump",14],["auto"]]);
});

test("private UI uses the confirmation path and existing guarded controller", () => {
    const time = readFileSync(new URL("./time.jsx", import.meta.url), "utf8");
    const chooser = readFileSync(new URL("./HorizonChooser.jsx", import.meta.url), "utf8");
    assert.match(time, /HorizonChooser key=\{selectionKey\}/);
    assert.match(time, /blocked=\{blocked \|\| isApplyingParked \|\| !validDate\}/);
    assert.match(time, /onAutoJump=\{\(\) => runJump\(365, "auto"\)\}/);
    assert.match(time, /onJump=\{\(days\) => runJump\(days, "jump"\)\}/);
    assert.match(chooser, /onClick=\{\(\) => setSelection\(opt.days\)\}/);
    assert.match(chooser, /disabled=\{blocked \|\| !choice\} onClick=\{confirm\}/);
});
