export function canRemoveLocal(kind,record,updating) {
  if(!record?.id || !record.canDelete || record.standIn || record.missing)return false;
  if(kind==="games")return true;
  return kind==="scenarios" && !record.gameCount && !updating?.has(record.id);
}

// Each mutation returns a new catalogue. Keep them serial and report only
// failures so retry never touches already deleted items.
export async function removeChosen(records, remove) {
  const seen=new Set(), failures=[];
  for(const record of records) {
    if(seen.has(record.id))continue;
    seen.add(record.id);
    try { await remove(record); }
    catch(error) {failures.push({id:record.id,name:record.name,reason:error?.message || "Unavailable"});}
  }
  return failures;
}

export function scenarioSource(record, reason, post) {
  const origin=record.hubOrigin;
  if(record.id==="default")return "Built-in";
  if(record.workshopRevision)return (record.workshopEdited ? "Edited copy" : "Workshop") + " · " + record.workshopRevision;
  if(origin?.editedAt)return "Edited copy";
  if(reason==="newer")return "Update available";
  if(origin?.release && post?.releaseUrl && post.bundleUrl && origin.bundleUrl===post.bundleUrl && Number(post.id)===Number(origin.postId))return "Latest published copy";
  if(origin)return "Downloaded copy";
  if(record.hubPublished?.length)return "Your publication";
  return "Local copy";
}
