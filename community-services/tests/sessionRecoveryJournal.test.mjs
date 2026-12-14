import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,readdir,readFile,writeFile,link,rename,mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {createSessionRecoveryJournal,isSessionRecoveryJournal} from '../client/sessionRecoveryJournal.mjs';
const id=randomUUID,command=()=>({operation:'revokeSession',requestId:id(),targetSessionId:id()});
const event=(a,c,outcome='application_revoked')=>({schemaVersion:1,accountId:a,operation:'attempt',requestId:c.requestId,outcome,...(outcome==='application_revoked'?{action:c.operation,targetSessionId:c.targetSessionId??null,cutoffEpoch:123}: {})});
async function fixture(t,opts={}){
 const root=await mkdtemp(path.join(tmpdir(),'erafield-session-recovery-qa-'));let j=await createSessionRecoveryJournal({root,...opts});
 t.after(async()=>{await j?.close().catch(()=>{});await rm(root,{recursive:true,force:true});});
 return {root,get j(){return j;},async reopen(){await j.close();j=await createSessionRecoveryJournal({root,...opts});return j;}};
}
test('real private journal survives process reopen, isolates account intent and persists only exact terminal result',async t=>{
 const f=await fixture(t),a=id(),b=id(),c=command();
 assert.equal(isSessionRecoveryJournal(f.j),true);assert.equal(isSessionRecoveryJournal({...f.j}),false);
 await f.j.begin(a,c);assert.deepEqual(await f.j.pending(a),c);assert.equal(await f.j.pending(b),null);
 await assert.rejects(f.j.begin(a,command()));await assert.rejects(f.j.begin(a,c));
 await f.reopen();assert.deepEqual(await f.j.pending(a),c);
 await assert.rejects(f.j.complete(b,c.requestId,event(a,c)));
 await assert.rejects(f.j.complete(a,c.requestId,event(a,c,'not_recorded')));
 await assert.rejects(f.j.complete(a,c.requestId,{...event(a,c),targetSessionId:id()}));
 await assert.rejects(f.j.complete(a,c.requestId,{...event(a,c),refreshToken:'fixture'}));
 const e=event(a,c);assert.deepEqual(await f.j.complete(a,c.requestId,e),e);
 assert.deepEqual(await f.j.complete(a,c.requestId,e),e);
 await assert.rejects(f.j.complete(a,c.requestId,event(a,c,'abandoned')));
 await f.reopen();assert.equal(await f.j.pending(a),null);assert.equal(f.j.stats().intents,1);assert.equal(f.j.stats().pending,0);
 const d={operation:'revokeOthers',requestId:id()};await f.j.begin(a,d);assert.deepEqual(await f.j.complete(a,d.requestId,event(a,d,'abandoned')),event(a,d,'abandoned'));
 await f.reopen();assert.equal(await f.j.pending(a),null);
 for(const name of await readdir(f.root)){const text=await readFile(path.join(f.root,name),'utf8');assert.ok(!text.includes('refreshToken')&&!text.includes('accessToken')&&!text.includes('password'));}
});
test('journal capacity and in-process root exclusion are bounded; exact terminal replay remains possible',async t=>{
 const f=await fixture(t,{maxIntents:1}),a=id(),c=command();
 await f.j.begin(a,c);await assert.rejects(createSessionRecoveryJournal({root:f.root}));
 await assert.rejects(f.j.begin(id(),command()));const r=event(a,c,'abandoned');await f.j.complete(a,c.requestId,r);
 assert.deepEqual(await f.j.complete(a,c.requestId,r),r);await assert.rejects(f.j.begin(a,command()));await f.reopen();assert.equal(f.j.stats().intents,1);
});
test('tampered intent or terminal, staging residue and hardlinks fail closed; no automatic deletion',async t=>{
 const f=await fixture(t),a=id(),c=command(),k=a+'.'+c.requestId,file=path.join(f.root,k+'.intent');
 await f.j.begin(a,c);const original=await readFile(file);await writeFile(file,JSON.stringify({schema:'erafield-session-recovery-intent/1',accountId:a,command:{...c,targetSessionId:id()}}));
 await assert.rejects(f.j.pending(a));await writeFile(file,original);
 await f.j.complete(a,c.requestId,event(a,c));await f.j.close();
 const terminal=path.join(f.root,k+'.terminal'),tb=await readFile(terminal);await writeFile(terminal,JSON.stringify({...JSON.parse(tb),intentSha256:'0'.repeat(64)}));
 await assert.rejects(createSessionRecoveryJournal({root:f.root}));await writeFile(terminal,tb);
 const stage=path.join(f.root,'.stage-interrupted');await writeFile(stage,'fixture');await assert.rejects(createSessionRecoveryJournal({root:f.root}));assert.equal(await readFile(stage,'utf8'),'fixture');await rm(stage);
 const alias=f.root+'-alias';t.after(()=>rm(alias,{force:true}));await link(file,alias);await assert.rejects(createSessionRecoveryJournal({root:f.root}));await rm(alias);
 const j=await createSessionRecoveryJournal({root:f.root});try{assert.equal(await j.pending(a),null);}finally{await j.close();}
});
test('replacement of journal root stops operations',async t=>{
 const f=await fixture(t),a=id(),c=command(),moved=f.root+'-old';t.after(()=>rm(moved,{recursive:true,force:true}));
 await rename(f.root,moved);await mkdir(f.root,{mode:0o700});await assert.rejects(f.j.begin(a,c));assert.deepEqual(await readdir(f.root),[]);
});
