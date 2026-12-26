// Player-facing version identity, separate from updater and compatibility IDs.
// Only the compiler supplies this metadata; never infer a release from storage,
// a URL, a provider response or the platform's update counter.
const number = "(?:0|[1-9][0-9]*)";
const pattern = new RegExp("^("+number+")\\.("+number+")\\.("+number+")(?:-(alpha|beta|rc)\\.("+number+"))?$");
const commit = v => typeof v === "string" && /^[a-f0-9]{40}$/.test(v);

// Numeric releases use the channel declared by the build. Version-only callers
// retain the historical stable default for reading older data and comparing numbers.
export function parseGameVersion(value, channel) {
  if (typeof value !== "string" || value.length > 64) return null;
  const m = pattern.exec(value);
  if (!m || (m[4] && m[4] !== "alpha" && m[5] === "0")) return null;
  if (channel === undefined) channel = m[4] ? "beta" : "stable";
  if ((channel !== "beta" && channel !== "stable") || (m[4] && channel !== "beta")) return null;
  const stage = !m[4] ? channel : m[4] === "alpha" && m[5] === "0" ? "development" : m[4];
  return Object.freeze({gameVersion:value, channel, stage});
}

export function normalizeGameBuildIdentity(value) {
  const v = parseGameVersion(value?.gameVersion, value?.channel);
  if (!v || value.schemaVersion !== 1 || value.channel !== v.channel || value.stage !== v.stage ||
      !["desktop","web"].includes(value.platform) || typeof value.build !== "string" ||
      !/^[1-9][0-9]{0,19}$/.test(value.build)) return null;
  const state = value.sourceState;
  if (state === "clean" ? !commit(value.sourceCommit) || value.baseCommit !== value.sourceCommit :
      state === "modified" ? value.sourceCommit !== null || !commit(value.baseCommit) :
      state === "unknown" ? value.sourceCommit !== null || value.baseCommit !== null : true) return null;
  return Object.freeze({schemaVersion:1,...v,platform:value.platform,build:value.build,
    sourceState:state,sourceCommit:value.sourceCommit,baseCommit:value.baseCommit});
}

export const GAME_BUILD = normalizeGameBuildIdentity(
  typeof import.meta.env === "undefined" ? null : import.meta.env.VITE_ERAFIELD_BUILD_IDENTITY
);

export function gameBuildDiagnostic(identity = GAME_BUILD) {
  const clean = normalizeGameBuildIdentity(identity);
  return clean ? JSON.stringify(clean,null,2) : "";
}
const stableBrand = Object.freeze({channel:"stable",name:"erafield",logoPath:"logo.png",largeLogoPath:"logo.png"});
const betaBrand = Object.freeze({channel:"beta",name:"erafield Beta",logoPath:"branding/beta/erafield-beta-compact-256.png",largeLogoPath:"branding/beta/erafield-beta-label-512.png"});
export function gameBrandForVersion(version, channel) {
  return parseGameVersion(version, channel)?.channel === "beta" ? betaBrand : stableBrand;
}
export function gameBrandForIdentity(identity = GAME_BUILD) {
  return normalizeGameBuildIdentity(identity)?.channel === "beta" ? betaBrand : stableBrand;
}
const brand = gameBrandForIdentity();
const brandBase = typeof import.meta.env === "undefined" ? "/" : import.meta.env.BASE_URL || "/";
export const GAME_BRAND = Object.freeze({...brand,logoUrl:brandBase+brand.logoPath,largeLogoUrl:brandBase+brand.largeLogoPath});

// Loading is a functional state, not a release-channel identifier.
export const GAME_LOADING_LOGO_URL = brandBase + stableBrand.logoPath;

export function versionOrder(a,b){
 const parse=v=>{const x=parseGameVersion(v);if(!x)throw Error("Invalid game version");const [num,pre]=v.split("-"),[major,minor,patch]=num.split(".").map(BigInt),[stage,seq]=pre?pre.split("."):["stable","0"];return [major,minor,patch,BigInt(["alpha","beta","rc","stable"].indexOf(stage)),BigInt(seq)];};
 const x=parse(a),y=parse(b);
 for(let i=0;i<x.length;i++){if(x[i]>y[i])return 1;if(x[i]<y[i])return -1;}return 0;
}
