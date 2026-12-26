// These results describe the current renderer session only. Never reuse a
// result across builds or pass one to the installer as proof of integrity.
const results=new Map(), listeners=new Set();
export function subscribeWorkshopChecks(listener){
 listeners.add(listener);
 return ()=>listeners.delete(listener);
}
function fileKey({scenarioId,versionId,sha256,mediaType,packageBytes}){
 return JSON.stringify([scenarioId,versionId,sha256,mediaType,packageBytes]);
}
export function workshopCheck(row){
 return results.get(fileKey(row))??"unchecked";
}
function remember(key,status){
 results.delete(key);
 results.set(key,status);
 if(results.size>128)results.delete(results.keys().next().value);
 for(const listener of listeners)listener();
}
export async function inspectWorkshopFile(api,target){
 const key=fileKey(target);
 const previous=results.get(key);
 if(previous==="checking")return {phase:"busy"};
 remember(key,"checking");
 let phase="check_unavailable";
 try{
  const result=await api.inspect(target);
  if(result?.phase==="file_readable"||result?.phase==="file_rejected")phase=result.phase;
 }catch{/* An interrupted transfer says nothing about the format. */}
 // Losing the connection during a retry does not invalidate a completed check.
 remember(key,phase==="check_unavailable"&&["file_readable","file_rejected"].includes(previous)?previous:phase);
 return {phase};
}
export async function installWorkshopFile(api,target){
 const result=await api.install(target);
 // A replay can refer to an import by an older build without any fresh decode.
 if(result?.phase==="installed"&&result.replayed===false)remember(fileKey(target),"file_readable");
 return result;
}
