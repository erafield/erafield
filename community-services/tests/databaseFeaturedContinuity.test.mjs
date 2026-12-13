import test from 'node:test';
import assert from 'node:assert/strict';
import {PGlite} from '@electric-sql/pglite';
import {readFile,readdir} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
test('migration 010 preserves Featured placement through finalized update, not pending or unlisted version',async()=>{
 const db=new PGlite(),dir=new URL('../database/',import.meta.url),h='a'.repeat(64);
 const one=async(s,p=[])=>(await db.query(s,p)).rows[0];
 try{
 await db.exec('CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS;');
 for(const n of (await readdir(dir)).filter(n=>/^\d{3}_.*\.sql$/.test(n)).sort())await db.exec(await readFile(new URL(n,dir),'utf8'));
 const a=(await one("INSERT INTO erafield_private.accounts(username) VALUES('Continuity_Creator') RETURNING account_id")).account_id;
 const m=(await one("INSERT INTO erafield_private.accounts(username) VALUES('Continuity_Staff') RETURNING account_id")).account_id;
 await db.query("UPDATE erafield_private.accounts SET role='moderator' WHERE account_id=$1",[m]);
 await db.query('SELECT erafield_private.record_staff_discord_observation($1,$2,$3,true,$4)',[m,'400000000000000001',randomUUID(),h]);
 const s=(await one('INSERT INTO erafield_private.scenarios(owner_id) VALUES($1) RETURNING scenario_id',[a])).scenario_id;
 const stage=async n=>(await one("INSERT INTO erafield_private.scenario_versions(scenario_id,ordinal,title,package_sha256,package_bytes) VALUES($1,$2,'Fixture',$3,1000) RETURNING version_id",[s,n,h])).version_id;
 const publish=async(v,base)=>{const r=(await one('SELECT erafield_private.reserve_publication($1,$2,$3,$4,$5) AS id',[a,randomUUID(),s,v,base])).id;await db.query('INSERT INTO erafield_private.scenario_admissions(scenario_id,version_id,validation_receipt_sha256,policy_receipt_sha256,storage_receipt_sha256) VALUES($1,$2,$3,$3,$3)',[s,v,h]);await db.query('SELECT erafield_private.finalize_publication($1,$2)',[a,r]);};
 const v=await stage(1);await publish(v,null);
 const f=(await one("SELECT erafield_private.schedule_featured($1,$2,$3,$4,1,clock_timestamp()-interval '1 minute',clock_timestamp()+interval '1 day','Fixture review') AS id",[m,randomUUID(),s,v])).id;
 const next=await stage(2);assert.equal((await one('SELECT version_id FROM erafield_private.list_workshop_featured()')).version_id,v);
 await publish(next,v);assert.equal((await one('SELECT version_id FROM erafield_private.list_workshop_featured()')).version_id,next);
 assert.equal((await one('SELECT version_id FROM erafield_private.featured_assignments WHERE assignment_id=$1',[f])).version_id,v);
 for(const role of ['anon','authenticated','service_role'])assert.equal((await one("SELECT has_table_privilege($1,'erafield_private.workshop_featured','SELECT') AS allowed",[role])).allowed,false);
 await db.query("UPDATE erafield_private.scenarios SET visibility='unlisted' WHERE scenario_id=$1",[s]);assert.equal(await one('SELECT * FROM erafield_private.list_workshop_featured()'),undefined);
 }finally{await db.close();}
});
