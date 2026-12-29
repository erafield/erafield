// Independent stable signing authority. No beta key, GitHub token or deployment access.
const issuer = "https://token.actions.githubusercontent.com";
const repository = "erafield/erafield";
const branch = "refs/heads/main";
const workflow = repository + "/.github/workflows/erafield-stable-release.yml@" + branch;
const environment = "erafield-stable-release";
const admission = "80bac51292225a02d144fdeea165bba711d5ee3dddae435f85563e91ca04b6a5";
const compiler = "2dc1461b1a6e95be9c1beceb4b263141b7bb90e704029344a0c2d1a5693d9007";
const sha256 = value => typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
const id = value => typeof value === "string" && /^[1-9]\d{0,19}$/.test(value);
const decode = value => Uint8Array.from(atob(value.replaceAll("-", "+").replaceAll("_", "/")), c => c.charCodeAt(0));
const json = bytes => JSON.parse(new TextDecoder("utf-8", {fatal:true}).decode(bytes));
const maxBytes = 16 * 1024 * 1024;
class Denied extends Error {}
function requireClaim(condition, reason) {
  if (!condition) throw new Denied(reason);
}

// Bind one GitHub assertion to one payload and one signing operation, including
// the web timestamp shared by both compiler identities. Never log the body or JWT.
export function audience({run, actor, build, kind, digest}) {
  requireClaim(id(run) && id(actor) && typeof build === "string" && /^[1-9]\d{12}$/.test(build)
    && (kind === "plan" || kind === "manifest") && sha256(digest), "audience-fields");
  return ["erafield-stable",run,"1",actor,build,kind,digest].join(":");
}

export function checkDocument(doc, sha) {
  const plan = doc?.schema === "erafield-windows-build/1";
  const desktop = plan ? doc.identity : doc?.desktop?.identity;
  const version = desktop?.gameVersion;
  requireClaim(typeof version === "string" && version.length <= 64 &&
    /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version), "version");
  function checkIdentity(x, platform) {
    requireClaim(x?.schemaVersion === 1 && x.gameVersion === version && x.channel === "stable"
      && x.stage === "stable" && x.sourceState === "clean" && x.platform === platform
      && x.sourceCommit === sha && x.baseCommit === sha && typeof x.build === "string"
      && /^[1-9]\d{12}$/.test(x.build) && x.build === desktop.build, "identity");
  }
  checkIdentity(desktop, "desktop");
  if (plan) {
    requireClaim(doc.admissionSha256 === admission && doc.cscSha256 === compiler &&
      /^[a-f0-9]{40}$/.test(doc.sourceTree) && Array.isArray(doc.archiveInventory) &&
      doc.archiveInventory.length > 0 && !Object.hasOwn(doc, "additionalPredecessors"), "foundation");
    const pin = name => doc.image.find(r => r.path === "resources/" + name)?.sha256;
    requireClaim(pin("erafield-connected-admission/admission.json") === admission &&
      sha256(pin("app.asar")) && sha256(doc.evidence?.packagingReviewSha256), "image");
    requireClaim(version === "1.0.0" ? doc.predecessor === null :
      doc.predecessor?.identity?.channel === "stable", "predecessor");
  } else {
    requireClaim(doc.schema === "erafield-release-delivery/3" && doc.channel === "stable"
      && doc.sourceCommit === sha && doc.gameVersion === version, "manifest");
    checkIdentity(doc.web?.identity, "web");
    const rows = doc.web.files;
    requireClaim(Array.isArray(rows) && rows.length <= 20000 &&
      ["index.html","play/index.html","play/assets/erafield-build.json"].every(name =>
        rows.some(r => r.path === name && sha256(r.sha256))), "web");
    function installer(asset, ext) {
      requireClaim(asset?.path === "erafield-stable-" + version + "-setup." + ext &&
        Number.isSafeInteger(asset.bytes) && asset.bytes >= 64 && asset.bytes < 2 ** 31 &&
        sha256(asset.sha256), "installer");
    }
    installer(doc.desktop.installer, "exe");
    for (const [platform,ext] of [["darwin-arm64","command"],["linux-x64","run"]]) {
      const row = doc.desktop.platforms?.[platform];
      requireClaim(sha256(row?.receiptSha256), "native-receipt");
      installer(row.installer, ext);
    }
    const e = doc.evidence;
    requireClaim([e?.runtimeSha256,e?.packagingSha256,e?.geographyRightsSha256,e?.webAcceptanceSha256]
      .every(sha256), "evidence");
    requireClaim(e.windowsPublisher === "unsigned" ?
      !version.startsWith("0.") && !Object.hasOwn(e,"installerSignatureSha256") &&
      e.installerReviewSha256 === e.webAcceptanceSha256 :
      e.windowsPublisher === undefined && !Object.hasOwn(e,"installerReviewSha256") &&
      sha256(e.installerSignatureSha256), "publisher");
  }
  return {kind:plan ? "plan" : "manifest", build:desktop.build};
}

