/*! erafield - generation-bound statistics publication. */
export const statsPublicationScope=(gameId,gameUrl,game,generation)=>{
 const revision=game?.playerControl?.revision??0;
 return gameId&&gameUrl&&game?.country&&Number.isSafeInteger(generation)&&generation>=0&&Number.isSafeInteger(revision)&&revision>=0?{gameId,gameUrl,country:game.country,revision,generation}:null;
};
export const sameStatsPublicationScope=(a,b)=>Boolean(a&&b&&a.gameId===b.gameId&&a.gameUrl===b.gameUrl&&a.country===b.country&&a.revision===b.revision&&a.generation===b.generation);
