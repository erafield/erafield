// erafield E001 — partial offline cloud-save package contract.
// No native import, secret-free guarantee, dependency authorization or admission.
export const CLOUD_SAVE_LIMITS=Object.freeze({manifest:65_536,game:32_000_000,snapshots:32_000_000,total:64_000_000});
const required=['actions','advisor','chat','events','game','prompts','world'];
const optional=['colors','flags','tags','stats','institutionLogos','intercepts'];
const metaKeys=['accentColor','createdAt','features','description','eyebrow','heroSubtitle','heroTitle','name','subtitle','updatedAt'];
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v)&&v!=='00000000-0000-0000-0000-000000000000';
const object=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const own=(v,k)=>Object.hasOwn(v,k);
const text=(v,max)=>typeof v==='string'&&v.trim().length>0&&v.length<=max&&!/[\u0000-\u001f\u007f]/.test(v);
function check(ok,code){if(!ok){const e=new Error(code);e.code=code;throw e;}}
function exact(v,keys,code){check(object(v)&&keys.every(k=>own(v,k))&&Object.keys(v).every(k=>keys.includes(k)),code);}
const sensitive=new Set(['apikey','accesstoken','refreshtoken','password','passwordhash','clientsecret','authorization','providercredentials','credentials','sessiontoken','privatekey','secretkey']);
export function checkCredentialFields(value){
  const stack=[value];
  while(stack.length){
    const v=stack.pop();
    if(v===null||typeof v!=='object')continue;
    // Coordinate arrays contain millions of numeric keys. Their indices cannot
    // be credential names, but their values and any named properties still count.
    const array=Array.isArray(v);
    for(const key of Object.keys(v)){
      if(!array||!/^[0-9]+$/.test(key)){
        check(!['__proto__','prototype','constructor'].includes(key),'INVALID_CLOUD_KEY');
        check(!sensitive.has(key.toLowerCase().replace(/[-_ ]/g,'')),'CLOUD_CREDENTIAL_FIELD');
      }
      const child=v[key];
      if(child!==null&&typeof child==='object')stack.push(child);
    }
  }
}
// Called only with captured, CRC-verified bytes from the same ZIP snapshot.
export function inspectCloudSaveManifest(payloads,parseJson,{includePresentation=false}={}){
  const m=parseJson(payloads.get('cloud.json'),CLOUD_SAVE_LIMITS.manifest,'CLOUD_MANIFEST_LIMIT');
  exact(m,['schema','version','campaignId','baseRevisionId','gameVersion','dependency'],'INVALID_CLOUD_MANIFEST');
  check(m.schema==='erafield-cloud-save/1'&&m.version===1,'UNSUPPORTED_CLOUD_SCHEMA');
  check(uuid(m.campaignId)&&(m.baseRevisionId===null||uuid(m.baseRevisionId))&&text(m.gameVersion,128),'INVALID_CLOUD_IDENTITY');
  // Only Workshop pins in this first prototype. Embedded and built-in maps
  // require explicit independent dependency contracts, not legacy resolution.
  exact(m.dependency,['kind','scenarioId','scenarioVersionId'],'INVALID_CLOUD_DEPENDENCY');
  check(m.dependency.kind==='workshop'&&uuid(m.dependency.scenarioId)&&uuid(m.dependency.scenarioVersionId),'INVALID_CLOUD_DEPENDENCY');
  const g=parseJson(payloads.get('game.json'),CLOUD_SAVE_LIMITS.game,'CLOUD_GAME_LIMIT');
  check(g?.scenarioRef?.scenarioId===m.dependency.scenarioId,'INVALID_CLOUD_SCENARIO_REF');
  const presentation=inspectGamePayload(g,null,includePresentation);
  let snapshotCount=0;
  if(payloads.has('snapshots.json')){
    const snapshots=parseJson(payloads.get('snapshots.json'),CLOUD_SAVE_LIMITS.snapshots,'CLOUD_SNAPSHOT_LIMIT');
    check(Array.isArray(snapshots)&&snapshots.every(object),'INVALID_CLOUD_SNAPSHOTS');
    checkCredentialFields(snapshots);snapshotCount=snapshots.length;
  }
  return Object.freeze({status:'partial',saveSchemaVersion:1,campaignId:m.campaignId,baseRevisionId:m.baseRevisionId,...(includePresentation?{presentation}:{}),
    gameVersion:m.gameVersion,dependency:Object.freeze({...m.dependency}),snapshotCount,
    diagnosticEntriesExcluded:true,knownCredentialFieldCheck:true,credentialExclusionVerified:false,
    nativeImportVerified:false,dependencyAuthorizationVerified:false});
}

// Compare a trusted inspection result with a server-loaded immutable reservation.
// This is an integrity/metadata check, not proof of auth, credential exclusion,
// playable state, dependency access or real stored object existence.
export function assertCloudReservationMatches(receipt,reservation){
  const s=receipt?.structure,d=s?.dependency;
  check(s?.status==='partial'&&s.saveSchemaVersion===reservation?.saveSchemaVersion&&
    s.campaignId===reservation.campaignId&&s.baseRevisionId===reservation.baseRevisionId&&
    s.gameVersion===reservation.gameVersion&&d?.kind===reservation.dependencyKind&&
    d.scenarioId===reservation.scenarioId&&d.scenarioVersionId===reservation.scenarioVersionId&&
    receipt.bytes===reservation.saveBytes&&receipt.sha256===reservation.saveSha256,'CLOUD_RESERVATION_MISMATCH');
  return true;
}

