import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createInspectionDatabase} from '../admin/inspectionDatabase.mjs';
import {planDiscordRoleReconciliation,recheckDiscordRolePlan,sameRoleTarget} from '../contracts/discordRoleReconciliation.mjs';
let db,admin,mod,candidate;
const c={guildId:'123456789012345670',moderatorRoleId:'123456789012345671',administratorRoleId:'123456789012345672'},unrelated='123456789012345673',h='a'.repeat(64);
const q=(sql,p=[])=>db.query(sql,p),one=async(sql,p=[])=>(await q(sql,p)).rows[0];
const read=a=>one('SELECT * FROM erafield_private.read_discord_role_target($1)',[a]);
const member=(t,roles=[],present=true)=>({guildId:c.guildId,subject:t.discord_subject,present,roleIds:roles});
before(async()=>{
 ({db}=await createInspectionDatabase());
 for(const name of ['Demo_Admin','Demo_Moderator','Demo_Staff_Candidate']){
  const a=(await one('SELECT account_id FROM erafield_private.accounts WHERE username=$1',[name])).account_id;
  if(name==='Demo_Admin')admin=a;else if(name==='Demo_Moderator')mod=a;else candidate=a;
 }
});
after(async()=>{if(db)await db.close();});
test('bounded linked-account sweep includes revoked candidate; canonical snapshot matches desired role',async()=>{
 const a=(await q('SELECT * FROM erafield_private.list_discord_role_targets(NULL,50)')).rows.map(x=>x.account_id);
 assert.equal(a.length,3);assert.ok(a.includes(candidate));assert.equal((await read(admin)).desired_role,'administrator');assert.equal((await read(mod)).desired_role,'moderator');assert.equal((await read(candidate)).desired_role,'none');
 const first=(await q('SELECT * FROM erafield_private.list_discord_role_targets(NULL,1)')).rows;
 const next=(await q('SELECT * FROM erafield_private.list_discord_role_targets($1,50)',[first[0].account_id])).rows;
 assert.deepEqual([...first,...next].map(x=>x.account_id),a);
 await assert.rejects(q('SELECT * FROM erafield_private.list_discord_role_targets(NULL,51)'),{code:'23514'});
 assert.equal(await read(randomUUID()),undefined);
});
test('managed roles only, remove incorrect role before adding; unrelated role untouched',async()=>{
 const t=await read(mod);let p=planDiscordRoleReconciliation(t,member(t,[unrelated,c.administratorRoleId]),c);
 assert.equal(p.operation.kind,'remove');assert.equal(p.operation.roleId,c.administratorRoleId);
 p=planDiscordRoleReconciliation(t,member(t,[unrelated]),c);assert.equal(p.operation.kind,'add');assert.equal(p.operation.roleId,c.moderatorRoleId);
 assert.deepEqual(planDiscordRoleReconciliation(t,member(t,[unrelated,c.moderatorRoleId]),c),{state:'converged',operation:null});
});
test('revoked player loses both managed roles, never promoted by Discord role possession',async()=>{
 const t=await read(candidate);assert.equal(t.desired_role,'none');
 const p=planDiscordRoleReconciliation(t,member(t,[unrelated,c.moderatorRoleId,c.administratorRoleId]),c);
 assert.equal(p.operation.kind,'remove');assert.equal(p.operation.roleId,c.administratorRoleId);
 assert.equal(planDiscordRoleReconciliation(t,member(t,[unrelated,c.moderatorRoleId]),c).operation.roleId,c.moderatorRoleId);
 assert.equal(planDiscordRoleReconciliation(t,member(t,[unrelated]),c).state,'converged');
});
test('provider membership absence is not an implicit re-link or role grant',async()=>{
 const t=await read(mod),r=await read(candidate);
 assert.deepEqual(planDiscordRoleReconciliation(t,member(t,[],false),c),{state:'membership-mismatch',operation:null});
 assert.deepEqual(planDiscordRoleReconciliation(r,member(r,[],false),c),{state:'converged',operation:null});
});
test('membership loss changes fence and invalidates stale promotion plan; old replay not effective',async()=>{
 const t=await read(mod);
 await q('SELECT erafield_private.record_staff_discord_observation($1,$2,$3,false,$4)',[mod,t.discord_subject,randomUUID(),h]);
 const fresh=await read(mod);assert.equal(fresh.desired_role,'none');assert.equal(sameRoleTarget(t,fresh),false);
 assert.deepEqual(recheckDiscordRolePlan(t,fresh,member(fresh),c),{state:'stale-target',operation:null});
 assert.equal(planDiscordRoleReconciliation(fresh,member(fresh,[c.moderatorRoleId]),c).operation.kind,'remove');
});
test('malformed targets, wrong guild/subject, duplicate roles and arbitrary role configuration rejected',async()=>{
 const t=await read(admin),m=member(t);
 for(const change of [{desired_role:'owner'},{governance_revision:'01'},{observation_sequence:'9223372036854775808'},{discord_subject:t.discord_subject+'\n'},{account_id:randomUUID()+'\n'},{extra:'secret'}])assert.throws(()=>planDiscordRoleReconciliation({...t,...change},m,c),/INVALID_ROLE_TARGET/);
 for(const change of [{guildId:unrelated},{subject:unrelated},{roleIds:[unrelated,unrelated]},{roleIds:[unrelated],present:false}])assert.throws(()=>planDiscordRoleReconciliation(t,{...m,...change},c),/INVALID_MEMBER_OBSERVATION/);
 assert.throws(()=>planDiscordRoleReconciliation(t,m,{...c,administratorRoleId:c.moderatorRoleId}),/INVALID_MANAGED_ROLE_CONFIG/);
});
test('role reconciliation reads not granted to client or service roles',async()=>{
 for(const r of ['anon','authenticated','service_role'])for(const f of ['read_discord_role_target(uuid)','list_discord_role_targets(uuid,integer)'])assert.equal((await one("SELECT has_function_privilege($1,$2,'EXECUTE') AS allowed",[r,'erafield_private.'+f])).allowed,false);
});
