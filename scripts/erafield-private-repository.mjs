// Both public channels require the canonical name and ID. The alias is private only.
export const clientRepository="erafield/erafield";
export const repositoryId=1481630439;
export const approvedName=name=>name===clientRepository || name==="erafield/erafield-internal";
// Bind each API read to the visibility of the original dispatch. A visibility
// change mid-run must stop publication, including after creating a draft.
export function betaRepositoryMatches(info,name,visibility) {
  return info.id===repositoryId && info.full_name===name && info.archived===false && info.fork===false &&
    info.visibility===visibility && (
      (visibility==="private" && info.private===true && approvedName(name)) ||
      (visibility==="public" && info.private===false && name===clientRepository)
    );
}
export function privateRepository(env=process.env) {
  const name=env.GITHUB_REPOSITORY ?? (env.GITHUB_ACTIONS==="true" ? undefined : clientRepository);
  if(!approvedName(name) || (env.GITHUB_ACTIONS==="true" && env.GITHUB_REPOSITORY_ID!==String(repositoryId)))
    throw Error("Unexpected private release repository");
  return name;
}
