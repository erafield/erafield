import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {randomUUID as uuid} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';
import {predecessor,issuer} from './fixtures/communityManagedPredecessor.mjs';
import {communityMigration} from '../deploy/prepareCommunityAdministration.mjs';
import {actionInput,actionProjection} from '../api/workshopLifecycleContract.mjs';

const read=name=>readFile(new URL('../database/access/'+name+'.sql',import.meta.url),'utf8');

test('existing and newly appointed staff see a setup hint only without a verified factor, never a privilege',async t=>{
 const db=new PGlite();
 t.after(()=>db.close());
 const subject=uuid(),session=uuid(),factor=uuid();
 const {actor}=await predecessor(db,subject,session,factor);
 const one=async(s,args=[])=>Object.values((await db.query(s,args)).rows[0])[0];
 const asAuth=async sql=>{
  await db.exec('SET SESSION AUTHORIZATION qa_bootstrap;');
  try{await db.exec(sql);}finally{await db.exec('SET SESSION AUTHORIZATION postgres;');}
 };
 const asAal1=()=>asAuth("DELETE FROM auth.mfa_amr_claims WHERE authentication_method='mfa/totp'; UPDATE auth.sessions SET aal='aal1',factor_id=NULL; UPDATE auth.mfa_factors SET status='unverified';");
 const assign=async role=>{
  await db.exec('SET ROLE erafield_migration_owner;');
  try{await db.query('UPDATE erafield_private.accounts SET role=$1 WHERE account_id=$2',[role,actor]);}
  finally{await db.exec('RESET ROLE;');}
 };
 const revision=()=>one('SELECT governance_revision::text FROM erafield_private.accounts WHERE account_id=$1',[actor]);
 await db.exec(await communityMigration());
 for(const name of ['community_badge_catalog','community_editorial','community_editorial_admin'])await db.exec(await read(name));
 const setup=await read('community_staff_setup');
 await assert.rejects(db.exec(setup),/prerequisites/);
 await db.exec('ROLLBACK;');
 await db.exec(await read('community_directory'));
 await db.exec(setup);
 await assert.rejects(db.exec(setup),/prerequisites/);
 await db.exec('ROLLBACK;');
 const ask={operation:'self',staffSetup:true};
 async function invoke(payload=ask,aal2=false,rev=null){
  const revisionValue=rev??await revision();
  await db.exec('BEGIN; SET LOCAL SESSION AUTHORIZATION erafield_community_login;');
  try{
   const result=await one('SELECT erafield_community_bridge.perform_action($1,$2,$3,$4,$5,$6,$7,$8)',
    [issuer,subject,session,actor,revisionValue,aal2,Math.floor(Date.now()/1000)+180,payload]);
   return actionProjection(result,actionInput({operation:'community',payload}));
  }finally{await db.exec('ROLLBACK;');}
 }
 // Installed staff with working MFA never see the enrolment prompt.
 const paired=await invoke(ask,true);
 assert.equal(paired.role,'moderator');
 assert.equal(paired.staffSetup,false);
 await asAal1();
 // A moderator who predates the update, with a remembered session.
 const mod=await invoke();
 assert.equal(mod.role,null);
 assert.equal(mod.staffSetup,true);
 const old=await invoke({operation:'self'});
 assert.deepEqual(mod,{...old,staffSetup:true});
 await assert.rejects(invoke({operation:'queue'}),/COMMUNITY_FORBIDDEN/);
 await assert.rejects(invoke({operation:'directory',query:'',after:null}),/COMMUNITY_FORBIDDEN/);
 // An unassured session with a verified factor is denied at identity binding.
 await asAuth("UPDATE auth.mfa_factors SET status='verified';");
 await assert.rejects(invoke(),/SESSION_INVALID/);
 await asAal1();
 await assign('player');
 const oldRev=await revision();
 assert.equal((await invoke()).staffSetup,false);
 await assign('moderator');
 assert.equal((await invoke()).staffSetup,true);
 await assign('player');
 assert.equal((await invoke()).staffSetup,false);
 await assign('administrator');
 await assert.rejects(invoke(ask,false,oldRev),/SESSION_INVALID/);
 const admin=await invoke();
 assert.equal(admin.staffSetup,true);
 assert.equal(admin.role,null);
 await assert.rejects(invoke(ask,true),/SESSION_INVALID/);
});
