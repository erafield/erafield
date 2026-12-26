import test from 'node:test';
import assert from 'node:assert/strict';
import {startAlphaOwnerLoopbackHost} from '../api/alphaOwnerLoopbackHost.mjs';

test('owner host refuses noncanonical, public, wildcard, implicit-port, and privileged addresses before binding',async()=>{
 for(const origin of ['http://127.0.0.1:4189','https://localhost:4189','https://0.0.0.0:4189',
  'https://[::1]:4189','https://127.1:4189','https://127.0.0.1','https://127.0.0.1:443',
  'https://127.0.0.1:80','https://127.0.0.1:0','https://127.0.0.1:65536','https://127.0.0.1:04189',
  'https://127.0.0.1:4189/','https://127.0.0.1:4189?q=1','https://127.0.0.1:4189\n','https://other.invalid:4189']){
  await assert.rejects(startAlphaOwnerLoopbackHost({origin,handle(){assert.fail('handler called');}}),/INVALID_ALPHA_OWNER_LOOPBACK_HOST/);
 }
});
test('owner host cannot accept external bind/proxy options, absent handler, or invalid TLS material',async()=>{
 for(const options of [undefined,null,[],{origin:'https://127.0.0.1:4189',host:'0.0.0.0',handle(){}},
  {origin:'https://127.0.0.1:4189',handle() {},tls:{key:'fixture',cert:'fixture'}},
  {origin:'https://127.0.0.1:4189',handle() {},tls:{key:'fixture',cert:'fixture',rejectUnauthorized:false}},
  {origin:'https://127.0.0.1:4189'}]){
  await assert.rejects(startAlphaOwnerLoopbackHost(options),/INVALID_ALPHA_OWNER_LOOPBACK_HOST/);
 }
});
