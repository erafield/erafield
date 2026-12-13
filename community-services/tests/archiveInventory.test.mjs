import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectArchiveInventory as inspect, inspectDecodedEntry, PROTOTYPE_LIMITS as L } from '../validation/archiveInventory.mjs';
const file = (name, decodedBytes = 10, compressedBytes = 5) => ({name, kind:'file', decodedBytes, compressedBytes});
const dir = name => ({name, kind:'directory', decodedBytes:0, compressedBytes:0});
const base = () => [file('scenario.json'), file('LICENSE.txt')];
const reject = (entry, code) => assert.throws(() => inspect([...base(), entry]), {code});

test('native inventory shape including explicit asset directory', () => {
  const r = inspect([...base(), dir('assets/'), file('assets/regions.geojson'), file('cover.png')]);
  assert.equal(r.entries.length, 4);
  assert.equal(r.declaredDecodedBytes, 40);
  assert.equal(r.compressedBytes, 20);
  assert.ok(Object.isFrozen(r.entries));
});
test('explicit directory after implicit parent is allowed once', () => {
  assert.equal(inspect([...base(), file('assets/regions.geojson'), dir('assets/')]).entries.length, 3);
});
test('missing or empty mandatory entry rejected', () => {
  for (const entries of [[file('scenario.json')], [file('LICENSE.txt')], [file('scenario.json',0,0),file('LICENSE.txt')], [file('Scenario.json'),file('LICENSE.txt')]]) {
    assert.throws(() => inspect(entries), {code:'MISSING_REQUIRED_ENTRY'});
  }
});
test('duplicate root or nested file rejected', () => {
  reject(file('scenario.json'), 'DUPLICATE_ENTRY');
  assert.throws(() => inspect([...base(),file('assets/a'),file('assets/a')]), {code:'DUPLICATE_ENTRY'});
});
test('case-insensitive collision including implicit parents rejected', () => {
  reject(file('SCENARIO.JSON'), 'PATH_COLLISION');
  assert.throws(() => inspect([...base(),file('Assets/a'),file('assets/b')]), {code:'PATH_COLLISION'});
});
test('duplicate directory rejected', () => {
  assert.throws(() => inspect([...base(),dir('assets/'),dir('assets/')]), {code:'DUPLICATE_ENTRY'});
});
test('file/directory collisions rejected in either order', () => {
  for (const entries of [[file('assets'),file('assets/a')],[file('assets/a'),file('assets')]]) {
    assert.throws(() => inspect([...base(),...entries]), {code:'PATH_COLLISION'});
  }
});
test('unsafe portable path forms rejected without normalization', () => {
  for (const name of ['../a','assets/../a','/a','C:/a','assets\\a','assets//a','assets/./a','a.','a ','NUL.txt','assets/COM1','a\u0000b','assets/%2e%2e/a','a:stream','é','a'.repeat(241),'assets/']) {
    reject(file(name), 'INVALID_PATH');
  }
});
test('unsupported kinds rejected', () => {
  for (const kind of ['symlink','device','unknown',undefined]) reject({...file('a'),kind},'UNSUPPORTED_ENTRY');
});
test('directory payload or malformed name rejected', () => {
  reject({...dir('assets/'),decodedBytes:1},'INVALID_DIRECTORY');
  reject(dir('assets'), 'INVALID_PATH');
});
test('invalid sizes and impossible positive decoded size rejected', () => {
  for (const n of [-1,1.5,NaN,Infinity,'10',Number.MAX_SAFE_INTEGER+1]) reject(file('a',n,5),'INVALID_ENTRY_SIZE');
  reject(file('a',1,0),'INVALID_ENTRY_SIZE');
  reject(file('a',1,-1),'INVALID_ENTRY_SIZE');
});
test('entry count bound rejected before processing', () => {
  assert.throws(() => inspect(Array.from({length:L.maxEntries+1},(_,i)=>file('f'+i))),{code:'ENTRY_COUNT_LIMIT'});
});
test('per-entry and total decoded limits enforced', () => {
  reject(file('a',L.maxEntryBytes+1,1),'ENTRY_SIZE_LIMIT');
  assert.throws(() => inspect([...base(),file('a',100_000_000,1),file('b',100_000_000,1),file('c',50_000_000,1)]),{code:'DECODED_SIZE_LIMIT'});
});
test('total declared compressed payload bound enforced', () => {
  reject(file('a',100,50_000_000),'COMPRESSED_SIZE_LIMIT');
});
test('accept exact total decoded boundary', () => {
  const r = inspect([...base(),file('a',100_000_000,1),file('b',100_000_000,1),file('c',49_999_980,1)]);
  assert.equal(r.declaredDecodedBytes,L.maxDecodedBytes);
});
test('actual decoded stream matches declaration', async () => {
  assert.equal(await inspectDecodedEntry([Buffer.from('ab'),Buffer.from('c')],3),3);
  assert.equal(await inspectDecodedEntry([],0),0);
});
test('actual decoder overrun and underrun rejected', async () => {
  await assert.rejects(inspectDecodedEntry([Buffer.alloc(4)],3),{code:'DECODED_SIZE_MISMATCH'});
  await assert.rejects(inspectDecodedEntry([Buffer.alloc(2)],3),{code:'DECODED_SIZE_MISMATCH'});
});
test('actual decoded stream rejects invalid input and closes iterator on overrun', async () => {
  await assert.rejects(inspectDecodedEntry(['a'],1),{code:'INVALID_CHUNK'});
  await assert.rejects(inspectDecodedEntry([],L.maxEntryBytes+1),{code:'INVALID_ENTRY_SIZE'});
  let closed = false;
  async function* source(){ try { yield Buffer.alloc(3); yield Buffer.alloc(1); } finally { closed=true; } }
  await assert.rejects(inspectDecodedEntry(source(),2),{code:'DECODED_SIZE_MISMATCH'});
  assert.equal(closed,true);
});
