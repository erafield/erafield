/*! erafield - scope-bound native institution confirmation. */
// Confirmation is advisory. Only the exact live workspace and campaign generation
// that offered the question may proceed to the native mutation.
export async function confirmInstitutionCommand({scope,readScope,gameId,gameUrl,readCampaign,question,confirm,commit}) {
  const current=()=>{
    const campaign=readCampaign();
    return Boolean(scope&&gameId&&readScope()===scope&&campaign.gameId===gameId&&campaign.gameUrl===gameUrl);
  };
  if(!current())return null;
  if(question&&!(await confirm(question)))return null;
  if(!current())return null;
  return commit();
}
