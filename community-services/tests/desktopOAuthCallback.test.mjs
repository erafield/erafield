import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {createDesktopOAuthCallback,validateDesktopOAuthStart} from '../client/desktopOAuthCallback.mjs';
function send(url,opts={}){return new Promise((resolve,reject)=>{const q=http.request(url,{agent:false,...opts},r=>{let body='';r.setEncoding('utf8');r.on('data',x=>body+=x);r.on('end',()=>resolve({status:r.statusCode,headers:r.headers,body}));});q.on('error',reject);q.end();});}
test('real loopback listener requires exact host/path/method, rejects token fragments and duplicate code, accepts once without echo',async()=>{
 const a=await createDesktopOAuthCallback({timeoutMs:10000});
 try{
  const u=new URL(a.redirectTo);assert.equal(u.hostname,'127.0.0.1');assert.match(u.pathname,/^\/erafield\/oauth\/[A-Za-z0-9_-]{32}$/);
  for(const [url,opts] of [[a.redirectTo+'?code=x',{method:'POST'}],[a.redirectTo+'?code=x',{headers:{Host:'other.invalid'}}],[a.redirectTo+'?code=x',{headers:{'X-Forwarded-For':'127.0.0.1'}}],[u.origin+'/wrong?code=x',{}],[a.redirectTo+'?code=x&code=y',{}],[a.redirectTo+'?code=x%0A',{}],[a.redirectTo+'?access_token=x',{}],[a.redirectTo+'?code=x&state=y',{}]])assert.equal((await send(url,opts)).status,404);
  const r=await send(a.redirectTo+'?code=fixture-code');assert.equal(r.status,200);assert.equal(r.headers['cache-control'],'no-store');assert.equal(r.headers['referrer-policy'],'no-referrer');assert.ok(!r.body.includes('fixture-code'));assert.deepEqual(await a.result,{phase:'code',code:'fixture-code'});await assert.rejects(send(a.redirectTo+'?code=replay'));
 }finally{a.cancel();}
});
test('parallel attempts isolated; cancellation, provider denial and deadline terminate listeners',async()=>{
 const a=await createDesktopOAuthCallback({timeoutMs:10000}),b=await createDesktopOAuthCallback({timeoutMs:10000});
 try{assert.notEqual(a.redirectTo,b.redirectTo);const x=new URL(a.redirectTo),y=new URL(b.redirectTo);assert.equal((await send(y.origin+x.pathname+'?code=wrong')).status,404);a.cancel();assert.deepEqual(await a.result,{phase:'cancelled'});const r=await send(b.redirectTo+'?error=access_denied&error_description=private');assert.equal(r.status,200);assert.ok(!r.body.includes('private'));assert.deepEqual(await b.result,{phase:'denied'});}finally{a.cancel();b.cancel();}
 const c=await createDesktopOAuthCallback({timeoutMs:100});assert.deepEqual(await c.result,{phase:'expired'});await assert.rejects(send(c.redirectTo+'?code=late'));
 const ac=new AbortController(),d=await createDesktopOAuthCallback({signal:ac.signal,timeoutMs:10000});ac.abort();assert.deepEqual(await d.result,{phase:'cancelled'});
});
test('only exact issuer/provider/redirect S256 and explicit SDK flow ID may reach system-browser adapter',async()=>{
 const a=await createDesktopOAuthCallback({timeoutMs:10000});
 try{const make=(p='google',extra={})=>{const u=new URL('https://dojiwnpjggufhpimpzmz.supabase.co/auth/v1/authorize');u.search=new URLSearchParams({provider:p,redirect_to:a.redirectTo,code_challenge:'a'.repeat(43),code_challenge_method:'s256',skip_http_redirect:'true',...extra});return {data:{provider:p,url:u.href,flowId:'a'.repeat(32)},error:null};};
 for(const p of ['google','discord']){const v=validateDesktopOAuthStart(make(p),p,a.redirectTo);assert.equal(v.flowId,'a'.repeat(32));const u=new URL(v.url);assert.equal(u.searchParams.size,4);assert.equal(u.searchParams.has('skip_http_redirect'),false);assert.equal(u.searchParams.get('redirect_to'),a.redirectTo);}
 for(const r of [make('google',{skip_http_redirect:'false'}),{data:{...make().data,url:make().data.url.replace('&skip_http_redirect=true','')}},{data:{...make().data,url:make().data.url+'&skip_http_redirect=true'}},make('github'),make('google',{code_challenge_method:'plain'}),make('google',{redirect_to:'https://other.invalid'}),make('google',{scope:'extra'}),{data:{...make().data,flowId:null}},{data:{...make().data,url:make().data.url+'&provider=google'}},{data:{...make().data,url:make().data.url.replace('supabase.co','invalid.test')}}])assert.throws(()=>validateDesktopOAuthStart(r,'google',a.redirectTo));
 }finally{a.cancel();}
});

