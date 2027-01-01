// Supabase associates a matching verified email during OAuth. Only the original
// session's account endpoint can attest to the result. Never adopt the browser
// session, create a game profile, or use an email to select an account here.
const reply=phase=>Object.freeze({phase});
const eligible=s=>s?.phase==="verified"&&s.account?.emailVerified===true&&
  s.account.profileComplete===true&&!!s.account.accountId&&Number.isSafeInteger(s.lifecycleGeneration);

export function beginDiscordLink({account,createOAuth,active}) {
  const initial=account.getLifecycleSnapshot();
  const lifecycle=initial?.lifecycleGeneration,accountId=initial?.account?.accountId;
  let temporary=null,cancelled=false;
  const same=()=>{
    const now=account.getLifecycleSnapshot();
    return eligible(initial)&&eligible(now)&&lifecycle===now.lifecycleGeneration&&accountId===now.account.accountId;
  };
  const current=()=>!cancelled&&active()&&same();
  async function check() {
    const result=await account.readPresentationDetails({force:true});
    const now=account.getLifecycleSnapshot();
    if(!same()||result?.lifecycleGeneration!==now.lifecycleGeneration||
        result.credentialGeneration!==now.credentialGeneration||result.detail?.phase!=="complete"||
        !Array.isArray(result.detail.linkedProviders))return null;
    return result.detail.linkedProviders.includes("discord");
  }
  async function connect(){
    if(!current())return reply("session_changed");
    const linked=await check();
    if(!current())return reply(cancelled?"cancelled":"session_changed");
    if(linked===null)return reply("unavailable");
    if(linked)return reply("linked");
    temporary=createOAuth(current);
    try {
      const auth=await temporary.start("discord");
      if(auth?.phase!=="signed_in_unverified"){
        return reply(["denied","expired","cancelled","revocation_unconfirmed"].includes(auth?.phase)
          ?auth.phase:"outcome_unknown");
      }
      // Even if cancellation, profile change or shutdown raced the exchange,
      // revoke only the short-lived provider session before returning.
      try {
        if((await temporary.signOut())?.phase!=="signed_out")return reply("revocation_unconfirmed");
      } catch {return reply("revocation_unconfirmed");}
    } finally {temporary.dispose();temporary=null;}
    if(!current())return reply("outcome_unknown");
    const after=await check();
    if(!current()||after===null)return reply("outcome_unknown");
    return reply(after?"linked":"not_linked");
  }
  const result=connect().catch(()=>reply("outcome_unknown"));
  return Object.freeze({result,async cancel(){
    cancelled=true;
    try{await temporary?.cancel();}catch{/* final result owns cleanup */}
    return result;
  }});
}
