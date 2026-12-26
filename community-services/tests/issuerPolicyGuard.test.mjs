import test from 'node:test';
import assert from 'node:assert/strict';
import {createIssuerPolicyGuard,matchesIssuerPolicy,validAuthProviders} from '../api/issuerPolicyGuard.mjs';
const settings=(external={})=>({external:{email:true,google:false,discord:false,anonymous_users:false,phone:false,github:false,...external},disable_signup:true,mailer_autoconfirm:false,phone_autoconfirm:false,saml_enabled:false,passkeys_enabled:false});
const key='sb_publishable_fixture',endpoint='https://dojiwnpjggufhpimpzmz.supabase.co/auth/v1/settings';
test('exact explicit enabled-provider set; no anonymous, phone, unsupported or malformed settings',()=>{
 for(const a of [['email'],['email','google'],['email','discord'],['email','google','discord']])assert.equal(validAuthProviders(a),true);
 for(const a of [[],['google'],['email','discord','google'],['email','email'],['email','github'],null])assert.equal(validAuthProviders(a),false);
 assert.equal(matchesIssuerPolicy(settings(),['email']),true);
 assert.equal(matchesIssuerPolicy(settings({google:true,discord:true}),['email','google','discord']),true);
 for(const s of [settings({google:true}),settings({github:true}),settings({new_provider:true}),settings({anonymous_users:true}),settings({phone:true}),settings({email:'true'}),{...settings(),external:{email:true}},...['mailer_autoconfirm','phone_autoconfirm','saml_enabled','passkeys_enabled'].map(k=>({...settings(),[k]:true})),{...settings(),disable_signup:null}])assert.equal(matchesIssuerPolicy(s,['email']),false);
});
test('exact GET, shared five-second observation, observed drift latched until restart',async()=>{
 let t=0,calls=0,s=settings();
 const g=createIssuerPolicyGuard({providers:['email'],publishableKey:key,clock:()=>t,fetchImpl:async r=>{calls++;assert.equal(r.url,endpoint);assert.equal(r.method,'GET');assert.equal(r.headers.get('apikey'),key);assert.equal(r.headers.has('authorization'),false);assert.equal(r.redirect,'error');assert.equal(r.credentials,'omit');assert.equal(r.cache,'no-store');return Response.json(s);}});
 await Promise.all([g.check(),g.check(),g.check()]);assert.equal(calls,1);t=4999;await g.check();assert.equal(calls,1);t=5000;s=settings({google:true});await assert.rejects(g.check(),/AUTH_ISSUER_POLICY_UNAVAILABLE/);s=settings();t=10000;await assert.rejects(g.check());assert.equal(calls,2);g.close();
});
test('no stale success on outage, redirects, ambiguous JSON or oversized response; transient recovery',async()=>{
 let t=0,calls=0,r=()=>Response.json(settings());const g=createIssuerPolicyGuard({providers:['email'],publishableKey:key,clock:()=>t,fetchImpl:async()=>{calls++;return r();}});
 await g.check();t=5000;
 for(const f of [()=>{throw Error('offline');},()=>new Response(null,{status:503}),()=>Response.redirect('https://other.invalid'),()=>new Response('{"external":{},"external":{}}',{headers:{'Content-Type':'application/json'}}),()=>new Response('x'.repeat(16385),{headers:{'Content-Type':'application/json'}})]){r=f;await assert.rejects(g.check(),/AUTH_ISSUER_POLICY_UNAVAILABLE/);}
 r=()=>Response.json(settings());await g.check();assert.equal(calls,7);g.close();await assert.rejects(g.check());
});
test('slow observation and backwards clock cannot extend lease',async()=>{
 let t=0;const g=createIssuerPolicyGuard({providers:['email'],publishableKey:key,clock:()=>t,fetchImpl:async()=>{t=5000;return Response.json(settings());}});
 await assert.rejects(g.check());t=0;await assert.rejects(g.check());g.close();
});

test('closed Google rollout refuses issuer signup opening while email-only controlled signup remains compatible',()=>{assert.equal(matchesIssuerPolicy({...settings({google:true}),disable_signup:false},['email','google']),false);assert.equal(matchesIssuerPolicy({...settings(),disable_signup:false},['email']),true);});

test('explicit Beta onboarding requires exact both-provider settings and open signup, never implicit open mode',()=>{const p=['email','google','discord'],s={...settings({google:true,discord:true}),disable_signup:false};assert.equal(matchesIssuerPolicy(s,p),false);assert.equal(matchesIssuerPolicy(s,p,true),true);assert.equal(matchesIssuerPolicy({...s,disable_signup:true},p,true),false);assert.equal(matchesIssuerPolicy({...s,external:{...s.external,discord:false}},p,true),false);assert.equal(matchesIssuerPolicy(s,['email','google'],true),false);assert.equal(matchesIssuerPolicy(s,{},true),false);});
