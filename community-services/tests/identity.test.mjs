import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeUsername, planUsernameChange, publicCreatorProfile, USERNAME_COOLDOWN_MS } from '../contracts/identity.mjs';
const a='10000000-0000-4000-8000-000000000001';
const now=1_800_000_000_000;
const current={username:'Example',usernameChangedAt:now-USERNAME_COOLDOWN_MS};
test('username normalization preserves display case and canonicalizes uniqueness',()=>{
  assert.deepEqual(normalizeUsername('Creator_01'),{display:'Creator_01',key:'creator_01'});
  assert.equal(normalizeUsername('CREATOR_01').key,normalizeUsername('creator_01').key);
});
test('provisional usernames reject whitespace, non-ASCII, controls and invalid lengths',()=>{
  for(const v of [null,12,'ab','a'.repeat(25),' user','user ','foo-bar','foo.bar','_foo','foo_','föö','foo\n','foo\u0000'])
    assert.throws(()=>normalizeUsername(v),{code:'INVALID_USERNAME'});
});
test('reserved identities rejected independent of case',()=>{
  for(const v of ['ADMIN','ErAfIeLd','Support','Moderator','official'])assert.throws(()=>normalizeUsername(v),{code:'RESERVED_USERNAME'});
});
test('username cooldown rejects one millisecond before 30 days',()=>{
  assert.throws(()=>planUsernameChange({...current,usernameChangedAt:now-USERNAME_COOLDOWN_MS+1},'Next',now),{code:'USERNAME_COOLDOWN'});
});
test('username change permitted at exact 30-day boundary',()=>{
  assert.deepEqual(planUsernameChange(current,'Next',now),{changed:true,username:'Next',usernameKey:'next',usernameChangedAt:now});
});
test('first change allowed where no prior rename, unchanged request does not consume cooldown',()=>{
  assert.equal(planUsernameChange({...current,usernameChangedAt:null},'Next',now).changed,true);
  assert.deepEqual(planUsernameChange({...current,usernameChangedAt:now},'Example',now),{changed:false,username:'Example',usernameKey:'example',usernameChangedAt:now});
});
test('case-only change uses same cooldown',()=>{
  assert.throws(()=>planUsernameChange({...current,usernameChangedAt:now},'EXAMPLE',now),{code:'USERNAME_COOLDOWN'});
  assert.equal(planUsernameChange(current,'EXAMPLE',now).usernameKey,'example');
});
test('malformed, future and noninteger timestamp rejected',()=>{
  for(const t of [undefined,NaN,-1,now+1,0.5,'1'])assert.throws(()=>planUsernameChange({...current,usernameChangedAt:t},'Next',now),{code:'INVALID_IDENTITY_STATE'});
  assert.throws(()=>planUsernameChange(current,'Next',NaN),{code:'INVALID_IDENTITY_STATE'});
});
test('public creator profile never leaks email, provider subject, role, sessions or security fields',()=>{
  const profile=publicCreatorProfile({accountId:a,username:'Example',email:'private@example.invalid',providerSubject:'private',role:'administrator',mfaSatisfied:true,sessions:['private'],secret:'private'});
  assert.deepEqual(profile,{accountId:a,username:'Example'});assert.ok(Object.isFrozen(profile));
  assert.throws(()=>publicCreatorProfile({accountId:'name',username:'Example'}),{code:'INVALID_IDENTITY_STATE'});
});