export async function authorize(jwt, bytes, actorList, loadKeys, now = Math.floor(Date.now()/1000)) {
  requireClaim(typeof actorList === "string" && actorList.split(",").every(id), "configuration");
  const parts = jwt.split(".");
  requireClaim(parts.length === 3 && parts.every(s => /^[a-zA-Z0-9_-]+$/.test(s)), "encoding");
  const [header,payload,signature] = parts;
  const h = json(decode(header)), c = json(decode(payload));
  requireClaim(h.alg === "RS256" && typeof h.kid === "string" && h.kid.length > 0 &&
    h.kid.length <= 256 && !h.crit && c.iss === issuer, "issuer");
  requireClaim(c.repository === repository && c.repository_id === "1481630439" &&
    ["public","private"].includes(c.repository_visibility), "repository");
  requireClaim(c.ref === branch && c.ref_type === "branch" && c.event_name === "workflow_dispatch"
    && c.runner_environment === "github-hosted" && c.environment === environment, "dispatch");
  requireClaim(c.workflow_ref === workflow && c.workflow_sha === c.sha && typeof c.sha === "string" &&
    /^[a-f0-9]{40}$/.test(c.sha) && (c.job_workflow_ref === undefined || c.job_workflow_ref === workflow)
    && (c.job_workflow_sha === undefined || c.job_workflow_sha === c.sha), "workflow");
  requireClaim(c.run_attempt === "1" && id(c.run_id) && id(c.actor_id) &&
    actorList.split(",").includes(c.actor_id), "operator");
  requireClaim([c.nbf,c.iat,c.exp].every(Number.isSafeInteger) && c.nbf <= now && c.iat <= now + 10 &&
    c.iat >= now - 600 && c.exp > now && c.exp > c.iat && c.exp - c.iat <= 600, "lifetime");
  const key = (await loadKeys()).find(k => k.kid === h.kid && k.kty === "RSA" && k.use === "sig"
    && (!k.alg || k.alg === "RS256"));
  requireClaim(key, "key");
  const verifier = await crypto.subtle.importKey("jwk", key,
    {name:"RSASSA-PKCS1-v1_5",hash:"SHA-256"},false,["verify"]);
  requireClaim(await crypto.subtle.verify("RSASSA-PKCS1-v1_5",verifier,decode(signature),
    new TextEncoder().encode(header+"."+payload)), "signature");
  const scope = checkDocument(json(bytes),c.sha);
  const digest = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),
    b => b.toString(16).padStart(2,"0")).join("");
  requireClaim(c.aud === audience({run:c.run_id,actor:c.actor_id,...scope,digest}), "audience");
}

async function githubKeys() {
  const res = await fetch(issuer + "/.well-known/jwks",
    {redirect:"manual",cf:{cacheTtl:300,cacheEverything:true}});
  requireClaim(res.status === 200 && !res.redirected, "key-service");
  return (await res.json()).keys;
}

export async function handle(request, env, loadKeys = githubKeys) {
  const headers = {"Cache-Control":"no-store", "X-Content-Type-Options":"nosniff"};
  try {
    const url = new URL(request.url);
    requireClaim(request.method === "POST" && url.protocol === "https:" &&
      url.pathname === "/sign" && !url.search, "route");
    const token = request.headers.get("Authorization")?.match(/^Bearer ([\w.-]{32,16384})$/)?.[1];
    const length = Number(request.headers.get("Content-Length"));
    requireClaim(token && request.headers.get("Content-Type") === "application/json" &&
      Number.isSafeInteger(length) && length > 0 && length <= maxBytes &&
      !request.headers.has("Content-Encoding"), "request");
    const bytes = new Uint8Array(await request.arrayBuffer());
    requireClaim(bytes.byteLength === length, "length");
    await authorize(token,bytes,env.STABLE_ACTOR_IDS,loadKeys);
    const key = await crypto.subtle.importKey("pkcs8",decode(env.STABLE_SIGNING_KEY),"Ed25519",false,["sign"]);
    const signature = await crypto.subtle.sign("Ed25519",key,bytes);
    return new Response(signature,{headers:{...headers,"Content-Type":"application/octet-stream"}});
  } catch (error) {
    console.warn({event:"stable-signing-denied",check:error instanceof Denied ? error.message : "invalid"});
    return new Response("Denied",{status:403,headers});
  }
}
export default {fetch: (request,env) => handle(request,env)};
