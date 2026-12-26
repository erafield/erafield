// Independent erafield Community capability contract. A renderer may never
// enable a service merely by changing local settings, a URL or build flags.
export const COMMUNITY_ROOT = "/api/erafield/community";
export const COMMUNITY_CAPABILITY_PATH = COMMUNITY_ROOT + "/capabilities";
export const COMMUNITY_SCHEMA = "erafield-community-capabilities/1";
export const COMMUNITY_OPERATIONS = Object.freeze(["workshopBrowse","workshopInstall","workshopPublish","cloudList","cloudRestore","cloudUpload","cloudResolve"]);
export const CLOSED_COMMUNITY = Object.freeze({
  schema: COMMUNITY_SCHEMA,
  mode: "unavailable",
  reason: "SERVICE_NOT_CONFIGURED",
  operations: Object.freeze(Object.fromEntries(COMMUNITY_OPERATIONS.map(key => [key,false]))),
  productionReady: false,
});
const exact = (v,keys) => v && typeof v === "object" && !Array.isArray(v)
  && Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v,k));
export function parseClosedCommunityCapability(value) {
  // Normal desktop and web builds only understand the closed service contract.
  // Synthetic QA availability is never a runtime entitlement.
  return exact(value,["schema","mode","reason","operations","productionReady"])
    && value.schema === COMMUNITY_SCHEMA && value.mode === "unavailable"
    && value.reason === CLOSED_COMMUNITY.reason && value.productionReady === false
    && exact(value.operations,COMMUNITY_OPERATIONS)
    && COMMUNITY_OPERATIONS.every(key => value.operations[key] === false)
    ? CLOSED_COMMUNITY : null;
}
export function closedCommunityReply(method,path,query="") {
  if (path === "/capabilities" && !query) {
    if (method === "GET") return {status:200,body:CLOSED_COMMUNITY};
    return {status:405,body:{error:{code:"METHOD_NOT_ALLOWED"}},allow:"GET"};
  }
  return {status:503,body:{error:{code:"COMMUNITY_UNAVAILABLE"}}};
}
