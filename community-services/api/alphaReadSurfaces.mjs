// Server-only closed-alpha read surfaces. Never use administrator credentials.
// Roles and membership are verified inside the same read-only transaction
// before any repository SQL. No listener, login creation or secrets here.
import {createPostgresPoolAdapter} from './postgresPoolAdapter.mjs';
import {createPostgresPublicCatalogueReadRepository} from './postgresPublicCatalogueReadRepository.mjs';
import {createCommunityReadService} from './communityReadService.mjs';
import {createPostgresSupabaseBindingReader} from './postgresSupabaseBindingReader.mjs';
import {createSupabaseSessionAuthority} from './supabaseSessionAuthority.mjs';
const issuer='https://dojiwnpjggufhpimpzmz.supabase.co/auth/v1';
const roles=Object.freeze({
 catalogue:Object.freeze({login:'erafield_catalogue_login',group:'erafield_catalogue_reader',catalogue:true}),
 session:Object.freeze({login:'erafield_session_login',group:'erafield_session_reader',catalogue:false})
});
// Role membership, actual current and login identity, and effective erafield
// privileges must match; never assume NOINHERIT prevents explicit inheritance.
const guard=String.raw`
WITH r AS (SELECT * FROM pg_catalog.pg_roles WHERE rolname=current_user),
g AS (SELECT * FROM pg_catalog.pg_roles WHERE rolname=$2),
n AS (SELECT 'erafield_private'::regnamespace AS p,'erafield_session_bridge'::regnamespace AS b)
SELECT coalesce((
 SELECT session_user::text=$1 AND current_user::text=$1
 AND current_database()='postgres' AND current_setting('transaction_read_only')='on'
 AND current_setting('transaction_isolation')='read committed'
 AND r.rolcanlogin AND r.rolconnlimit=2 AND NOT
 (r.rolsuper OR r.rolcreatedb OR r.rolcreaterole OR r.rolinherit OR r.rolreplication OR r.rolbypassrls)
 AND NOT (g.rolcanlogin OR g.rolsuper OR g.rolcreatedb OR g.rolcreaterole OR g.rolinherit OR g.rolreplication OR g.rolbypassrls)
 AND (SELECT count(*) FROM pg_catalog.pg_auth_members WHERE member=r.oid)=1
 AND NOT EXISTS(SELECT 1 FROM pg_catalog.pg_auth_members WHERE member=g.oid)
 AND EXISTS(SELECT 1 FROM pg_catalog.pg_auth_members WHERE member=r.oid AND roleid=g.oid AND inherit_option AND NOT set_option AND NOT admin_option)
 AND pg_has_role(r.oid,g.oid,'USAGE') AND NOT pg_has_role(r.oid,g.oid,'SET')
 AND has_schema_privilege(r.oid,n.p,'USAGE')=$3::boolean
 AND has_schema_privilege(r.oid,n.b,'USAGE')= (NOT $3::boolean)
 AND NOT has_schema_privilege(r.oid,n.p,'CREATE')
 AND NOT has_schema_privilege(r.oid,n.b,'CREATE')
 AND NOT has_schema_privilege(r.oid,'auth','USAGE,CREATE')
 AND NOT has_schema_privilege(r.oid,'public','CREATE')
 AND NOT has_database_privilege(r.oid,current_database(),'CREATE')
 AND NOT EXISTS(SELECT 1 FROM pg_catalog.pg_class c WHERE c.relnamespace IN(n.p,n.b) AND CASE WHEN c.relkind IN('r','v','m','p','f') THEN
    (has_table_privilege(r.oid,c.oid,'SELECT') IS DISTINCT FROM
      ($3::boolean AND c.relnamespace=n.p AND c.relkind='v' AND c.relname IN ('flag_catalogue','workshop_distributable_catalogue','workshop_distributable_featured')))
    OR ((NOT ($3::boolean AND c.relnamespace=n.p AND c.relkind='v' AND c.relname IN ('flag_catalogue','workshop_distributable_catalogue','workshop_distributable_featured'))) AND has_any_column_privilege(r.oid,c.oid,'SELECT'))
    OR has_table_privilege(r.oid,c.oid,'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN')
    OR has_any_column_privilege(r.oid,c.oid,'INSERT,UPDATE,REFERENCES')
   WHEN c.relkind='S' THEN has_sequence_privilege(r.oid,c.oid,'USAGE,SELECT,UPDATE')
   ELSE false END)
 AND (SELECT count(*) FROM pg_catalog.pg_class c WHERE c.relnamespace=n.p AND c.relkind='v' AND has_table_privilege(r.oid,c.oid,'SELECT'))=CASE WHEN $3::boolean THEN 3 ELSE 0 END
 AND (SELECT count(*) FROM pg_catalog.pg_proc p WHERE p.pronamespace IN(n.p,n.b) AND has_function_privilege(r.oid,p.oid,'EXECUTE'))=CASE WHEN $3::boolean THEN 2 ELSE 1 END
 AND NOT EXISTS(SELECT 1 FROM pg_catalog.pg_proc p WHERE p.pronamespace IN(n.p,n.b) AND has_function_privilege(r.oid,p.oid,'EXECUTE')
    AND NOT (CASE WHEN $3::boolean THEN p.pronamespace=n.p AND (
     (p.proname='search_distributable_workshop' AND pg_catalog.oidvectortypes(p.proargtypes)='text, text, text, text, integer') OR
     (p.proname='search_flags' AND pg_catalog.oidvectortypes(p.proargtypes)='text, uuid, text, integer'))
    ELSE p.pronamespace=n.b AND p.proname='read_current_binding' AND pg_catalog.oidvectortypes(p.proargtypes)='text, uuid, uuid' END))
 FROM r CROSS JOIN g CROSS JOIN n
),false) AS ok
`;
function guardedReader(pool,role){
 const db=createPostgresPoolAdapter(pool);
 return Object.freeze({query(sql,args=[]){
  return db.transaction(async tx=>{
   await tx.query('SET TRANSACTION READ ONLY');
   await tx.query("SET LOCAL search_path = pg_catalog, pg_temp");
   const check=await tx.query(guard,[role.login,role.group,role.catalogue]);
   if(check.rows.length!==1||check.rows[0]?.ok!==true)throw Error('UNSAFE_RUNTIME_DATABASE_ROLE');
   return tx.query(sql,args);
  });
 }});
}
export function createAlphaReadSurfaces({cataloguePool,sessionPool,auth,allowedSubjects,admission="closed",clock,ordinaryWorkshop=false}={}){
 if(!cataloguePool||!sessionPool||cataloguePool===sessionPool)throw Error('SEPARATE_READ_POOLS_REQUIRED');
 const catalogue=guardedReader(cataloguePool,roles.catalogue);
 const session=guardedReader(sessionPool,roles.session);
 return Object.freeze({
  ...(admission==="public-verified"?{probe:async()=>{await catalogue.query("SELECT 1");await session.query("SELECT 1");return true;}}:{}),
  readService:createCommunityReadService(createPostgresPublicCatalogueReadRepository(catalogue,{ordinaryWorkshop})),
  sessionAuthority:createSupabaseSessionAuthority({auth,issuer,allowedSubjects,admission,clock,readCurrentBinding:createPostgresSupabaseBindingReader(session)})
 });
}
