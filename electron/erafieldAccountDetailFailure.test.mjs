import test from "node:test";
import assert from "node:assert/strict";
import {createNativeAccountPresentation,getNativeAccountSecurity,getNativeAccountDetails} from "../src/runtime/erafieldNativeAccountPresentation.js";
const origin="http://127.0.0.1:4180",epoch="a".repeat(32);
const presented=e=>({phase:"verified",assurance:{emailVerified:true,profileComplete:true,mfaSatisfied:false,username:"FixturePlayer"},presentationEpoch:e});
const details={phase:"complete",username:"FixturePlayer",nextRenameEpoch:null,linkedProviders:["google"],mfaSatisfied:false};
test("failed explicit detail refresh clears sensitive last-known details",async()=>{
 let value=details;
 const c=createNativeAccountPresentation({desktop:true,currentOrigin:origin,bridge:{verify:async()=>presented(epoch),subscribeSessionChange(){return ()=>{};}},security:{accountStatus:async()=>{if(value instanceof Error)throw value;return value;},renameAccount:async()=>details}});
 const s=getNativeAccountSecurity(c);await c.verify();
 for(const fail of [{phase:"unavailable"},{phase:"outcome_unknown"},{phase:"session_invalid"},{phase:"session_changed"},{phase:"recovery_in_progress"},new Error("fixture")]){
 value=details;await s.accountStatus();assert.ok(getNativeAccountDetails(c));value=fail;await s.accountStatus();assert.equal(getNativeAccountDetails(c),null);
 }
 c.dispose();
});
test("busy detail response does not misclassify existing verified display as a failed verification",async()=>{
 let value=details;const c=createNativeAccountPresentation({desktop:true,currentOrigin:origin,bridge:{verify:async()=>presented(epoch),subscribeSessionChange(){return ()=>{};}},security:{accountStatus:async()=>value,renameAccount:async()=>details}});
 const s=getNativeAccountSecurity(c);await c.verify();await s.accountStatus();value={phase:"busy"};await s.accountStatus();assert.ok(getNativeAccountDetails(c));c.dispose();
});
