/* A single bounded, ephemeral presentation receipt. Never owns campaign state. */
let current = null;
const listeners = new Set();

export function campaignPreviewScope(opening, library) {
  const game = library?.activeGame;
  const target = opening?.presentation?.targetGameId ?? opening?.gameId;
  if (!opening || !game?.id || target !== game.id || !game.country || !Number.isFinite(opening.at)) return null;
  return {gameId:game.id,token:String(library.token??""),country:game.country,openingAt:opening.at};
}
export function sameCampaignPreviewScope(a,b) {
  return Boolean(a && b && a.gameId===b.gameId && a.token===b.token && a.country===b.country && a.openingAt===b.openingAt);
}
export function campaignLoadingMetadata({opening,library,entered,liveDate,liveRound}) {
  if (!opening) return {};
  const game = library?.activeGame;
  const scope = campaignPreviewScope(opening,library);
  if (entered && game && (scope || (!game.country && (opening.presentation?.targetGameId ?? opening.gameId) === game.id))) {
    return {gameName:game.name||"",scenarioName:library.runtimeScenario?.name||"",countryName:game.country||"",
      // A new/activated save's catalog date belongs to that exact save. On a
      // same-game map redraw, use the already-held live clock.
      date:opening.presentation ? game.currentDate||"" : liveDate||game.currentDate||"",
      round:opening.presentation ? game.round : liveRound??game.round};
  }
  return opening.presentation?.metadata ?? {};
}
export function getCampaignPreview() { return current; }
export function subscribeCampaignPreview(listener) { listeners.add(listener);return()=>listeners.delete(listener); }
export function publishCampaignPreview(scope, value) {
  current = {scope,value};
  for (const listener of listeners) listener();
}

// A loading-only display transform. The same scale applies to both the
// raster and its projected grid. Capital-centered artwork deliberately fills
// the pane; the unresolved-seat fallback retains the selected silhouette.
export function campaignArtworkFit(map,paneWidth,paneHeight) {
  const {width:w,height:h,frame}=map??{};
  if (![w,h,paneWidth,paneHeight].every(v=>Number.isFinite(v)&&v>0)) return null;
  const contain=Math.min(paneWidth/w,paneHeight/h),cover=Math.max(paneWidth/w,paneHeight/h);
  let scale=contain,fit="contain";
  if(frame?.projection?.kind==="capital-azimuthal")return {fit:"cover",width:w*cover,height:h*cover,scale:cover};
  const b=frame?.projectedBounds;
  if(frame?.projection?.kind==="local-cylindrical"&&b&&
     [b.west,b.east,b.south,b.north,frame.centerX,frame.centerY,frame.sx,frame.sy].every(Number.isFinite)&&
     b.east>=b.west&&b.north>=b.south&&frame.sx>0&&frame.sy>0){
    const halfX=Math.max(Math.abs(b.west-frame.centerX),Math.abs(b.east-frame.centerX))*frame.sx;
    const halfY=Math.max(Math.abs(b.south-frame.centerY),Math.abs(b.north-frame.centerY))*frame.sy;
    // 6% clearance on each side, plus one raster pixel for rounding/blur.
    if((halfX+1)*cover<=paneWidth*.44&&(halfY+1)*cover<=paneHeight*.44){scale=cover;fit="cover";}
  }
  return {fit,width:w*scale,height:h*scale,scale};
}
