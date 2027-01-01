/*! erafield | Reviewed changes to existing formations. AGPL-3.0-or-later. */
import { UNIT_STATUSES, UNIT_POSTURES, normalizeUnitEntry, pruneSatisfiedUnitOrders, enforceUnitVolume, recenterPatrolOrders } from "./gameState.js";
import { adminFormationOwners, adminFormationPosition, adminFormationTypes } from "./adminFormation.js";
import { actorOwnerResolver } from "./playerControlOwnership.js";
import { ownerIdentityKey } from "./ownerNames.js";
import { updateFormationDetails, canSetGroundCondition } from "./adminFormationDetails.js";
import { postingFor, readFrontService } from "./formationRoster.js";
import { recordGmChange } from "./gmChanges.js";

const check=(ok,message)=>{if(!ok)throw Error(message);};
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const fold=s=>String(s??"").trim().replace(/\s+/g," ").toLowerCase();
const strength=n=>Number.isInteger(n)&&n>=0&&n<=100;
const operations=["edit","move","strength","reinforce","transfer","disband"];
const editable=["name","type","unitType","status","strength","composition","posture","note","details"];

export function formationNeedsMap({op,patch,selected}){
    return op==="move"||op==="transfer"||(op==="edit"&&!!patch&&("type" in patch||"unitType" in patch||("details" in patch&&!selected?.[0]?.frontService)));
}

function checkPatch(patch,cancelOrder){
    check(patch&&typeof patch==="object"&&!Array.isArray(patch)&&(Object.keys(patch).length||cancelOrder)&&
        Object.keys(patch).every(k=>editable.includes(k)),"Choose a supported formation edit.");
    for(const field of ["name","composition","note","type","unitType","posture"]){
        if(!Object.hasOwn(patch,field))continue;
        const text=patch[field];
        check(typeof text==="string"&&text===text.trim()&&text.length<=(field==="name"?80:200),"Check the formation text and length.");
    }
    if("name" in patch)check(patch.name&&fold(patch.name)!=="unit","Give the formation a distinct name.");
    if("strength" in patch)check(strength(patch.strength),"Enter a whole strength percentage from 0 to 100.");
    if("posture" in patch)check(patch.posture===""||UNIT_POSTURES.includes(patch.posture),"Unknown posture.");
    if("status" in patch)check(UNIT_STATUSES.includes(patch.status)&&patch.status!=="pending","Unknown or pending status.");
}

