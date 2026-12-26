// Read-only presentation scheduling for the explicitly composed native QA Hub.
// No credentials, writes, retries or production transport are created here.
const action=(method,...args)=>({method,args});
export function nextCommunityRead(state,tab){
 if(state.busy||state.intent||state.result||state.reviewPending)return null;
 if(state.phase==="idle")return action("connect");
 if(state.phase!=="ready")return null;
 if(tab==="workshop"&&state.workshop===null&&!state.workshopError)
  return action("search",state.workshopQuery??{q:"",sort:"new",category:""});
 if(tab==="publish"&&state.publishEnabled&&!state.privateBlocked&&state.reviews===null&&!state.reviewError)
  return action("refreshReviewed");
 if(tab==="bookmarks"&&state.socialEnabled&&!state.privateBlocked&&state.bookmarks===null&&!state.socialError)
  return action("loadBookmarks");
 if(["workshop","bookmarks"].includes(tab)&&!state.privateBlocked&&state.cloud===null&&!state.cloudError)
  return action("refreshCloud");
 return null;
}
export function shouldLoadCommunitySocial(state,row,attempted){
 return !attempted&&state.phase==="ready"&&state.socialEnabled&&!state.privateBlocked&&!state.busy&&!state.intent&&!state.result&&!state.reviewPending&&
  !(state.social?.scenarioId===row.scenarioId&&state.social?.versionId===row.versionId);
}
