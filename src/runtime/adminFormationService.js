/*! erafield campaign-fenced administrative formation review and apply. AGPL-3.0-or-later. */
import { formationNeedsMap,prepareFormationChanges } from "./formationChanges.js";
import { PRIVATE_BUILD } from "./privateBuild.js";
import { JSON_URLS,readJson } from "./assets.js";
import { getLibraryState } from "./library.js";
import { readGameData,readWorldState,mutateWorldState } from "./gameState.js";
import { playerWriteOptions } from "./playerControlActions.js";
import { assertActorStamp } from "../../server/runtimeActorTransition.js";
import { isSharedMultiplayerSession } from "../multiplayer/client/sharedGameBridge.js";
import { isSimulationBusy,beginSimulation,endSimulation } from "../Game/AI/simulationStatus.js";
import { unitAdminContextKey,unitAdminReadOnly } from "../Game/Map/unitsController.js";
import { unseenEvents } from "./unseenEvents.js";
import { activeWars } from "./gameFeatures.js";
import { adminFormationMap,adminFormationOwners,adminFormationTypes,prepareAdminFormation } from "./adminFormation.js";

const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const stale=()=>new Error("The formation review context changed. Reload and review again.");

export function createAdminFormationService({
  allowed=()=>PRIVATE_BUILD,shared=isSharedMultiplayerSession,readOnly=unitAdminReadOnly,
  viewKey=unitAdminContextKey,busy=isSimulationBusy,begin=beginSimulation,end=endSimulation,
  library=getLibraryState,endpoints=JSON_URLS,gameRead=readGameData,worldRead=readWorldState,
  actionsRead=url=>readJson(url,{force:true}),
  mapRead=url=>readJson(url,{force:true,cache:false}),mutate=mutateWorldState,
  unseen=world=>unseenEvents.unseenFor(world),wars=activeWars,
  makeId=()=>"unit-admin-"+globalThis.crypto.randomUUID(),now=()=>new Date().toISOString(),
}={}) {
  const assertAdmitted=()=>{
    if(!allowed()||shared()||readOnly())throw new Error("Administrative creation requires a live private single-player formation registry.");
  };
  const assertIdle=()=>{assertAdmitted();if(busy())throw new Error("Finish the current simulation before creating a formation.");};
  const assertContext=async context=>{
    assertAdmitted();
    const check=()=>{
      if(!context?.writeOptions?.expectedGameId||context.writeOptions.expectedGameId!==library()?.activeGameId||
         context.gameUrl!==endpoints.game||context.mapUrl!==endpoints.regionsGeojson||context.view!==viewKey())throw stale();
    };
    check();
    const game=await gameRead({force:true,strict:true});
    check();assertAdmitted();assertActorStamp(context.writeOptions.expectedActor,game);
    return game;
  };
  const assertRevealed=world=>{if(unseen(world).size)throw new Error("Finish revealing the current turn before administrative creation.");};
  const load=async()=>{
    assertIdle();
    const id=library()?.activeGameId,gameUrl=endpoints.game,mapUrl=endpoints.regionsGeojson,view=viewKey();
    if(!id||!gameUrl||!mapUrl)throw stale();
    const game=await gameRead({force:true,strict:true});
    const context={gameUrl,mapUrl,view,writeOptions:playerWriteOptions(game,id)};
    await assertContext(context);
    const [world,geojson]=await Promise.all([worldRead({force:true,strict:true}),mapRead(mapUrl)]);
    const liveGame=await assertContext(context);
    assertIdle();assertRevealed(world);
    const rows=adminFormationMap(geojson,world),owners=adminFormationOwners(world,rows);
    const choices=owners.map(owner=>({owner,...adminFormationTypes(world,owner,wars())}));
    return {context,owners:choices,actor:liveGame.country};
  };
  const review=async(context,draft)=>{
    assertIdle();
    await assertContext(context);
    const input=structuredClone(draft);
    const [world,geojson]=await Promise.all([worldRead({force:true,strict:true}),mapRead(context.mapUrl)]);
    const game=await assertContext(context);
    assertIdle();assertRevealed(world);
    const id=makeId(),at=now();
    const plan=prepareAdminFormation({world,game,rows:adminFormationMap(geojson,world),wars:wars(),draft:input,id,at});
    return {context,draft:input,id,at,unit:plan.unit,position:plan.position,receipt:plan.receipt};
  };
  const apply=async review=>{
    assertIdle();
    if(!review?.context||!review?.unit||review.id!==review.unit.id||review.unit.source!=="admin")throw new Error("Review the exact formation before applying.");
    begin();
    try {
      await assertContext(review.context);
      const saved=await mutate(async world=>{
        assertRevealed(world);
        const geojson=await mapRead(review.context.mapUrl);
        const game=await assertContext(review.context);
        const plan=prepareAdminFormation({world,game,rows:adminFormationMap(geojson,world),wars:wars(),draft:review.draft,id:review.id,at:review.at});
        if(!equal(plan.unit,review.unit)||!equal(plan.position,review.position)||!equal(plan.receipt,review.receipt))throw stale();
        return plan.world;
      },{strictRead:true,...review.context.writeOptions});
      const unit=saved?.units?.find(entry=>entry.id===review.id),receipt=saved?.gmChanges?.find(entry=>entry.id===review.id);
      if(!equal(unit,review.unit)||!equal(receipt,review.receipt))throw new Error("Administrative creation receipt unconfirmed. Reload the registry before retrying.");
      return {unit,receipt};
    }finally{end();}
  };
  const planChange=async(context,draft,world,id,at)=>{
    assertRevealed(world);
    const [actions,geo]=await Promise.all([actionsRead(endpoints.actions),formationNeedsMap(draft)?mapRead(context.mapUrl):null]);
    const game=await assertContext(context);
    const rows=geo?adminFormationMap(geo,world):[];
    return prepareFormationChanges({world,game,actions,rows,wars:wars(),draft,id,at});
  };
  const reviewChange=async(view,input)=>{
    assertIdle();
    const draft=structuredClone(input);
    const campaign=library()?.activeGameId,gameUrl=endpoints.game,mapUrl=endpoints.regionsGeojson;
    if(!view||view!==viewKey()||!campaign||!gameUrl||!mapUrl)throw stale();
    const game=await gameRead({force:true,strict:true});
    const context={view,gameUrl,mapUrl,writeOptions:playerWriteOptions(game,campaign)};
    await assertContext(context);
    const world=await worldRead({force:true,strict:true}),id=makeId(),at=now();
    const {changes,receipt}=await planChange(context,draft,world,id,at);
    assertIdle();
    return {context,draft,id,at,changes,receipt};
  };
  const applyChange=async input=>{
    assertIdle();
    const {context,draft,id,at,changes,receipt}=structuredClone(input);
    if(!context||!changes?.length||!receipt||receipt.id!==id)throw stale();
    begin();
    try{
      await assertContext(context);
      const saved=await mutate(async world=>{
        const plan=await planChange(context,draft,world,id,at);
        if(!equal(plan.changes,changes)||!equal(plan.receipt,receipt))throw stale();
        return plan.world;
      },{strictRead:true,...context.writeOptions});
      if(!saved||!equal(saved.gmChanges.find(c=>c.id===id),receipt)||changes.some(c=>
        !equal(saved.units.filter(u=>u.id===c.before.id),c.after?[c.after]:[])||
        !equal(saved.pendingUnitOrders.filter(o=>o.unitId===c.before.id),c.afterOrder?[c.afterOrder]:[])))
        throw Error("Formation changes unconfirmed. Reload the registry before retrying.");
      return receipt;
    }finally{end();}
  };
  return {load,review,apply,reviewChange,applyChange};
}
const native=createAdminFormationService();
export const loadAdminFormationContext=native.load;
export const reviewAdminFormation=native.review;
export const applyAdminFormation=native.apply;

export const reviewFormationChange=native.reviewChange;
export const applyFormationChange=native.applyChange;
