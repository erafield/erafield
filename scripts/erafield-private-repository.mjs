// The private build repository may be renamed once. Public source has a different ID.
export const clientRepository="erafield/erafield";
export const repositoryId=1481630439;
export const approvedName=name=>name===clientRepository || name==="erafield/erafield-internal";
export function privateRepository(env=process.env) {
  const name=env.GITHUB_REPOSITORY ?? (env.GITHUB_ACTIONS==="true" ? undefined : clientRepository);
  if(!approvedName(name) || (env.GITHUB_ACTIONS==="true" && env.GITHUB_REPOSITORY_ID!==String(repositoryId)))
    throw Error("Unexpected private release repository");
  return name;
}
