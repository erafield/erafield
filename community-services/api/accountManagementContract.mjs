// Minimal account self-management projection; never contains provider subjects or credentials.
import {exact,uuid} from './contentWriterContracts.mjs';
const reserved=new Set(['admin','administrator','moderator','staff','support','system','erafield','official','root','null','undefined']);
export const validUsername=v=>typeof v==='string'&&v.length>=3&&v.length<=24&&/^[A-Za-z0-9][A-Za-z0-9_]*[A-Za-z0-9]$/.test(v)&&!/[^A-Za-z0-9_]/.test(v)&&!reserved.has(v.toLowerCase());
export const validRename=v=>exact(v,['expectedUsername','username'])&&validUsername(v.expectedUsername)&&validUsername(v.username);
export const accountManagementPath='/v1/me/account';
export function managementProjection(v,accountId){
 if(!exact(v,['schemaVersion','accountId','username','nextRenameEpoch','linkedProviders','mfaSatisfied'])||v.schemaVersion!==1||!uuid(accountId)||v.accountId!==accountId||!validUsername(v.username)||!(v.nextRenameEpoch===null||Number.isSafeInteger(v.nextRenameEpoch)&&v.nextRenameEpoch>0&&v.nextRenameEpoch<=9007199254740)||!Array.isArray(v.linkedProviders)||v.linkedProviders.length>3||!v.linkedProviders.every(x=>['email','google','discord'].includes(x))||new Set(v.linkedProviders).size!==v.linkedProviders.length||v.linkedProviders.join(',')!==[...v.linkedProviders].sort().join(',')||typeof v.mfaSatisfied!=='boolean')throw Error('INVALID_ACCOUNT_MANAGEMENT_RESULT');
 return Object.freeze({...v,linkedProviders:Object.freeze([...v.linkedProviders])});
}
export const managementConflicts=Object.freeze(['USERNAME_UNAVAILABLE','USERNAME_COOLDOWN','USERNAME_CHANGED']);
