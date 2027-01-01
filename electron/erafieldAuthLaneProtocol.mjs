// Exact native-only /10 method vocabulary. Never a Request/URL or generic RPC.
import {parsePublicCatalogueTarget} from "../server/erafieldPublicCatalogueContract.js";
const exact=(v,k)=>v&&typeof v==="object"&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
const text=(v,n)=>typeof v==="string"&&Buffer.byteLength(v)<=n&&v.length>0&&!v.includes("\0");
const email=v=>text(v,320)&&v.includes("@")&&!/[\x00-\x20\x7f]/.test(v);
const password=v=>text(v,1024),captcha=v=>text(v,8192)&&!/[\x00-\x20\x7f]/.test(v);
const name=v=>typeof v==="string"&&/^[A-Za-z0-9][A-Za-z0-9_]{1,22}[A-Za-z0-9]$/.test(v);
const noargs=new Set(["verify","profileStatus","finishChosenSignIn","getRememberPreference","signOut","cancelSocial","cancelRecovery","recoveryStatus","rememberSession","restoreRememberedSession","forgetRememberedSession","invalidateCommunityLifecycle","assertCustody","startPersistence","shutdown"]);
const recovery=new Set(["requestRecovery","verifyRecoveryCode","setRecoveredPassword","cancelRecovery","recoveryStatus"]);
const bounded=(v,max=16384)=>{try{return Buffer.byteLength(JSON.stringify(v))<=max;}catch{return false;}};
export function validLaneCall(method,args,flags,allowSetup=false){
 if(!Array.isArray(args)||!bounded(args,method==="workshopAction"&&args.length===1&&args[0]?.operation==="editListing"?128002:16384)||recovery.has(method)&&flags.recoveryEnabled!==true)return false;
 if(method==="beginSocialAuthenticatorSetup")return allowSetup===true&&args.length===1&&["google","discord"].includes(args[0])&&Array.isArray(flags.socialProviders)&&flags.socialProviders.includes(args[0]);
 if(method==="beginAuthenticatorSetup")return allowSetup===true&&args.length===3&&email(args[0])&&password(args[1])&&captcha(args[2]);
 if(method==="verifyAuthenticatorSetup")return allowSetup===true&&args.length===1&&typeof args[0]==="string"&&/^[0-9]{6}$/.test(args[0]);
 if(method==="cancelAuthenticatorSetup")return allowSetup===true&&args.length===0;
 if(method==="linkDiscord")return allowSetup===true&&args.length===1&&args[0]==="discord"&&flags.socialProviders.includes("discord");
 if(noargs.has(method))return args.length===0;
 if(method==="signIn"||method==="signUp")return args.length===3&&email(args[0])&&password(args[1])&&captcha(args[2]);
 if(method==="signInChosen")return (args.length===4||args.length===5&&typeof args[4]==="string"&&args[4].length===6&&/^[0-9]{6}$/.test(args[4]))&&email(args[0])&&password(args[1])&&captcha(args[2])&&typeof args[3]==="boolean";
 if(method==="signInSocial"||method==="signInSocialChosen")return args.length===(method==="signInSocial"?1:2)&&flags.socialProviders.includes(args[0])&&(args.length===1||typeof args[1]==="boolean");
 if(method==="verifySignupEmail")return args.length===3&&email(args[0])&&/^[0-9]{8}$/.test(args[1])&&captcha(args[2]);
 if(method==="requestRecovery")return args.length===2&&email(args[0])&&captcha(args[1]);
 if(method==="verifyRecoveryCode")return args.length===2&&/^[0-9]{8}$/.test(args[0])&&captcha(args[1]);
 if(method==="setRecoveredPassword")return args.length===1&&password(args[0]);
 if(method==="completeProfile")return args.length===1&&name(args[0]);
 if(method==="renameAccount")return args.length===1&&exact(args[0],["expectedUsername","username"])&&name(args[0].expectedUsername)&&name(args[0].username);
 if(method==="reconcilePresentation")return args.length===1&&["user_check","material_resume"].includes(args[0]);
 if(method==="readPresentationDetails")return args.length===1&&exact(args[0],["force"])&&typeof args[0].force==="boolean";
 if(["workshopAction","workshopReviews"].includes(method))return args.length===1&&args[0]&&typeof args[0]==="object"&&!Array.isArray(args[0]); // exact trusted route owner checks again
 if(method==="catalogue"){try{return args.length===1&&!!parsePublicCatalogueTarget(args[0]);}catch{return false;}}
 return false;
}
const chosenReplies=new Set(["signed_in_unverified","signed_in_session_only","profile_required","profile_unconfirmed","sign_out_required","sign_in_denied","email_verification_required","invalid_input","busy","recovery_in_progress","storage_unavailable","cancelled","denied","expired","revocation_unconfirmed","outcome_unknown","unavailable"]);
const setupFailures=new Set(["invalid_input","busy","sign_out_required","sign_in_denied","email_verification_required","profile_required","existing_factor_requires_review","setup_unconfirmed","verification_unconfirmed","challenge_expired","unavailable","storage_unavailable","revocation_unconfirmed"]);
function setupReply(method,v){
 if(exact(v,["phase"]))return setupFailures.has(v.phase)||
  method==="beginSocialAuthenticatorSetup"&&["cancelled","denied","expired","account_mismatch"].includes(v.phase)||
  method==="verifyAuthenticatorSetup"&&v.phase==="verified"||method==="cancelAuthenticatorSetup"&&v.phase==="cancelled";
 if(!["beginAuthenticatorSetup","beginSocialAuthenticatorSetup"].includes(method)||!exact(v,["phase","expiresEpoch","qr"])||v.phase!=="challenge_ready"||
    !Number.isSafeInteger(v.expiresEpoch)||v.expiresEpoch<=0||v.expiresEpoch>Math.floor(Date.now()/1000)+300)return false;
 const qr=v.qr;
 return Array.isArray(qr)&&qr.length>=21&&qr.length<=177&&qr.length%4===1&&Object.keys(qr).length===qr.length&&
  Array.from(qr).every(row=>typeof row==="string"&&row.length===qr.length&&/^[01]+$/.test(row));
}
export function validLaneReply(method,v){
 if(method==="linkDiscord")return exact(v,["phase"])&&["linked","not_linked","session_changed","denied","cancelled","expired","unavailable","busy","outcome_unknown","revocation_unconfirmed"].includes(v.phase);
 if(!["beginAuthenticatorSetup","beginSocialAuthenticatorSetup"].includes(method)&&v&&Object.hasOwn(v,"qr"))return false;
 if(["beginSocialAuthenticatorSetup","beginAuthenticatorSetup","verifyAuthenticatorSetup","cancelAuthenticatorSetup"].includes(method))return setupReply(method,v);
 if(["signInChosen","signInSocialChosen","finishChosenSignIn","cancelSocial"].includes(method))return exact(v,["phase"])&&(chosenReplies.has(v.phase)||method!=="cancelSocial"&&v.phase==="session_invalid");
 if(method==="getRememberPreference")return exact(v,["phase"])&&v.phase==="unavailable"||exact(v,["phase","remember"])&&typeof v.remember==="boolean"&&(v.phase==="known"||v.phase==="missing"&&v.remember===true);
 if(method==="assertCustody"||method==="startPersistence"||method==="shutdown")return typeof v==="boolean";
 if(method==="invalidateCommunityLifecycle"||method==="reconcilePresentation")return v===null;
 if(method==="catalogue")return exact(v,["status","body"])&&Number.isInteger(v.status)&&(v.status===200||v.status>=400&&v.status<=599)&&v.body instanceof Uint8Array&&v.body.byteLength>0&&v.body.byteLength<=(v.status===200?2000000:4096);
 if(!v||typeof v!=="object"||Array.isArray(v))return false;
 try{return Buffer.byteLength(JSON.stringify(v))<=(method==="workshopAction"||method==="workshopReviews"?2000000:16384);}catch{return false;}
}
export const laneUnavailable=()=>Object.freeze({phase:"unavailable"});
