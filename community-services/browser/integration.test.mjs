import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {readFile,readdir} from "node:fs/promises";
import {PGlite} from "@electric-sql/pglite";
import {createBrowserGateway,BROWSER_STAGING_ORIGIN as origin} from "./gateway.mjs";
import {createProductionProfileService} from "../api/productionProfileService.mjs";
import {createSupabaseSessionAuthority} from "../api/supabaseSessionAuthority.mjs";
import {createPostgresSupabaseBindingReader} from "../api/postgresSupabaseBindingReader.mjs";
import {createAccountSessionReadService} from "../api/accountSessionReadService.mjs";
import {createAccountSessionClient} from "../client/accountSessionClient.mjs";

const api="https://api.erafield.net", issuer="https://dojiwnpjggufhpimpzmz.supabase.co/auth/v1";
const sql=file=>readFile(new URL("../database/"+file,import.meta.url),"utf8");

// Same managed-auth schema as the desktop session tests. Only provider claims,
// OAuth navigation and transport are fixtures. Account creation, roles,
// session checks and uniqueness use the application migrations in memory.
async function install(db) {
  await db.exec("CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS; CREATE ROLE erafield_migration_owner NOLOGIN NOINHERIT NOBYPASSRLS; GRANT erafield_migration_owner TO postgres WITH INHERIT FALSE,SET TRUE; GRANT CREATE ON DATABASE postgres TO erafield_migration_owner; SET ROLE erafield_migration_owner; ALTER DEFAULT PRIVILEGES REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;");
  const files=await readdir(new URL("../database/",import.meta.url));
  for (const f of files.filter(n=>/^\d{3}_.*\.sql$/.test(n)).sort()) await db.exec(await sql(f));
  await db.exec("RESET ROLE; REVOKE CREATE ON DATABASE postgres FROM erafield_migration_owner;");
  const fixture=await readFile(new URL("../tests/sessionReaderAccess.test.mjs",import.meta.url),"utf8");
  const shape=fixture.match(/await db\.exec\(("(?:[^"\\]|\\.)*CREATE SCHEMA auth;(?:[^"\\]|\\.)*")\);/);
  assert.ok(shape);
  await db.exec(JSON.parse(shape[1]));
  await db.exec("CREATE TABLE auth.identities(user_id uuid REFERENCES auth.users(id),provider text); ALTER TABLE auth.identities ENABLE ROW LEVEL SECURITY;");
  for (const name of ["catalogue_reader","session_reader","runtime_reader_roles","social_writer","production_identity",
    "production_delivery","account_management","beta_social_identity","beta_social_onboarding"]) {
    if(name==="beta_social_onboarding") await db.exec("ALTER TABLE auth.identities ADD COLUMN identity_data jsonb, ADD COLUMN provider_id text");
    await db.exec(await sql("access/"+name+"_candidate.sql"));
  }
}

