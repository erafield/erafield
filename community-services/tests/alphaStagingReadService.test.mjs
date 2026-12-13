import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {resolve} from "node:path";
import {parseAlphaReadDeploymentEnvironment} from "../deploy/alphaReadDeploymentConfig.mjs";
import {startAlphaStagingReadService,STAGING_READ_ORIGIN} from "../api/alphaStagingReadService.mjs";
const subject=randomUUID(),env={
 ERAFIELD_COMMUNITY_ORIGIN:STAGING_READ_ORIGIN,ERAFIELD_COMMUNITY_PORT:"8443",
 ERAFIELD_COMMUNITY_CATALOGUE_PASSWORD:"C".repeat(40),ERAFIELD_COMMUNITY_SESSION_PASSWORD:"S".repeat(40),
 ERAFIELD_COMMUNITY_PUBLISHABLE_KEY:"sb_publishable_fixture",ERAFIELD_COMMUNITY_ALLOWED_SUBJECTS:subject,
 ERAFIELD_COMMUNITY_TLS_KEY_FILE:resolve("synthetic-key.pem"),ERAFIELD_COMMUNITY_TLS_CERT_FILE:resolve("synthetic-cert.pem")
};
test("ordinary staging configuration is explicit, exact, bounded and separate from admin credentials",()=>{
 const v=parseAlphaReadDeploymentEnvironment(env);
 assert.equal(v.port,8443);assert.equal(v.config.origin,STAGING_READ_ORIGIN);assert.deepEqual(v.config.allowedSubjects,[subject]);
 assert.ok(Object.isFrozen(v.config.allowedSubjects));
 for(const patch of [{ERAFIELD_COMMUNITY_ORIGIN:"https://other.invalid"},{ERAFIELD_COMMUNITY_PORT:"443"},{ERAFIELD_COMMUNITY_PORT:"0000"},{ERAFIELD_COMMUNITY_PORT:"65536"},{ERAFIELD_COMMUNITY_CATALOGUE_PASSWORD:env.ERAFIELD_COMMUNITY_SESSION_PASSWORD},{ERAFIELD_COMMUNITY_PUBLISHABLE_KEY:"sb_secret_fixture"},{ERAFIELD_COMMUNITY_ALLOWED_SUBJECTS:subject+","+subject},{ERAFIELD_COMMUNITY_ALLOWED_SUBJECTS:""},{ERAFIELD_COMMUNITY_TLS_KEY_FILE:"relative.pem"},{ERAFIELD_COMMUNITY_TLS_KEY_FILE:env.ERAFIELD_COMMUNITY_TLS_CERT_FILE}]){
  assert.throws(()=>parseAlphaReadDeploymentEnvironment({...env,...patch}),/INVALID_ALPHA_STAGING_CONFIGURATION/);
 }
 assert.throws(()=>parseAlphaReadDeploymentEnvironment({}),/INVALID_ALPHA_STAGING_CONFIGURATION/);
});
test("staging service fails before pool or SDK allocation on invalid authority, port, subjects or certificate",async()=>{
 const v=parseAlphaReadDeploymentEnvironment(env),base={config:v.config,port:v.port,tls:{key:"fixture",cert:"fixture"},Pool(){assert.fail("allocated");},createClient(){assert.fail("allocated");},fetchImpl(){assert.fail("network");}};
 for(const x of [{...base,config:{...base.config,origin:"https://other.invalid"}},{...base,port:443},{...base,config:{...base.config,allowedSubjects:[]}},{...base,tls:{...base.tls,extra:true}},base])
  await assert.rejects(startAlphaStagingReadService(x),/INVALID_ALPHA_STAGING_CONFIGURATION/);
});
