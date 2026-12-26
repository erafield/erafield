// Sanitized presentation only. The trusted runtime remains authoritative.
const exact=(v,k)=>v&&typeof v==="object"&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
export const validPresentedUsername=v=>typeof v==="string"&&v.length>=3&&v.length<=24&&/^[A-Za-z0-9][A-Za-z0-9_]*[A-Za-z0-9]$/.test(v)&&!/[^A-Za-z0-9_]/.test(v);
export const validPresentedRename=v=>exact(v,["expectedUsername","username"])&&validPresentedUsername(v.expectedUsername)&&validPresentedUsername(v.username);
export const securityMethods=Object.freeze(["accountStatus","renameAccount","rememberSession","restoreRememberedSession","forgetRememberedSession"]);
const common=["unavailable","busy","invalid_input","session_invalid","session_changed","outcome_unknown","revocation_unconfirmed","recovery_in_progress"];
const phases={accountStatus:common,renameAccount:[...common,"username_changed","username_cooldown","username_unavailable"],rememberSession:[...common,"remembered","storage_unavailable"],restoreRememberedSession:[...common,"storage_unavailable","sign_in_required","restored","restored_session_only"],forgetRememberedSession:[...common,"forgotten","storage_unavailable"]};
export function projectAccountSecurity(v,method){
 if((method==="accountStatus"||method==="renameAccount")&&exact(v,["phase","username","nextRenameEpoch","linkedProviders","mfaSatisfied"])&&v.phase==="complete"&&validPresentedUsername(v.username)&&(v.nextRenameEpoch===null||Number.isSafeInteger(v.nextRenameEpoch)&&v.nextRenameEpoch>0&&v.nextRenameEpoch<=9007199254740)&&Array.isArray(v.linkedProviders)&&v.linkedProviders.length<=3&&v.linkedProviders.every(x=>["email","google","discord"].includes(x))&&new Set(v.linkedProviders).size===v.linkedProviders.length&&typeof v.mfaSatisfied==="boolean")return Object.freeze({...v,linkedProviders:Object.freeze([...v.linkedProviders])});
 return Object.freeze({phase:exact(v,["phase"])&&phases[method]?.includes(v.phase)?v.phase:"unavailable"});
}
