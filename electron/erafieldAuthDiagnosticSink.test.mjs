import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {createLocalAuthDiagnosticSink} from './erafieldConnectedHost.mjs';
function fixture(t){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'erafield-diagnostic-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 return root;
}
const entries=root=>fs.readdirSync(root).sort();
test('lazy fixed-label output independent of GUI console streams',async t=>{
 const root=fixture(t),sink=createLocalAuthDiagnosticSink(root);
 assert.deepEqual(entries(root),[]);
 sink.emit('other','password','response_json');
 sink.emit('transport','unexpected-input','response_json');
 sink.emit('transport','password','not-a-stage');
 assert.deepEqual(entries(root),[]);
 sink.emit('transport','password','response_json');
 sink.emit('lifecycle','password','sdk_error');
 assert.deepEqual(entries(root),[],'emission is memory-only');
 await sink.close();
 assert.equal(entries(root).length,1);
 assert.match(entries(root)[0],/^auth-diagnostic-[a-f0-9-]{36}\.log$/);
 assert.equal(fs.readFileSync(path.join(root,entries(root)[0]),'utf8'),'ERAFIELD_AUTH_DIAGNOSTIC transport password response_json\nERAFIELD_AUTH_DIAGNOSTIC lifecycle password sdk_error\n');
 sink.emit('lifecycle','logout','ack_missing');
 await sink.close();
 assert.equal(fs.readFileSync(path.join(root,entries(root)[0]),'utf8').split('\n').length,3);
});
test('bounds queued records and number of files without overwriting prior evidence',async t=>{
 const root=fixture(t);
 for(let i=0;i<8;i++){
  const sink=createLocalAuthDiagnosticSink(root);
  for(let n=0;n<70;n++)sink.emit('transport','verify','response_accepted');
  await sink.close();
 }
 assert.equal(entries(root).length,8);
 const before=entries(root).map(n=>fs.readFileSync(path.join(root,n),'utf8'));
 assert.ok(before.every(v=>v.split('\n').length===65&&Buffer.byteLength(v)<=8192));
 const extra=createLocalAuthDiagnosticSink(root);
 extra.emit('transport','logout','response_status');await extra.close();
 assert.equal(entries(root).length,8);
 assert.deepEqual(entries(root).map(n=>fs.readFileSync(path.join(root,n),'utf8')),before);
});
test('unavailable or changed directory never creates output or throws',async t=>{
 const root=fixture(t),missing=createLocalAuthDiagnosticSink(path.join(root,'missing'));
 assert.doesNotThrow(()=>missing.emit('transport','password','response_status'));await missing.close();
 const sub=path.join(root,'owned');fs.mkdirSync(sub);
 const sink=createLocalAuthDiagnosticSink(sub);
 fs.renameSync(sub,path.join(root,'original'));fs.mkdirSync(sub);
 assert.doesNotThrow(()=>sink.emit('transport','password','response_status'));await sink.close();
 assert.deepEqual(entries(sub),[]);assert.deepEqual(entries(path.join(root,'original')),[]);
});
test('asynchronous open failure never reaches caller and never retries output',async t=>{
 const root=fixture(t),sink=createLocalAuthDiagnosticSink(root);
 let calls=0;const mock=t.mock.method(fs.promises,'open',async()=>{calls++;throw Error('fixture I/O failure');});
 assert.doesNotThrow(()=>sink.emit('transport','password','response_status'));
 assert.equal(calls,0,'no filesystem operation in emitter');
 sink.emit('transport','password','response_json');
 await sink.close();mock.mock.restore();
 assert.equal(calls,1);assert.deepEqual(entries(root),[]);
 assert.doesNotThrow(()=>sink.emit('transport','password','response_status'));await sink.close();
 assert.equal(calls,1);assert.deepEqual(entries(root),[]);
});
test('short asynchronous write closes the handle, drops queued output and never retries',async t=>{
 const root=fixture(t),sink=createLocalAuthDiagnosticSink(root),open=fs.promises.open;
 let writes=0,closes=0;
 const mock=t.mock.method(fs.promises,'open',async(...args)=>{
  const h=await open(...args);
  return {stat:()=>h.stat(),write:async()=>{writes++;return {bytesWritten:0};},close:async()=>{closes++;await h.close();}};
 });
 sink.emit('transport','password','response_status');sink.emit('lifecycle','password','sdk_error');
 await sink.close();mock.mock.restore();
 assert.equal(writes,1);assert.equal(closes,1);assert.equal(entries(root).length,1);
 assert.equal(fs.statSync(path.join(root,entries(root)[0])).size,0);
});

test('only fixed recovery and OAuth transport labels are retained',async t=>{
 const root=fixture(t),sink=createLocalAuthDiagnosticSink(root);
 const ops=['recovery_request','recovery_verify','recovery_update','recovery_logout','oauth_exchange','oauth_refresh','oauth_logout'];
 for(const op of ops)sink.emit('transport',op,'response_accepted');
 for(const op of ['recovery_unknown','oauth_unknown','/auth/v1/recover'])sink.emit('transport',op,'response_accepted');
 await sink.close();
 assert.equal(entries(root).length,1);
 assert.equal(fs.readFileSync(path.join(root,entries(root)[0]),'utf8'),ops.map(op=>'ERAFIELD_AUTH_DIAGNOSTIC transport '+op+' response_accepted\n').join(''));
});
