// Main-process-only loopback callback primitive. Never expose result or flow ID to renderer.
import http from 'node:http';
import {randomBytes} from 'node:crypto';
const issuer='https://dojiwnpjggufhpimpzmz.supabase.co';
const fail=()=>Error('OAUTH_CALLBACK_UNAVAILABLE');
const provider=v=>v==='google'||v==='discord';
const code=v=>typeof v==='string'&&v.length>=1&&v.length<=512&&!/[^A-Za-z0-9_-]/.test(v);
const flow=v=>typeof v==='string'&&v.length>=8&&v.length<=64&&!/[^A-Za-z0-9_-]/.test(v);
const callback=v=>{
 if(typeof v!=='string'||/[\x00-\x20\x7f]/.test(v))return false;
 const m=/^http:\/\/127\.0\.0\.1:([1-9][0-9]{0,4})\/erafield\/oauth\/([A-Za-z0-9_-]{32})$/.exec(v);
 return !!m&&Number(m[1])<=65535;
};
export function validateDesktopOAuthStart(result,selected,redirectTo){
 if(!provider(selected)||!callback(redirectTo)||result?.error||result?.data?.provider!==selected||!flow(result.data.flowId)||typeof result.data.url!=='string'||result.data.url.length>4096||/[\x00-\x20\x7f]/.test(result.data.url))throw fail();
 const u=new URL(result.data.url),p=u.searchParams;
 if(u.origin!==issuer||u.pathname!=='/auth/v1/authorize'||u.username||u.password||u.hash||
 [...p.keys()].length!==5||!['provider','redirect_to','code_challenge','code_challenge_method','skip_http_redirect'].every(k=>p.getAll(k).length===1)||p.get('skip_http_redirect')!=='true'||
 p.get('provider')!==selected||p.get('redirect_to')!==redirectTo||p.get('code_challenge_method')!=='s256'||(p.get('code_challenge')??'').length!==43||/[^A-Za-z0-9_-]/.test(p.get('code_challenge')??''))throw fail();
 // SDK skipBrowserRedirect suppresses ambient navigation and adds this flag.
 // The explicitly opened system browser must receive the redirecting endpoint.
 p.delete('skip_http_redirect');
 return Object.freeze({url:u.href,flowId:result.data.flowId});
}
const phase=p=>Object.freeze({phase:p});
function parseTarget(target,path){
 if(typeof target!=='string'||target.length>2048||!target.startsWith(path+'?')||target.includes('#')||/[\\\x00-\x20\x7f]/.test(target))return null;
 const p=new URLSearchParams(target.slice(path.length+1)),keys=[...p.keys()];
 if(keys.length===1&&keys[0]==='code'&&code(p.get('code')))return Object.freeze({phase:'code',code:p.get('code')});
 if(keys.length>=1&&keys.length<=3&&new Set(keys).size===keys.length&&keys.includes('error')&&keys.every(k=>['error','error_code','error_description'].includes(k))&&p.get('error'))return phase('denied');
 return null;
}
export async function createDesktopOAuthCallback({signal,timeoutMs=300000}={}){
 if(signal!==undefined&&!(signal instanceof AbortSignal)||signal?.aborted||!Number.isSafeInteger(timeoutMs)||timeoutMs<100||timeoutMs>300000)throw fail();
 const path='/erafield/oauth/'+randomBytes(24).toString('base64url'),sockets=new Set();
 let done=false,port,timer,settle;
 const result=new Promise(resolve=>{settle=resolve;});
 const server=http.createServer({maxHeaderSize:8192,requestTimeout:5000,headersTimeout:4000,keepAliveTimeout:1000});
 server.maxConnections=16;
 const headers={'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",'X-Content-Type-Options':'nosniff','Connection':'close'};
 const text='<!doctype html><meta charset="utf-8"><title>erafield</title><p>Return to erafield to finish signing in. You may close this tab.</p>';
 function finish(v,keep=null){
  if(done)return;done=true;clearTimeout(timer);signal?.removeEventListener('abort',cancel);
  server.close(()=>{});for(const socket of sockets)if(socket!==keep)socket.destroy();settle(v);
 }
 function cancel(){finish(phase('cancelled'));}
 server.on('connection',socket=>{sockets.add(socket);socket.setTimeout(5000,()=>socket.destroy());socket.once('close',()=>sockets.delete(socket));if(done)socket.destroy();});
 server.on('clientError',(_e,socket)=>socket.destroy());
 server.on('request',(req,res)=>{
  const bad=()=>{res.writeHead(404,headers);res.end('Not found');};
  if(done||req.method!=='GET'||req.socket.remoteAddress!=='127.0.0.1'||req.headersDistinct.host?.length!==1||req.headers.host!=='127.0.0.1:'+port||
  req.headers['transfer-encoding']!==undefined||req.headers['content-length']!==undefined&&req.headers['content-length']!=='0'||req.headers.authorization!==undefined||
  Object.keys(req.headers).some(k=>k==='forwarded'||k.startsWith('x-forwarded-')))return bad();
  const v=parseTarget(req.url,path);if(!v)return bad();
  res.writeHead(200,headers);res.end(text);finish(v,req.socket);
 });
 await new Promise((resolve,reject)=>{
  const onError=()=>{server.removeListener('listening',onListen);reject(fail());};
  const onListen=()=>{server.removeListener('error',onError);resolve();};
  server.once('error',onError);server.once('listening',onListen);server.listen({host:'127.0.0.1',port:0,exclusive:true});
 });
 server.on('error',()=>finish(phase('unavailable')));
 port=server.address().port;
 if(signal?.aborted){cancel();throw fail();}
 signal?.addEventListener('abort',cancel,{once:true});timer=setTimeout(()=>finish(phase('expired')),timeoutMs);
 return Object.freeze({redirectTo:'http://127.0.0.1:'+port+path,result,cancel});
}

