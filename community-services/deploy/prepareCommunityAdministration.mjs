// Offline assembler only. No database connection, credentials or account changes.
import {readFile,writeFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';

const before = `-- Community administration and badges. Apply exactly once to a reviewed /12 predecessor.
BEGIN;
SET LOCAL search_path=pg_catalog,pg_temp;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='60s';
DO $check$
BEGIN
 IF session_user <> 'postgres' OR current_user <> 'postgres' OR current_database() <> 'postgres'
 OR NOT pg_has_role(current_user,'erafield_migration_owner','SET')
 OR to_regclass('erafield_private.public_flag_packs') IS NULL
 OR to_regprocedure('erafield_session_bridge.read_current_binding(text,uuid,uuid)') IS NULL
 OR to_regprocedure('erafield_private.portable_save(uuid,text,jsonb)') IS NULL
 OR to_regprocedure('erafield_private.flag_submission(uuid,bigint,text,jsonb)') IS NULL
 OR EXISTS (SELECT 1 FROM (VALUES
   ('erafield_private.flag_catalogue','pack_memberships'),
   ('erafield_private.scenario_versions','ordinary_file'),
   ('erafield_private.scenario_admissions','admission_kind')
 ) AS needed(rel,col) WHERE NOT EXISTS (
   SELECT 1 FROM pg_attribute WHERE attrelid=to_regclass(needed.rel)
   AND attname=needed.col AND attnum>0 AND NOT attisdropped))
 OR to_regnamespace('erafield_community_bridge') IS NOT NULL
 OR to_regclass('erafield_private.community_badge_events') IS NOT NULL
 OR to_regrole('erafield_community_login') IS NOT NULL
 OR to_regrole('erafield_community_operator') IS NOT NULL
 THEN RAISE EXCEPTION 'Missing or conflicting Community /12 predecessor'; END IF;

 -- Validate the authority used by the session definer, without reading any
 -- account, token or session data. The installer does not grant missing access.
 IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname=current_user AND rolcreaterole AND rolbypassrls)
 OR NOT has_database_privilege(current_user,current_database(),'CREATE')
 OR NOT EXISTS (SELECT 1 FROM pg_namespace WHERE nspname='erafield_private'
   AND nspowner='erafield_migration_owner'::regrole)
 OR EXISTS (SELECT 1 FROM unnest(ARRAY['auth','erafield_private','erafield_session_bridge','erafield_production_identity']) ns(name)
   WHERE NOT has_schema_privilege(current_user,ns.name,'USAGE'))
 OR EXISTS (SELECT 1 FROM unnest(ARRAY[
   'erafield_session_bridge.read_current_binding(text,uuid,uuid)',
   'erafield_production_identity.current_identity(text,uuid,uuid)'
 ]) f(signature) WHERE NOT EXISTS (SELECT 1 FROM pg_proc p WHERE p.oid=to_regprocedure(f.signature)
   AND p.proowner=current_user::regrole AND p.prosecdef AND p.proconfig=ARRAY['search_path=pg_catalog, pg_temp']
   AND has_function_privilege(current_user,p.oid,'EXECUTE')))
 OR EXISTS (SELECT 1 FROM (VALUES
   ('auth.sessions','id,user_id,aal,factor_id,not_after,created_at,oauth_client_id,refresh_token_counter'),
   ('auth.users','id,aud,role,email_confirmed_at,deleted_at,banned_until,is_anonymous,is_sso_user'),
   ('auth.mfa_amr_claims','session_id,authentication_method'),
   ('auth.mfa_factors','id,user_id,status,factor_type'),
   ('auth.refresh_tokens','session_id,user_id,revoked'),
   ('auth.identities','user_id,provider'),
   ('erafield_private.accounts','account_id,governance_revision,status'),
   ('erafield_private.identity_bindings','issuer,provider_subject,account_id')
 ) required(rel,cols) CROSS JOIN LATERAL unnest(string_to_array(required.cols,',')) c(col)
 WHERE NOT EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid=to_regclass(required.rel)
   AND a.attname=c.col AND a.attnum>0 AND NOT a.attisdropped
   AND has_column_privilege(current_user,a.attrelid,a.attnum,'SELECT')))
 THEN RAISE EXCEPTION 'Missing Community administrative or session privileges'; END IF;
END;$check$;`;

const after = `DO $verify$
DECLARE
 f regprocedure := 'erafield_community_bridge.perform_action(text,uuid,uuid,uuid,bigint,boolean,bigint,jsonb)'::regprocedure;
 lo oid := 'erafield_community_login'::regrole;
 op oid := 'erafield_community_operator'::regrole;
 admin_id oid := 'postgres'::regrole;
 owner_id oid := 'erafield_migration_owner'::regrole;
 bridge oid := 'erafield_community_bridge'::regnamespace;
 private_ns oid := 'erafield_private'::regnamespace;
 tables text[] := ARRAY['community_admin_history','public_pack_reports','community_rulings','community_extra_appeals','community_extra_reviews',
   'community_restore_checks','community_badge_events','community_receipts'];
 views text[] := ARRAY['community_appeal_status','community_extra_restored','community_review_holds','community_content_reports'];
 definers text[] := ARRAY['community_content','community_governance','community_dispatch','community_restore_target','community_record_check'];
 helpers text[] := ARRAY['community_admin_audit','community_public_owners','community_indicators','community_reporter_conflict','community_preview'];
BEGIN
 IF EXISTS (SELECT 1 FROM pg_roles WHERE oid IN(lo,op) AND
   (rolcanlogin OR rolbypassrls OR rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolinherit))
 OR (SELECT rolconnlimit FROM pg_roles WHERE oid=lo)<>2
 OR (SELECT count(*) FROM pg_auth_members WHERE member IN(lo,op))<>1
 OR NOT EXISTS (SELECT 1 FROM pg_auth_members WHERE member=lo AND roleid=op
    AND inherit_option AND NOT set_option AND NOT admin_option)
 OR EXISTS (SELECT 1 FROM pg_auth_members WHERE roleid IN(lo,op) AND member NOT IN(admin_id,lo))
 OR NOT pg_has_role(lo,op,'USAGE') OR pg_has_role(lo,op,'SET')
 OR NOT has_function_privilege(lo,f,'EXECUTE')
 OR NOT has_schema_privilege(lo,bridge,'USAGE') OR has_schema_privilege(lo,bridge,'CREATE')
 OR has_database_privilege(lo,current_database(),'CREATE')
 OR has_schema_privilege(lo,private_ns,'USAGE,CREATE') OR has_schema_privilege(lo,'auth','USAGE,CREATE')
 OR EXISTS (SELECT 1 FROM pg_proc WHERE pronamespace=bridge AND oid<>f)
 OR NOT EXISTS (SELECT 1 FROM pg_proc WHERE oid=f AND proowner=admin_id AND prosecdef
   AND proconfig=ARRAY['search_path=pg_catalog, pg_temp'])
 OR NOT EXISTS (SELECT 1 FROM pg_namespace WHERE oid=bridge AND nspowner=admin_id)
 THEN RAISE EXCEPTION 'Unexpected Community service privileges'; END IF;

 -- Inspect actual grants, not implicit powers of hosted administrative roles.
 -- These objects are new. Existing Workshop and catalogue ACLs stay intact.
 IF EXISTS (SELECT 1 FROM pg_namespace n CROSS JOIN LATERAL aclexplode(n.nspacl) a
   WHERE n.oid=bridge AND a.grantee<>admin_id AND
    (a.grantee<>op OR a.privilege_type<>'USAGE' OR a.is_grantable))
 OR EXISTS (SELECT 1 FROM pg_proc p CROSS JOIN LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
   WHERE p.oid=f AND a.grantee<>admin_id AND (a.grantee<>op OR a.is_grantable))
 OR EXISTS (SELECT 1 FROM unnest(tables||views) obj(name) WHERE NOT EXISTS (
   SELECT 1 FROM pg_class c WHERE c.relnamespace=private_ns AND c.relname=obj.name AND c.relowner=owner_id
   AND ((obj.name=ANY(tables) AND c.relkind='r' AND c.relrowsecurity AND NOT c.relforcerowsecurity)
     OR (obj.name=ANY(views) AND c.relkind='v'))
   AND NOT EXISTS (SELECT 1 FROM aclexplode(c.relacl) a WHERE a.grantee<>owner_id)
   AND NOT EXISTS (SELECT 1 FROM pg_attribute att CROSS JOIN LATERAL aclexplode(att.attacl) a
     WHERE att.attrelid=c.oid AND a.grantee<>owner_id)))
 OR EXISTS (SELECT 1 FROM unnest(definers||helpers) obj(name) WHERE NOT EXISTS (
   SELECT 1 FROM pg_proc p WHERE p.pronamespace=private_ns AND p.proname=obj.name
   AND p.proowner=owner_id AND p.proconfig=ARRAY['search_path=pg_catalog, pg_temp']
   AND p.prosecdef=(obj.name=ANY(definers))
   AND NOT EXISTS (SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
     WHERE a.grantee<>owner_id AND (a.grantee<>admin_id OR a.is_grantable OR NOT p.prosecdef))
   AND (NOT p.prosecdef OR EXISTS (SELECT 1 FROM aclexplode(p.proacl) a
     WHERE a.grantee=admin_id AND a.privilege_type='EXECUTE'))))
 THEN RAISE EXCEPTION 'Unexpected Community object ownership or grants'; END IF;
END;$verify$;
COMMIT;
`;

export async function communityMigration(){
 const parts=[before];
 for(const name of ['community_content','community_governance','community_bridge']){
  const source=(await readFile(new URL('../database/access/'+name+'.sql',import.meta.url),'utf8')).replaceAll('\r\n','\n').trim();
  if(source.match(/^(?:BEGIN|COMMIT|ROLLBACK);$/gm)?.join(' ')!=='BEGIN; COMMIT;' ||
      !/^(?:--[^\n]*\n)*BEGIN;\n/.test(source)||!source.endsWith('\nCOMMIT;')){
   throw new Error('Review transaction boundaries in '+name);
  }
  parts.push('-- '+name+'.sql',source.slice(source.indexOf('BEGIN;\n')+7,-7).trim(),'RESET ROLE;');
 }
 return [...parts,after].join('\n');
}

if(process.argv[1] && pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
 if(process.argv.length!==3||!process.argv[2].endsWith('.sql'))throw new Error('Supply one new .sql output path.');
 await writeFile(process.argv[2],await communityMigration(),{flag:'wx',mode:0o600});
}
