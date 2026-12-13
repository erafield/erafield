import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {Readable} from 'node:stream';
import {createHash} from 'node:crypto';
import {createAlphaNodeReadIngress} from '../api/alphaNodeReadIngress.mjs';
import {accountChallengeBody,accountChallengeHeaders} from '../api/nativeAccountChallengeDocument.mjs';
import {acceptsChallengeDocument,CHALLENGE_URL} from './peer-erafieldAccountChallenge.mjs';
const origin='https://api.erafield.net',path='/v1/native/account-challenge';
function exchange({url=path,method='GET',headers=['Host','api.erafield.net'],encrypted=true,ip='203.0.113.1',httpVersion='1.1'}={}){
 const req=Object.assign(Readable.from([]),{url,method,rawHeaders:headers,socket:{encrypted,remoteAddress:ip},httpVersion,complete:true});
 const res=Object.assign(new EventEmitter(),{destroyed:false,writableEnded:false,headersSent:false,writableFinished:false,writeHead(status,headers){this.status=status;this.headers=headers;this.headersSent=true;},end(body){this.body=body;this.writableEnded=true;this.writableFinished=true;this.emit('finish');}});
 return {async call(fn){await fn(req,res);return res;}};
}
const deny=()=>assert.fail('challenge must not invoke account or writer runtime');
test('exact MAIN-4 page bytes and headers accepted by actual native contract',async()=>{
 const p=createAlphaNodeReadIngress({origin,handle:deny,production:true,contentWriter:deny});
 const r=await exchange({headers:['Host','api.erafield.net','Sec-Fetch-Site','none','Sec-Fetch-Mode','navigate','Accept','text/html']}).call(p);
 assert.equal(r.status,200);assert.equal(createHash('sha256').update(r.body).digest('hex'),'2a686de0defc76b1492a6f9725c4c6900ce5727838468f0784b26ee678b1ff95');
 for(const [k,v] of Object.entries(accountChallengeHeaders))assert.equal(r.headers[k],v);
 assert.equal(r.headers['Content-Length'],r.body.length);
 const responseHeaders=Object.fromEntries(Object.entries(r.headers).map(([k,v])=>[k.toLowerCase(),[String(v)]]));
 assert.equal(acceptsChallengeDocument({url:CHALLENGE_URL,resourceType:'mainFrame',statusCode:r.status,responseHeaders}),true);
 r.body.fill(0);assert.notEqual(accountChallengeBody()[0],0);
});
test('challenge stays within original production TLS, header, origin, normalization and method boundaries',async()=>{
 const p=createAlphaNodeReadIngress({origin,handle:deny,production:true});
 const host=['Host','api.erafield.net'];
 for(const [opt,status] of [
 [{encrypted:false},403],[{httpVersion:'2.0'},403],[{headers:['Host','other.invalid']},403],
 [{headers:[...host,'Origin','https://other.invalid']},403],[{headers:[...host,'Sec-Fetch-Site','cross-site']},403],
 [{headers:[...host,'Cookie','x=y']},400],[{headers:[...host,'Authorization','Bearer fixture.token.value']},400],
 [{headers:[...host,'Proxy-Authorization','Basic fixture']},400],[{headers:[...host,'X-Forwarded-For','1.2.3.4']},400],
 [{headers:[...host,'Host','api.erafield.net']},400],[{headers:[...host,'Content-Length','1']},400],
 [{headers:[...host,'Range','bytes=0-5']},400],[{url:path+'?x=1'},400],[{url:'/v1/native/../native/account-challenge'},400],
 [{url:'/v1/native/account%2dchallenge'},400],[{method:'POST'},405],[{method:'HEAD'},405]
 ]){const r=await exchange(opt).call(p);assert.equal(r.status,status,JSON.stringify(opt));assert.match(r.headers['Content-Type'],/^application\/json/);}
 const closed=createAlphaNodeReadIngress({origin,handle:deny});
 assert.equal((await exchange().call(closed)).status,404);
});
test('challenge requests share production direct-IP rate budget; other routes unchanged',async()=>{
 let calls=0;const p=createAlphaNodeReadIngress({origin,production:true,handle:async()=>{calls++;return Response.json({ok:true},{headers:{'Cache-Control':'no-store'}});}});
 for(let i=0;i<39;i++)assert.equal((await exchange().call(p)).status,200);
 assert.equal((await exchange({url:'/v1/workshop'}).call(p)).status,200);
 assert.equal((await exchange().call(p)).status,429);assert.equal(calls,1);
 assert.equal((await exchange({ip:'203.0.113.2'}).call(p)).status,200);
});
