import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {installOrdinaryWorkshopBridge,ordinaryChannels} from './erafieldOrdinaryWorkshopBridge.mjs';
test('file selection feedback is bounded and does not expose a path or start publication',async t=>{
 const handlers=new Map(),wc=new EventEmitter(),state={phase:'verified',account:{accountId:'12345678-1234-4234-8234-123456789012',emailVerified:true,profileComplete:true}};let code='JSON_VALUE_LIMIT',current=state;
 wc.mainFrame={url:'http://127.0.0.1:4180/'};wc.isDestroyed=()=>false;
 const bridge=installOrdinaryWorkshopBridge({ipcMain:{handle:(k,v)=>handlers.set(k,v),removeHandler:k=>handlers.delete(k)},webContents:wc,parent:{},dialog:{showOpenDialog:async()=>({canceled:false,filePaths:['C:/private/fixture.zip']}),showMessageBox:()=>assert.fail()},accountRuntime:{subscribeSessionChange:()=>()=>{},sessionClient:{getState:()=>current}},workshop:{install:()=>assert.fail(),capture:()=>assert.fail(),publish:()=>assert.fail(),list:()=>assert.fail(),retry:()=>assert.fail(),check:()=>assert.fail()},readFile:async()=>({bytes:Buffer.from('fixture'),mediaType:'application/zip'}),decodeFile:async()=>{if(code==='changed-session')current={phase:'signed_out'};throw Object.assign(Error('private path / token'),{code});},normalizeMetadata:()=>assert.fail()});
 t.after(()=>bridge.dispose());
 const call=()=>handlers.get(ordinaryChannels.chooseFile)({sender:wc,senderFrame:wc.mainFrame});
 for(const [key,value] of [['JSON_VALUE_LIMIT','file_complex'],['SCENARIO_FILE_LIMIT','file_too_large'],['WORKSHOP_FILE_CHANGED','file_changed'],['INVALID_PATH','file_invalid'],['unknown','file_invalid'],['changed-session','session_changed']]){code=key;assert.deepEqual(await call(),{phase:value});}
});

test('native cover preview is an optional bounded projection of the selected source',async t=>{
 const handlers=new Map(),wc=new EventEmitter(),state={phase:'verified',account:{accountId:'12345678-1234-4234-8234-123456789012',emailVerified:true,profileComplete:true}};let preview={mediaType:'image/jpeg',base64:'/9j/2Q==',width:1,height:1,privatePath:'C:/private/cover.png'};
 wc.mainFrame={url:'http://127.0.0.1:4180/'};wc.isDestroyed=()=>false;
 const bridge=installOrdinaryWorkshopBridge({ipcMain:{handle:(k,v)=>handlers.set(k,v),removeHandler:k=>handlers.delete(k)},webContents:wc,parent:{},dialog:{showOpenDialog:async()=>({canceled:false,filePaths:['C:/private/fixture.zip']}),showMessageBox:()=>assert.fail()},accountRuntime:{subscribeSessionChange:()=>()=>{},sessionClient:{getState:()=>state}},workshop:{install:()=>assert.fail(),capture:()=>assert.fail(),publish:()=>assert.fail(),list:()=>assert.fail(),retry:()=>assert.fail(),check:()=>assert.fail()},readFile:async()=>({bytes:Buffer.from('fixture'),mediaType:'application/zip'}),decodeFile:async()=>({bundle:{scenario:{name:'Fixture'}},preview}),normalizeMetadata:()=>assert.fail()});
 t.after(()=>bridge.dispose());
 const call=()=>handlers.get(ordinaryChannels.chooseFile)({sender:wc,senderFrame:wc.mainFrame});
 const r=await call();assert.equal(r.phase,'selected');assert.deepEqual(r.coverPreview,{mediaType:"image/jpeg",base64:preview.base64,width:1,height:1});assert(!JSON.stringify(r).includes('private'));
 for(const bad of [{...preview,mediaType:"image/svg+xml"},{...preview,width:641},{...preview,height:481},{...preview,base64:"YWJjZA=="},{...preview,base64:"/9j/2R=="},{...preview,base64:'A'.repeat(85340)},{...preview,base64:'https://example.invalid'},{...preview,height:0},null]){preview=bad;const r=await call();assert.equal(r.phase,'selected');assert(!Object.hasOwn(r,'coverPreview'));}
});
