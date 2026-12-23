// Runtime DB adapter. Uses only the seven fixed, reviewed bridge operations.
// A disabled/administrator/reader login, ACL drift, or raw-table access fails closed.
import {createPostgresPoolAdapter} from './postgresPoolAdapter.mjs';
import {contextArgs,uuid,digest,size,check,exact,workshopMetadata,cloudMetadata,workshopAttempt,cloudAttempt,dependencyProjection} from './contentWriterContracts.mjs';
import {ordinaryMetadata,ordinaryAttempt} from './ordinaryWorkshopContracts.mjs';
const role='erafield_content_login',group='erafield_content_writer';
const contextTypes=['text','uuid','uuid','uuid','bigint','boolean','bigint'];
const types=Object.freeze({
 workshop_attempt:['uuid','boolean'],reserve_workshop:['jsonb'],
 finalize_workshop:['uuid','text','text','text','text','text','text'],
 cloud_attempt:['uuid','boolean'],cloud_dependency:['uuid','uuid','uuid','uuid'],
 reserve_cloud:['jsonb'],finalize_cloud:['uuid','text','integer','text','text','jsonb']
});
const ordinaryTypes=Object.freeze({...types,workshop_attempt:['uuid','boolean'],reserve_workshop:['jsonb'],finalize_workshop:['uuid','text','integer','text','text','jsonb']});
const signaturesFor=types=>Object.entries(types).map(([name,t])=>name+'('+[...contextTypes,...t].join(', ')+')');
const guard=String.raw`
WITH r AS (SELECT * FROM pg_catalog.pg_roles WHERE rolname=current_user),
g AS (SELECT * FROM pg_catalog.pg_roles WHERE rolname=$2),
n AS (SELECT 'erafield_content_bridge'::regnamespace AS w)
SELECT coalesce((
 SELECT session_user::text=$1 AND current_user::text=$1 AND current_database()='postgres'
 AND current_setting('transaction_read_only')='off' AND current_setting('transaction_isolation')='read committed'
 AND r.rolcanlogin AND r.rolconnlimit=2 AND NOT(r.rolsuper OR r.rolcreatedb OR r.rolcreaterole OR r.rolinherit OR r.rolreplication OR r.rolbypassrls)
 AND NOT(g.rolcanlogin OR g.rolsuper OR g.rolcreatedb OR g.rolcreaterole OR g.rolinherit OR g.rolreplication OR g.rolbypassrls)
 AND (SELECT count(*) FROM pg_catalog.pg_auth_members WHERE member=r.oid)=1
 AND NOT EXISTS(SELECT 1 FROM pg_catalog.pg_auth_members WHERE member=g.oid)
 AND EXISTS(SELECT 1 FROM pg_catalog.pg_auth_members WHERE member=r.oid AND roleid=g.oid AND inherit_option AND NOT set_option AND NOT admin_option)
 AND pg_has_role(r.oid,g.oid,'USAGE') AND NOT pg_has_role(r.oid,g.oid,'SET')
 AND has_schema_privilege(r.oid,n.w,'USAGE') AND NOT has_schema_privilege(r.oid,n.w,'CREATE')
 AND NOT has_database_privilege(r.oid,current_database(),'CREATE')
 AND NOT EXISTS(SELECT 1 FROM pg_namespace ns WHERE ns.nspname IN('erafield_private','erafield_session_bridge','erafield_social_bridge','auth') AND has_schema_privilege(r.oid,ns.oid,'USAGE,CREATE'))
 AND NOT EXISTS(SELECT 1 FROM pg_class c JOIN pg_namespace ns ON ns.oid=c.relnamespace WHERE ns.nspname IN('erafield_private','erafield_session_bridge','erafield_social_bridge','erafield_content_bridge','auth') AND CASE WHEN c.relkind IN('r','v','m','p','f') THEN
 has_table_privilege(r.oid,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN') OR has_any_column_privilege(r.oid,c.oid,'SELECT,INSERT,UPDATE,REFERENCES')
 WHEN c.relkind='S' THEN has_sequence_privilege(r.oid,c.oid,'USAGE,SELECT,UPDATE') ELSE false END)
 AND (SELECT count(*) FROM pg_proc p WHERE p.pronamespace=n.w AND has_function_privilege(r.oid,p.oid,'EXECUTE'))=cardinality($3::text[])
 AND NOT EXISTS(SELECT 1 FROM pg_proc p WHERE p.pronamespace=n.w AND has_function_privilege(r.oid,p.oid,'EXECUTE') AND
  (p.proowner<>'postgres'::regrole OR NOT p.prosecdef OR p.provolatile<>'v' OR p.proconfig IS DISTINCT FROM ARRAY['search_path=pg_catalog, pg_temp'] OR NOT(p.proname||'('||oidvectortypes(p.proargtypes)||')'=ANY($3::text[]))))
 AND NOT EXISTS(SELECT 1 FROM pg_proc p JOIN pg_namespace ns ON ns.oid=p.pronamespace WHERE ns.nspname IN('erafield_private','erafield_session_bridge','erafield_social_bridge','auth') AND has_function_privilege(r.oid,p.oid,'EXECUTE') AND NOT(
 ns.nspname='auth' AND p.proname IN('email','jwt','role','uid') AND p.pronargs=0 AND p.prokind='f'
 AND NOT has_schema_privilege(r.oid,ns.oid,'USAGE,CREATE')
 AND EXISTS(SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee=0 AND a.privilege_type='EXECUTE')
 AND NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE a.grantee IN(r.oid,g.oid) AND a.privilege_type='EXECUTE')))
 AND NOT EXISTS(
 WITH ns AS (SELECT oid,nspname FROM pg_namespace WHERE nspname NOT IN('pg_catalog','information_schema','erafield_private','erafield_session_bridge','erafield_social_bridge','erafield_content_bridge') AND nspname !~ '^pg_'),
 usable AS (SELECT * FROM ns WHERE has_schema_privilege(r.oid,oid,'USAGE'))
 SELECT 1 FROM ns WHERE has_schema_privilege(r.oid,oid,'CREATE')
 UNION ALL
 SELECT 1 FROM usable u JOIN pg_class c ON c.relnamespace=u.oid WHERE CASE WHEN c.relkind IN('r','v','m','p','f') THEN has_table_privilege(r.oid,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN') OR has_any_column_privilege(r.oid,c.oid,'SELECT,INSERT,UPDATE,REFERENCES') WHEN c.relkind='S' THEN has_sequence_privilege(r.oid,c.oid,'USAGE,SELECT,UPDATE') ELSE false END
 UNION ALL
 SELECT 1 FROM usable u JOIN pg_proc p ON p.pronamespace=u.oid WHERE has_function_privilege(r.oid,p.oid,'EXECUTE') AND NOT(
 u.nspname='public' AND p.proname='rls_auto_enable' AND p.pronargs=0
 AND p.proowner='postgres'::regrole AND p.prorettype='event_trigger'::regtype AND p.prosecdef AND p.proconfig=ARRAY['search_path=pg_catalog']
 AND encode(sha256(convert_to(rtrim(replace(pg_get_functiondef(p.oid),E'\r\n',E'\n'),E'\n'),'UTF8')),'hex')='57b81bdc0f5e5d17d43f1c935b82ff2b14b2f83bf46a06f58310d1d5f6b9be1b'
 AND (SELECT count(*) FROM pg_event_trigger e WHERE e.evtfoid=p.oid)=1
 AND EXISTS(SELECT 1 FROM pg_event_trigger e WHERE e.evtfoid=p.oid AND e.evtname='ensure_rls' AND e.evtevent='ddl_command_end' AND e.evtenabled='O' AND cardinality(e.evttags)=3 AND e.evttags @> ARRAY['CREATE TABLE','CREATE TABLE AS','SELECT INTO'])
 )
 UNION ALL SELECT 1 FROM pg_foreign_server f WHERE has_server_privilege(r.oid,f.oid,'USAGE')
 UNION ALL SELECT 1 FROM pg_database d WHERE d.datallowconn AND NOT d.datistemplate AND d.datname<>current_database() AND has_database_privilege(r.oid,d.oid,'CONNECT'))
 FROM r CROSS JOIN g CROSS JOIN n
),false) AS ok
`;
const queries=types=>Object.fromEntries(Object.entries(types).map(([name,t])=>[name,'SELECT erafield_content_bridge.'+name+'('+[...contextTypes,...t].map((x,i)=>'$'+(i+1)+'::'+x).join(',')+') AS result']));
export function createPostgresContentWriterRepository(pool,{ordinaryWorkshop=false,portableSaves=false,flagPublishing=false}={}){
 check((!flagPublishing||portableSaves)&&(!portableSaves||ordinaryWorkshop),'INVALID_RUNTIME');
 const modeTypes=portableSaves?{...ordinaryTypes,...(flagPublishing?{flag_submission:['text','jsonb']}:{}),portable_save:['text','jsonb']}:ordinaryWorkshop?ordinaryTypes:types,signatures=signaturesFor(modeTypes),query=queries(modeTypes);
 const db=createPostgresPoolAdapter(pool);
 return Object.freeze({probe:()=>db.transaction(async tx=>{await tx.query("SET LOCAL search_path = pg_catalog, pg_temp");const {rows}=await tx.query(guard,[role,group,signatures]);check(rows.length===1&&rows[0]?.ok===true,"UNSAFE_RUNTIME_DATABASE_ROLE");return true;}),withSession(context,run){
  const args=contextArgs(context),owner=args[3];
  check(typeof run==='function','INVALID_CONTENT_CALLBACK');
  return db.transaction(async tx=>{
   await tx.query('SET LOCAL search_path = pg_catalog, pg_temp');
   const {rows}=await tx.query(guard,[role,group,signatures]);
   check(rows.length===1&&rows[0]?.ok===true,'UNSAFE_RUNTIME_DATABASE_ROLE');
   let active=true;
   const call=async(name,values,project,nullable=false)=>{
    check(active,'CONTENT_TRANSACTION_CLOSED');
    const result=(await tx.query(query[name],args.concat(values))).rows;
    check(result.length===1&&exact(result[0],['result']),'INVALID_CONTENT_RESULT');
    if(nullable&&result[0].result===null)return null;
    return project(result[0].result);
   };
   const w=v=>(ordinaryWorkshop?ordinaryAttempt:workshopAttempt)(v,owner),c=v=>cloudAttempt(v,owner);
   const id=(k,byRequest)=>{check(uuid(k)&&typeof byRequest==='boolean','INVALID_CONTENT_TARGET');return [k,byRequest];};
   const ops=Object.freeze({
    ...(flagPublishing?{flagSubmission(operation,input){
     check(['reserve','reserve-edit','commit','activity','withdraw','publish-pack','withdraw-pack'].includes(operation),'INVALID_FLAG_OPERATION');
     return call('flag_submission',[operation,JSON.stringify(input)],value=>value);
    }}:{}),
    ...(portableSaves?{portable(operation,input){
     check(['reserve','commit','list'].includes(operation),'INVALID_CLOUD_OPERATION');
     return call('portable_save',[operation,JSON.stringify(input)],value=>value);
    }}:{}),
    workshopAttempt:(k,byRequest=false)=>call('workshop_attempt',id(k,byRequest),w,true),
    reserveWorkshop:m=>call('reserve_workshop',[JSON.stringify((ordinaryWorkshop?ordinaryMetadata:workshopMetadata)(m))],w),
    finalizeWorkshop(k,e){
     if(ordinaryWorkshop){check(uuid(k)&&exact(e,['sha256','bytes','mediaType','storageSha256','cover'])&&digest(e.sha256)&&size(e.bytes)&&['application/json','application/zip'].includes(e.mediaType)&&digest(e.storageSha256),'INVALID_CONTENT_EVIDENCE');return call('finalize_workshop',[k,e.sha256,e.bytes,e.mediaType,e.storageSha256,JSON.stringify(e.cover)],w);}
     check(uuid(k)&&exact(e,['profileSha256','planSha256','planText','validationSha256','policySha256','storageSha256'])&&[e.profileSha256,e.planSha256,e.validationSha256,e.policySha256,e.storageSha256].every(digest)&&typeof e.planText==='string'&&Buffer.byteLength(e.planText)>=1&&Buffer.byteLength(e.planText)<=131072,'INVALID_CONTENT_EVIDENCE');
     return call('finalize_workshop',[k,e.profileSha256,e.planSha256,e.planText,e.validationSha256,e.policySha256,e.storageSha256],w);
    },
    cloudAttempt:(k,byRequest=false)=>call('cloud_attempt',id(k,byRequest),c,true),
    reserveCloud:m=>call('reserve_cloud',[JSON.stringify(cloudMetadata(m))],c),
    cloudDependency:r=>{
     const m=cloudMetadata(Object.fromEntries(['requestId','campaignId','baseRevisionId','saveSha256','saveBytes','saveSchemaVersion','gameVersion','dependencyKind','scenarioId','scenarioVersionId'].map(k=>[k,r[k]])));
     return call('cloud_dependency',[m.campaignId,m.baseRevisionId,m.scenarioId,m.scenarioVersionId],v=>dependencyProjection(v,{...m,ownerId:owner}));
    },
    finalizeCloud(k,e){
     check(uuid(k)&&exact(e,['sha256','bytes','validationSha256','storageSha256','presentation'])&&[e.sha256,e.validationSha256,e.storageSha256].every(digest)&&size(e.bytes)&&exact(e.presentation,['name','scenarioName','gameDate','round']),'INVALID_CONTENT_EVIDENCE');
     return call('finalize_cloud',[k,e.sha256,e.bytes,e.validationSha256,e.storageSha256,JSON.stringify(e.presentation)],c);
    }
   });
   try{return await run(ops);}finally{active=false;}
  });
 }});
}