export function prepareFormationChanges({world,game,actions,rows,wars,draft,id,at}){
    const {op,selected,patch,owner}=draft;
    check(operations.includes(op)&&id&&at&&!(world.gmChanges??[]).some(c=>c.id===id),"Invalid or already applied formation change.");
    check(Array.isArray(selected)&&selected.length&&selected.every(u=>typeof u?.id==="string"&&u.id.trim()),"Select an existing formation.");
    const ids=new Set(selected.map(u=>u.id));
    check(ids.size===selected.length&&(["strength","reinforce"].includes(op)||ids.size===1),"Check the formation selection.");
    check(Array.isArray(actions),"The player order queue could not be verified.");
    check(!actions.some(a=>(a?.status??"planned")==="planned"&&ids.has(a?.unitRevert?.unitId)),
        "Resolve the queued player order first. It can still undo this formation.");
    if(op==="edit")checkPatch(patch,draft.cancelOrder===true);
    if(op==="strength")check(strength(draft.strength),"Enter a whole strength percentage from 0 to 100.");
    const resolve=actorOwnerResolver(world),key=name=>ownerIdentityKey(resolve(name));
    const units=world.units,initial=world.pendingUnitOrders;
    const changes=[],replacements=new Map();
    let orders=initial;
    for(const previous of selected){
        const matches=units.filter(u=>u.id===previous.id);
        check(matches.length===1&&same(matches[0],previous),"A selected formation changed or disappeared. Reload and review again.");
        const unit=matches[0];
        check(unit.status!=="pending","Resolve the pending deployment first.");
        check(!wars.battlefields || !unit.frontService?.post || op==="disband" || op==="strength" || op==="reinforce" ||
            (op==="edit" && Object.keys(patch).every(k=>["name","note"].includes(k))),"Recall this formation before changing its posting.");
        check(!unit.committedTo,"A battlefield controls this formation. Wait until it is released.");
        check(!wars.battlefields || unit.frontService?.kind!=="wing","Manage this wing in the War Room.");
        const standing=initial.filter(o=>o.unitId===unit.id);
        check(standing.length<=1,"Multiple standing orders reference this formation. Resolve the conflict first.");
        const order=standing[0]??null;
        let next={...unit},position=null;
        if(op==="edit"){
            const {details,...fields}=patch;
            Object.assign(next,fields);
            if(Object.hasOwn(patch,"details")){
                check(wars.battlefields && canSetGroundCondition(unit) && canSetGroundCondition(next),
                    "Choose an available ground formation with War Fronts enabled.");
                if(!next.frontService)next.frontService=postingFor(next,adminFormationPosition(rows,next.lng,next.lat).controller,game.gameDate||game.startDate);
                const service=updateFormationDetails(next,details);
                if(details.personnel && ["admin","scenario"].includes(next.source))next.personnel=details.personnel;
                next.frontService=readFrontService(service,next.type).frontService;
            }
        }
        if (wars.battlefields && next.type!==unit.type && [next.type,unit.type].some(t=>t==="naval" || t==="air"))
            throw new Error("Create a formation in the correct service instead.");
        if(op==="strength"||op==="reinforce")next.strength=op==="strength"?draft.strength:100;
        if(op==="transfer"){
            check(!unit.raisedForWar&&!unit.storyVessel,"A temporary war or story formation cannot change owners.");
            check(adminFormationOwners(world,rows).includes(owner)&&key(owner)!==key(unit.ownerCode),"Choose another eligible country.");
            next.ownerCode=owner;
            next.orderId="";
            next.posture="holding";
            if(next.status==="moving"||next.status==="engaged")next.status="idle";
        }
        if(op==="transfer"||next.name!==unit.name){
            check(!units.some(u=>u.id!==unit.id&&key(u.ownerCode)===key(next.ownerCode)&&fold(u.name)===fold(next.name)),
                "That country already has a formation with this name.");
        }
        if(op==="transfer"||next.type!==unit.type||next.unitType!==unit.unitType){
            const types=adminFormationTypes(world,resolve(next.ownerCode),wars);
            check(types.base.includes(next.type)&&(!next.unitType||types.custom.some(t=>t.id===next.unitType&&t.base===next.type)),
                "This formation type is unavailable to that country.");
            if(next.type!=="air")delete next.airRole;
        }
        if(op==="move"){next.lng=draft.lng;next.lat=draft.lat;}
        if(op==="move"||next.type!==unit.type){
            position=adminFormationPosition(rows,next.lng,next.lat);
            check(next.type==="air"||(next.type==="naval")===(position.medium==="water"),"Choose compatible terrain for this formation.");
            next.regionId=position.regionId;
        }
        if(wars.battlefields && !next.covert && !next.storyVessel && (position || op==="transfer")){
            const holder=position ?? adminFormationPosition(rows,next.lng,next.lat);
            next.frontService=postingFor(next,holder.controller,game.gameDate||game.startDate);
        }
        const cancel=op==="transfer"||op==="disband"||((op==="edit"||op==="move")&&draft.cancelOrder===true);
        if(order&&cancel){
            orders=orders.filter(o=>o.unitId!==unit.id);
            next.orderId="";
            if(next.status==="moving"&&!patch?.status)next.status="idle";
            if(["transit","patrol"].includes(next.posture)&&!Object.hasOwn(patch??{},"posture"))next.posture="holding";
        }else if(order){
            if(op==="move"&&order.kind==="patrol")orders=recenterPatrolOrders(orders,unit.id,next.lng,next.lat);
            if((op==="move"&&order.kind!=="patrol")||(op==="edit"&&
                ["posture","status","type","unitType"].some(field=>Object.hasOwn(patch,field)&&next[field]!==unit[field]))){
                check(draft.keepOrder===true,"Choose whether to retain or cancel the standing order.");
            }
        }
        if(op==="disband")next=null;
        else{
            if(!same(next,unit))next.updatedAt=at;
            const normalized=normalizeUnitEntry(next,0,{stampMissing:false});
            check(normalized&&Object.keys(next).every(k=>(k==="unitType"&&!next[k]&&!normalized[k])||same(normalized[k],next[k])),
                "The formation could not be stored exactly.");
            next=normalized;
        }
        replacements.set(unit.id,next);
        changes.push({before:unit,after:next,order,afterOrder:orders.find(o=>o.unitId===unit.id)??null,position});
    }
    check(changes.some(c=>!same(c.before,c.after)||!same(c.order,c.afterOrder)),"No writable changes were found.");
    const updated={...world,units:units.map(u=>ids.has(u.id)?replacements.get(u.id):u).filter(Boolean),pendingUnitOrders:orders};
    check(same(pruneSatisfiedUnitOrders(updated.units,orders),orders),"The move would complete a standing order. Cancel the order in review first.");
    if(op==="transfer"){
        const capped=enforceUnitVolume(updated,{playerCode:resolve(game.country)});
        check(capped.units.length===updated.units.length&&capped.pendingUnitOrders.length===orders.length,
            "This transfer would exceed formation limits or discard orders.");
    }
    const first=changes[0],label=first.before.name+" ("+first.before.ownerCode+")";
    const summary=op==="transfer"?"Transferred "+label+" to "+owner+".":
        op==="disband"?"Disbanded "+label+".":
        op==="move"?"Relocated "+label+" to "+first.after.lng+", "+first.after.lat+".":
        op==="edit"?"Updated "+label+" ("+[...Object.keys(patch),...(draft.cancelOrder?["cancel order"]:[])].join(", ")+").":
        "Set strength to "+first.after.strength+"% for "+(changes.length===1?label:changes.length+" formations")+".";
    const result=recordGmChange(updated,{id,at,kind:"other",date:game.gameDate,round:game.round,summary});
    const receipt=result.gmChanges.find(c=>c.id===id);
    check(receipt,"The formation change could not be recorded.");
    return {world:result,changes,receipt};
}
