import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {ServerResponse,IncomingMessage} from 'node:http';
import {Duplex} from 'node:stream';
import {randomUUID,createHash} from 'node:crypto';
import {createAlphaNodeReadIngress} from '../api/alphaNodeReadIngress.mjs';

const origin='https://api.erafield.net',scenarioId=randomUUID(),versionId=randomUUID();
const url='/v1/workshop/'+scenarioId+'/versions/'+versionId+'/package';
const archive=Buffer.from('test package');
const digest=createHash('sha256').update(archive).digest('hex');
function setup({status=200,sha=digest,flag=false,fail=false}={}){
 const calls=[];
 const ingress=createAlphaNodeReadIngress({origin,production:true,ordinaryWorkshop:true,contentRead:true,
  handle:async()=>status===200?new Response(archive,{headers:{'Cache-Control':'no-store','Content-Type':flag?'image/png':'application/zip','Content-Length':String(archive.length),'X-Content-SHA256':sha}}):Response.json({error:{code:'NOT_PUBLIC'}},{status,headers:{'Cache-Control':'no-store'}}),
  completedTransfer:async entry=>{calls.push(entry);if(fail)throw Error('offline');}});
 const attempt=async finish=>{
  const req=Object.assign(new EventEmitter(),{method:'GET',url:flag?'/v1/flags/'+scenarioId+'/image':url,rawHeaders:['Host','api.erafield.net'],socket:{encrypted:true,remoteAddress:'203.0.113.42'},httpVersion:'1.1'});
  const res=Object.assign(new EventEmitter(),{destroyed:false,writableEnded:false,writableFinished:false,headersSent:false,
   writeHead(status){this.status=status;this.headersSent=true;},
   end(body){this.body=body;this.writableEnded=true;if(finish==='delayed'){this.writableFinished=true;setImmediate(()=>{this.emit('finish');this.emit('close');});return;}if(finish){this.writableFinished=true;this.emit('finish');}this.emit('close');}
  });
  await ingress(req,res);return res;
 };
 return {attempt,calls,ingress};
}
test('count one completed server delivery per response, never the close event or a partial response',async()=>{
 const {attempt,calls}=setup();
 await attempt(false);assert.deepEqual(calls,[]);
 for(let n=1;n<=3;n++){
  const res=await attempt(true);assert.equal(res.status,200);assert.deepEqual(res.body,archive);
  assert.equal(calls.length,n);assert.deepEqual(calls.at(-1),{scenarioId,versionId});
 }
});
test('a writable response can schedule its finish notification after end returns',async()=>{
 const {attempt,calls}=setup();
 await attempt('delayed');
 assert.deepEqual(calls,[{scenarioId,versionId}]);
});
test('Node ServerResponse counts once after the last socket write completes',async()=>{
 const {ingress,calls}=setup();
 const chunks=[];
 const socket=new Duplex({
  read(){},
  write(chunk,encoding,done){
   assert.equal(calls.length,0);
   chunks.push(Buffer.from(chunk));setImmediate(done);
  }
 });
 socket.encrypted=true;socket.remoteAddress='203.0.113.42';
 const req=Object.assign(new IncomingMessage(socket),{method:'GET',url,rawHeaders:['Host','api.erafield.net'],httpVersion:'1.1',httpVersionMajor:1,httpVersionMinor:1});
 const res=new ServerResponse(req);
 res.assignSocket(socket);
 try{
  await ingress(req,res);
  assert.equal(res.statusCode,200);assert.equal(res.writableFinished,true);
  assert.deepEqual(Buffer.concat(chunks).subarray(-archive.length),archive);
  assert.deepEqual(calls,[{scenarioId,versionId}]);
 }finally{socket.destroy();}
});
test('failed or unrelated requests do not count',async()=>{
 for(const [options,status] of [[{status:404},404],[{status:503},503],[{sha:'0'.repeat(64)},503],[{flag:true},200]]){
  const {attempt,calls}=setup(options);assert.equal((await attempt(true)).status,status);assert.deepEqual(calls,[]);
 }
});
test('an accounting outage never resends, retries or retracts a successful package',async()=>{
 const {attempt,calls}=setup({fail:true});
 const res=await attempt(true);assert.equal(res.status,200);assert.deepEqual(res.body,archive);assert.equal(calls.length,1);
});
