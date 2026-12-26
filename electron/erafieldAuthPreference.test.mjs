import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import {randomUUID} from "node:crypto";
import {createAuthPreference} from "./erafieldAuthPreference.mjs";
test("missing and unknown are not opt-out; explicit false persists, malformed or lost custody never overwritten",t=>{
 const directory=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),"ef-preference-"))),profileId=randomUUID();let owned=true;
 t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));const p=createAuthPreference({directory,profileId,assertCustody:()=>owned}),file=path.join(directory,"remember-preference.json");
 assert.deepEqual(p.read(),{phase:"missing",remember:true});assert.equal(p.write(false),true);assert.deepEqual(p.read(),{phase:"known",remember:false});const first=fs.statSync(file);assert.equal(p.write(false),true);assert.equal(fs.statSync(file).mtimeMs,first.mtimeMs);
 assert.equal(p.write(true),true);assert.deepEqual(p.read(),{phase:"known",remember:true});owned=false;assert.deepEqual(p.read(),{phase:"unavailable"});assert.equal(p.write(false),false);owned=true;
 fs.writeFileSync(file,"malformed");assert.deepEqual(p.read(),{phase:"unavailable"});assert.equal(p.write(false),false);assert.equal(fs.readFileSync(file,"utf8"),"malformed");
});
