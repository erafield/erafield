// Trusted Community controller results describe local commits, not remote
// acceptance alone. Refresh the actual native catalogue; never insert a row
// from a receipt or change the active campaign/scenario.
export function observeCommunityLocalImports(controller, refresh) {
  let lastId = null;
  let disposed = false;
  const observe = () => {
    const result = controller.getSnapshot().result;
    if (disposed || !result || !["install", "restore"].includes(result.kind) ||
        !["complete", "partial"].includes(result.status) || !result.localId ||
        result.localId === lastId) return;
    lastId = result.localId;
    // The existing native refresh records its own read failure. A partial
    // registry write is still a committed local copy and must be discoverable.
    void Promise.resolve().then(() => !disposed && refresh()).catch(() => {});
  };
  const unsubscribe = controller.subscribe(observe);
  observe();
  return () => { disposed = true; unsubscribe(); };
}

// Production native import result is a signal to re-read the real local
// catalogue, never a renderer-authored record or an implicit activation.
// Even an uncertain native commit can have succeeded; refresh without retry.
export async function refreshNativeCommunityImport(kind,result,refresh){
  if(!["install","restore"].includes(kind)||typeof refresh!=="function")return "not_needed";
  const expected=kind==="install"?"installed":"restored";
  if(![expected,"outcome_unknown"].includes(result?.phase))return "not_needed";
  try{await refresh();return "refreshed";}catch{return "read_failed";}
}