test("first browser sign-in creates only a verified canonical profile, shared with the desktop session client",async t=>{
  const db=new PGlite();
  t.after(()=>db.close());
  await install(db);
  const query=(s,p)=>db.query(s,p);
  async function as(role,fn){
    await db.exec("SET ROLE "+role);
    try {return await fn();} finally {await db.exec("RESET ROLE");}
  }
  const claims=new Map();
  async function identity(provider,method="oauth",subject=randomUUID()){
    const session=randomUUID(),token="fixture."+session+".fake";
    await query("INSERT INTO auth.users(id,aud,role,email_confirmed_at,is_anonymous,is_sso_user) VALUES($1,'authenticated','authenticated',now()-interval '1 minute',false,false) ON CONFLICT DO NOTHING",[subject]);
    await query("INSERT INTO auth.sessions(id,user_id,aal,created_at,refresh_token_counter) VALUES($1,$2,'aal1',now()-interval '1 minute',0)",[session,subject]);
    await query("INSERT INTO auth.mfa_amr_claims(session_id,authentication_method) VALUES($1,$2)",[session,method]);
    if(provider) await query("INSERT INTO auth.identities(user_id,provider,provider_id,identity_data) VALUES($1,$2,$3,$4)",[subject,provider,randomUUID(),JSON.stringify({email:"shared@example.invalid",email_verified:true})]);
    const n=Math.floor(Date.now()/1000);
    claims.set(token,{iss:issuer,aud:"authenticated",role:"authenticated",is_anonymous:false,sub:subject,session_id:session,aal:"aal1",iat:n-1,exp:n+300});
    return {subject,session,token,data:{session:{user:{id:subject},access_token:token}}};
  }
  const auth={getClaims:async token=>({data:{claims:claims.get(token)}})};
  const profile=createProductionProfileService({origin:api,auth,bridge:{transaction:fn=>as("erafield_onboard",()=>fn({query}))}});
  const sessionAuthority=createSupabaseSessionAuthority({auth,issuer,admission:"public-verified",
    readCurrentBinding:createPostgresSupabaseBindingReader({query:(s,p)=>as("erafield_session_reader",()=>query(s,p))})});
  const handle=createAccountSessionReadService({sessionAuthority,readService:profile});
  const request=r=>{
    assert.equal(new URL(r.url).origin,api);
    assert.equal(r.headers.has("cookie"),false);
    assert.equal(r.redirect,"error");
    return handle(r);
  };
  const desktop=id=>createAccountSessionClient({origin:api,request,getSession:async()=>({data:id.data})}).verifyFresh();
  let active,callback;
  const gateway=createBrowserGateway({origin,gameVersion:"0.2.3",request,authFactory:()=>({
    async signInWithOAuth({options}){callback=options.redirectTo;return {data:{url:issuer+"/authorize"}};},
    async exchangeCodeForSession(){return {data:active.data};},
    async getSession(){return {data:active.data};},
    async signOut(){}
  })});
  let cookie="";
  const send=(op,epoch="",body={})=>gateway(new Request(origin+"/play-services/"+op,{
    method:"POST",headers:{origin,cookie,"x-erafield-web":"1","content-type":"application/json","x-erafield-epoch":epoch},body:JSON.stringify(body)
  }));
  async function login(id,provider){
    active=id;
    const start=await send("login","",{provider});
    const result=await gateway(new Request(callback+"&code=fake",{headers:{cookie:start.headers.get("set-cookie").split(";")[0]}}));
    cookie=result.headers.getSetCookie()[1].split(";")[0];
    return (await send("session")).json();
  }
  const a=await identity("google"), b=await identity("discord");
  assert.equal((await desktop(a)).phase,"session_invalid");
  const first=await login(a,"google");
  assert.equal(first.phase,"verified");
  assert.equal(first.assurance.profileComplete,false);
  assert.equal(first.presentationEpoch,undefined);
  assert.match(first.setupEpoch,/^[a-f0-9]{32}$/);
  assert.equal((await send("history",first.setupEpoch)).status,409);
  active=b;
  assert.equal((await send("profile",first.setupEpoch,{username:"Wrong_User"})).status,409);
  active=a;
  assert.equal((await send("profile",first.setupEpoch,{username:"admin"})).status,400);
  assert.equal((await send("profile",first.setupEpoch,{username:"First_User"})).status,200);
  const verified=await (await send("session")).json();
  assert.equal(verified.assurance.username,"First_User");
  assert.match(verified.presentationEpoch,/^[a-f0-9]{32}$/);
  assert.equal((await send("logout",first.setupEpoch)).status,409);
  const player=await desktop(await identity(null,"oauth",a.subject));
  assert.equal(player.phase,"verified");
  const bound=await sessionAuthority.resolve(a.token);
  assert.equal(player.account.accountId,bound.accountId);
  for(const secret of [a.subject,a.token,bound.accountId]) assert.ok(!JSON.stringify(verified).includes(secret));
  await query("DELETE FROM auth.sessions WHERE id=$1",[a.session]);
  assert.equal((await send("session")).status,401);
  assert.equal((await send("history",verified.presentationEpoch)).status,401);
  const second=await login(b,"discord");
  assert.equal(second.assurance.profileComplete,false);
  assert.equal((await send("profile",first.setupEpoch,{username:"Wrong_User"})).status,409);
  assert.equal((await send("profile",second.setupEpoch,{username:"first_user"})).status,409);
  assert.equal((await send("profile",second.setupEpoch,{username:"Second_User"})).status,200);
  assert.notEqual((await desktop(b)).account.accountId,bound.accountId);
  const recovery=await login(await identity("discord","recovery"),"discord");
  assert.equal(recovery.phase,"session_invalid");
  assert.equal(recovery.setupEpoch,undefined);
  assert.deepEqual((await query("SELECT username,role FROM erafield_private.accounts ORDER BY username")).rows,
    [{username:"First_User",role:"player"},{username:"Second_User",role:"player"}]);
});