// Portable saves carry a private snapshot of the exact native scenario.
// This does not grant Workshop publication or installation provenance.
export function inspectPortableManifest(payloads,parseJson,parseScenario) {
  const m=parseJson(payloads.get('cloud.json'),65536);
  exact(m,['schema','campaignId','baseRevisionId','gameVersion'],'INVALID_CLOUD_MANIFEST');
  check(m.schema==='erafield-portable-save/1'&&uuid(m.campaignId)&&
    (m.baseRevisionId===null||uuid(m.baseRevisionId))&&text(m.gameVersion,128),'INVALID_CLOUD_IDENTITY');
  const scenario=parseScenario(payloads.get('scenario.json'));
  check(scenario.schema==='open-historia-scenario-bundle/2'&&scenario.mode==='full'&&
    object(scenario.scenario)&&text(scenario.scenario.id,256)&&text(scenario.scenario.name,512)&&
    object(scenario.data)&&required.every(k=>object(scenario.data[k])||Array.isArray(scenario.data[k]))&&
    object(scenario.assets)&&Object.values(scenario.assets).every(x=>!x||!['file','reference'].includes(x.mode)),
    'INVALID_CLOUD_SCENARIO');
  check(scenario.cloudNotice===undefined||typeof scenario.cloudNotice==='string'&&
    Buffer.byteLength(scenario.cloudNotice)<=65536,'INVALID_CLOUD_NOTICE');
  checkCredentialFields(scenario);
  const bundle=parseJson(payloads.get('game.json'),CLOUD_SAVE_LIMITS.game);
  check(bundle.scenarioRef?.scenarioId===scenario.scenario.id&&bundle.scenarioRef.scenarioName===scenario.scenario.name,
    'INVALID_CLOUD_SCENARIO_REF');
  const snapshots=parseJson(payloads.get('snapshots.json'),CLOUD_SAVE_LIMITS.snapshots);
  check(Array.isArray(snapshots)&&snapshots.length<=64,'INVALID_CLOUD_SNAPSHOTS');
  const presentation=inspectGamePayload(bundle,snapshots);
  return {manifest:m,bundle,scenario,snapshots,presentation};
}

function inspectGamePayload(g,snapshots,includePresentation=true) {
  exact(g,['schema','game','data','scenarioRef','exportedAt'],'INVALID_CLOUD_GAME_FIELDS');
  check(g.schema==='open-historia-game-bundle/1','UNSUPPORTED_NATIVE_GAME_SCHEMA');
  check(text(g.exportedAt,128),'INVALID_CLOUD_GAME_FIELDS');
  exact(g.game,metaKeys,'INVALID_CLOUD_GAME_META');
  check(text(g.game.name,512)&&object(g.game.features),'INVALID_CLOUD_GAME_META');
  for(const k of metaKeys)if(k!=='features'&&k!=='name')check(typeof g.game[k]==='string'&&g.game[k].length<=16_384,'INVALID_CLOUD_GAME_META');
  check(object(g.data)&&required.every(k=>own(g.data,k))&&Object.keys(g.data).every(k=>required.includes(k)||optional.includes(k)),'INVALID_CLOUD_GAME_DATA');
  for(const k of Object.keys(g.data))check(g.data[k]!==null&&typeof g.data[k]==='object','INVALID_CLOUD_GAME_DATA');
  // A new cloud-specific projection, not the native legacy scenarioRef. The
  // client must rebuild local runtime reference after resolving the exact pin.
  exact(g.scenarioRef,['scenarioId','scenarioName'],'INVALID_CLOUD_SCENARIO_REF');
  check(text(g.scenarioRef.scenarioName,512),'INVALID_CLOUD_SCENARIO_REF');
  checkCredentialFields(g);
  if(snapshots!==null) {
    check(snapshots.every(object),'INVALID_CLOUD_SNAPSHOTS');
    checkCredentialFields(snapshots);
  }
  // Display only; never additional authority, never include description/chat/events.
  // Omit unsafe or malformed optional values instead of changing package eligibility.
  const label=(v,max)=>typeof v==='string'&&v.trim()&&[...v].length<=max&&![...v].some(c=>{const n=c.codePointAt(0);return n<32||n>=127&&n<=159||n>=0xd800&&n<=0xdfff||n===0xfffd||n>=0x202a&&n<=0x202e||n>=0x2066&&n<=0x2069;})?v:null;
  const presentation=includePresentation?Object.freeze({name:label(g.game.name,512),scenarioName:label(g.scenarioRef.scenarioName,512),gameDate:label(g.data.game.gameDate,64),round:Number.isSafeInteger(g.data.game.round)&&g.data.game.round>=1?g.data.game.round:null}):null;
  return presentation;
}
