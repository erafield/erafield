// Trusted server-side SQL adapter. Future runtime login only; never admin.
import {createPostgresPoolAdapter} from './postgresPoolAdapter.mjs';
import {workshopReadColumns,normalizeWorkshopReadRow} from './postgresCommunityReadRepository.mjs';
import {projectCommunityReadRows} from './communityReadService.mjs';
import {reportData} from './authenticatedCommunityService.mjs';
const role='erafield_social_login',group='erafield_social_writer';
const guard=String.raw`
WITH r AS (SELECT * FROM pg_catalog.pg_roles WHERE rolname=current_user),
g AS (SELECT * FROM pg_catalog.pg_roles WHERE rolname=$2),
n AS (SELECT 'erafield_social_bridge'::regnamespace AS w,'erafield_private'::regnamespace AS p,'erafield_session_bridge'::regnamespace AS b,'auth'::regnamespace AS a)
SELECT coalesce((
 SELECT session_user::text=$1 AND current_user::text=$1
 AND current_database()='postgres' AND current_setting('transaction_read_only')='off'
 AND current_setting('transaction_isolation')='read committed'
 AND r.rolcanlogin AND r.rolconnlimit=2 AND NOT(r.rolsuper OR r.rolcreatedb OR r.rolcreaterole OR r.rolinherit OR r.rolreplication OR r.rolbypassrls)
 AND NOT(g.rolcanlogin OR g.rolsuper OR g.rolcreatedb OR g.rolcreaterole OR g.rolinherit OR g.rolreplication OR g.rolbypassrls)
 AND (SELECT count(*) FROM pg_catalog.pg_auth_members WHERE member=r.oid)=1
 AND NOT EXISTS(SELECT 1 FROM pg_catalog.pg_auth_members WHERE member=g.oid)
 AND EXISTS(SELECT 1 FROM pg_catalog.pg_auth_members WHERE member=r.oid AND roleid=g.oid AND inherit_option AND NOT set_option AND NOT admin_option)
 AND pg_has_role(r.oid,g.oid,'USAGE') AND NOT pg_has_role(r.oid,g.oid,'SET')
 AND has_schema_privilege(r.oid,n.w,'USAGE') AND NOT has_schema_privilege(r.oid,n.w,'CREATE')
 AND NOT has_schema_privilege(r.oid,n.p,'USAGE,CREATE') AND NOT has_schema_privilege(r.oid,n.b,'USAGE,CREATE')
 AND NOT has_schema_privilege(r.oid,n.a,'USAGE,CREATE') AND NOT has_schema_privilege(r.oid,'public','CREATE')
 AND NOT has_database_privilege(r.oid,current_database(),'CREATE')
 AND NOT EXISTS(SELECT 1 FROM pg_catalog.pg_class c WHERE c.relnamespace IN(n.w,n.p,n.b,n.a) AND CASE WHEN c.relkind IN('r','v','m','p','f') THEN
 has_table_privilege(r.oid,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN') OR has_any_column_privilege(r.oid,c.oid,'SELECT,INSERT,UPDATE,REFERENCES')
 WHEN c.relkind='S' THEN has_sequence_privilege(r.oid,c.oid,'USAGE,SELECT,UPDATE') ELSE false END)
 AND (SELECT count(*) FROM pg_catalog.pg_proc p WHERE p.pronamespace=n.w AND has_function_privilege(r.oid,p.oid,'EXECUTE'))=4
 AND NOT EXISTS(SELECT 1 FROM pg_catalog.pg_proc p WHERE p.pronamespace IN(n.w,n.p,n.b,n.a) AND has_function_privilege(r.oid,p.oid,'EXECUTE')
 AND NOT((p.pronamespace=n.a AND p.proname IN('email','jwt','role','uid') AND p.pronargs=0 AND p.prokind='f'
 AND NOT has_schema_privilege(r.oid,p.pronamespace,'USAGE,CREATE')
 AND EXISTS(SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0 AND a.privilege_type='EXECUTE')
 AND NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee IN(r.oid,g.oid) AND a.privilege_type='EXECUTE')) OR (p.pronamespace=n.w AND p.proowner='postgres'::regrole AND p.prosecdef AND p.proconfig=ARRAY['search_path=pg_catalog, pg_temp'] AND
 ((p.proname='set_rating' AND pg_catalog.oidvectortypes(p.proargtypes)='text, uuid, uuid, uuid, bigint, boolean, bigint, uuid, integer') OR
 (p.proname='set_bookmark' AND pg_catalog.oidvectortypes(p.proargtypes)='text, uuid, uuid, uuid, bigint, boolean, bigint, uuid, boolean') OR
 (p.proname='list_bookmarks' AND pg_catalog.oidvectortypes(p.proargtypes)='text, uuid, uuid, uuid, bigint, boolean, bigint, integer') OR
 (p.proname='submit_report' AND pg_catalog.oidvectortypes(p.proargtypes)='text, uuid, uuid, uuid, bigint, boolean, bigint, uuid, uuid, uuid, uuid, text, text')))))
 FROM r CROSS JOIN g CROSS JOIN n
),false) AS ok
`;
const uuid=v=>typeof v==='string'&&v.length===36&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(v)&&v!=='00000000-0000-0000-0000-000000000000';
const rev=v=>typeof v==='string'&&/^(0|[1-9][0-9]{0,18})$/.test(v)&&!/[^0-9]/.test(v)&&BigInt(v)<=9223372036854775807n;
const issuer='https://dojiwnpjggufhpimpzmz.supabase.co/auth/v1';
const fields=['issuer','subject','sessionId','accountId','governanceRevision','aal2','expiresEpoch'];
function args(c){
 if(!c||Object.keys(c).length!==fields.length||!fields.every(k=>Object.hasOwn(c,k))||c.issuer!==issuer||
 ![c.subject,c.sessionId,c.accountId].every(uuid)||!rev(c.governanceRevision)||typeof c.aal2!=='boolean'||!Number.isSafeInteger(c.expiresEpoch)||c.expiresEpoch<=0||c.expiresEpoch>9007199254740)throw Error('INVALID_SOCIAL_CONTEXT');
 return [c.issuer,c.subject,c.sessionId,c.accountId,c.governanceRevision,c.aal2,c.expiresEpoch];
}
function scalar(rows,valid){
 if(rows.length!==1||Object.keys(rows[0]).length!==1||!valid(rows[0].result))throw Error('INVALID_SOCIAL_RESULT');
 return rows[0].result;
}
export function createPostgresSocialWriteRepository(pool){
 const db=createPostgresPoolAdapter(pool);
 async function execute(sql,p,project){
  return db.transaction(async tx=>{
   await tx.query("SET LOCAL search_path = pg_catalog, pg_temp");
   const checked=await tx.query(guard,[role,group]);
   if(checked.rows.length!==1||checked.rows[0]?.ok!==true)throw Error('UNSAFE_RUNTIME_DATABASE_ROLE');
   const result=await tx.query(sql,p);
   return project(result.rows);
  });
 }
 return Object.freeze({
  probe:()=>execute("SELECT 1",[],()=>true),
  bookmarks(c,pageLimit){
   if(!Number.isInteger(pageLimit)||pageLimit<1||pageLimit>50)throw Error('INVALID_CATALOGUE_QUERY');
   return execute('SELECT '+workshopReadColumns+' FROM erafield_social_bridge.list_bookmarks($1::text,$2::uuid,$3::uuid,$4::uuid,$5::bigint,$6::boolean,$7::bigint,$8::integer)',args(c).concat(pageLimit),rows=>{
    if(rows.length>pageLimit)throw Error('INVALID_SOCIAL_RESULT');
    return projectCommunityReadRows(rows.map(normalizeWorkshopReadRow),'workshop',pageLimit);
   });
  },
  report(c,v){
   if(!v||Object.keys(v).length!==6||!['requestId','scenarioId','versionId','flagId','category','explanation'].every(k=>Object.hasOwn(v,k)))throw Error('INVALID_REPORT_TARGET');
   const data=reportData(v.flagId===null?{requestId:v.requestId,scenarioId:v.scenarioId,versionId:v.versionId,category:v.category,explanation:v.explanation}:{requestId:v.requestId,flagId:v.flagId,category:v.category,explanation:v.explanation});
   if(Object.keys(data).some(k=>data[k]!==v[k]))throw Error('INVALID_REPORT_TARGET');
   return execute('SELECT erafield_social_bridge.submit_report($1::text,$2::uuid,$3::uuid,$4::uuid,$5::bigint,$6::boolean,$7::bigint,$8::uuid,$9::uuid,$10::uuid,$11::uuid,$12::text,$13::text) AS result',args(c).concat([data.requestId,data.scenarioId,data.versionId,data.flagId,data.category,data.explanation]),rows=>scalar(rows,uuid));
  },
  rate(c,target,stars){
   if(!uuid(target))throw Error('INVALID_SOCIAL_CONTEXT');
   if(!Number.isInteger(stars)||stars<1||stars>5)throw Error('INVALID_RATING');
   return execute('SELECT erafield_social_bridge.set_rating($1::text,$2::uuid,$3::uuid,$4::uuid,$5::bigint,$6::boolean,$7::bigint,$8::uuid,$9::integer) AS result',args(c).concat([target,stars]),rows=>scalar(rows,v=>v===stars));
  },
  bookmark(c,target,enabled){
   if(!uuid(target))throw Error('INVALID_SOCIAL_CONTEXT');
   if(typeof enabled!=='boolean')throw Error('INVALID_BOOKMARK_STATE');
   return execute('SELECT erafield_social_bridge.set_bookmark($1::text,$2::uuid,$3::uuid,$4::uuid,$5::bigint,$6::boolean,$7::bigint,$8::uuid,$9::boolean) AS result',args(c).concat([target,enabled]),rows=>scalar(rows,v=>v===enabled));
  }
 });
}
