// Private flag registry presentation. No new flag storage or write path.
import { GAME_FLAG_LIMIT, gameFlagChoices } from "./gameFlagChoices.js";
import { assertActorStamp } from "../../../server/runtimeActorTransition.js";
export function flagRegistryPage(flags,query,sort,page){
  const found=gameFlagChoices(flags,query);
  const choices=sort==="name" ? [...found.choices].sort((a,b)=>a.label.localeCompare(b.label)) : found.choices;
  const pages=Math.max(1,Math.ceil(choices.length/GAME_FLAG_LIMIT));
  const index=Math.max(0,Math.min(pages-1,Number.isSafeInteger(page)?page:0));
  return {stored:found.stored,count:choices.length,pages,index,choices:choices.slice(index*GAME_FLAG_LIMIT,(index+1)*GAME_FLAG_LIMIT)};
}
export function assertFlagRegistryTarget({captured,gameId,flagsUrl,targetKey,game,sessionCurrent,busy,visible}){
  if(!captured||!visible||busy||!sessionCurrent||gameId!==captured.gameId||flagsUrl!==captured.flagsUrl||targetKey!==captured.targetKey)
    throw new Error("Flag selection is no longer current. Reopen the Flag Registry.");
  assertActorStamp(captured.actor,game);
}
