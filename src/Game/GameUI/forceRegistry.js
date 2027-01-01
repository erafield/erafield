/*! erafield Force Manager registry projection and sparse repair draft. AGPL-3.0-or-later. */
import { UNIT_TYPES, mayFieldUnitType } from "../../runtime/unitTypes.js";

export const OWN_TYPE = "own:";
export const FORCE_ROW_LIMIT = 80;
const fold = value => String(value ?? "").trim().toLowerCase();
export const formationTypeKey = unit => unit.unitType ? OWN_TYPE + unit.unitType : unit.type;

export function projectForceRegistry(groups, filters, labels, limit=FORCE_ROW_LIMIT) {
    const query=fold(filters.query);
    const matches=unit => (!filters.owner || labels.ownerKey(unit)===filters.owner)
        && (!filters.type || formationTypeKey(unit)===filters.type || unit.type===filters.type)
        && (!filters.status || unit.status===filters.status)
        && (!query || [unit.id,unit.name,unit.ownerCode,labels.owner(unit),unit.type,unit.unitType,
            labels.kind(unit),unit.status,unit.posture,labels.activity(unit),unit.composition,unit.note]
            .some(value=>fold(value).includes(query)));
    const my=filters.ownership==="other" ? [] : groups.myUnits.filter(matches);
    const other=filters.ownership==="own" ? [] : groups.otherUnits.filter(matches);
    return {myRows:my.slice(0,limit),otherRows:other.slice(0,limit),
        myCount:my.length,otherCount:other.length,total:groups.myUnits.length+groups.otherUnits.length};
}
export function forceOwners(groups, labels) {
    const seen=new Map();
    for(const unit of [...groups.myUnits,...groups.otherUnits]){
        const key=labels.ownerKey(unit);
        if(key&&!seen.has(key))seen.set(key,labels.owner(unit)||unit.ownerCode);
    }
    return [...seen].map(([key,label])=>({key,label})).sort((a,b)=>a.label.localeCompare(b.label)||a.key.localeCompare(b.key));
}
export function formationDraft(unit) {
    return {name:unit.name??"",type:formationTypeKey(unit),strength:String(unit.strength??""),status:unit.status??"",note:unit.note??"",composition:unit.composition??"",posture:unit.posture??""};
}
export const formationDraftDirty = (unit,draft) => JSON.stringify(formationDraft(unit))!==JSON.stringify(draft);
export function formationTypeChoices(unit,types,allowed,ownerCode=unit.ownerCode,native=false) {
    const current=formationTypeKey(unit);
    const permits=base => (!native || base===unit.type || ![base,unit.type].some(type=>type==="air"||type==="naval"))
        && (allowed===null || !Array.isArray(allowed) || allowed.includes(base));
    return {
        base:UNIT_TYPES.filter(base=>permits(base)||current===base),
        custom:types.filter(type=>type.id===unit.unitType || (permits(type.base)&&mayFieldUnitType(type,ownerCode))),
    };
}
export function prepareFormationRepair(unit,draft,types,allowed,statuses,ownerCode=unit.ownerCode,{cancelOrder=false}={}) {
    const patch={};
    const name=String(draft.name??"").trim(), note=String(draft.note??"").trim();
    if(!name)throw new Error("Give the formation a name.");
    const typed=String(draft.strength??"").trim(), strength=Number(typed);
    if(!typed || !Number.isInteger(strength)||strength<0||strength>100)throw new Error("Enter a whole strength percentage from 0 to 100.");
    if(!statuses.includes(draft.status) || (draft.status==="pending" && unit.status!=="pending"))throw new Error("Choose a valid formation status.");
    if(name!==unit.name)patch.name=name;
    if(draft.composition!==undefined&&draft.composition.trim()!==(unit.composition??""))patch.composition=draft.composition.trim();
    if(draft.posture!==undefined&&draft.posture!==(unit.posture??""))patch.posture=draft.posture;
    if(note!==(unit.note??""))patch.note=note;
    if(strength!==unit.strength)patch.strength=strength;
    if(draft.status!==unit.status)patch.status=draft.status;
    if(draft.type!==formationTypeKey(unit)){
        const choices=formationTypeChoices(unit,types,allowed,ownerCode);
        if(String(draft.type).startsWith(OWN_TYPE)){
            const custom=choices.custom.find(row=>OWN_TYPE+row.id===draft.type);
            if(!custom)throw new Error("This scenario does not allow that kind of unit.");
            patch.type=custom.base;patch.unitType=custom.id;
        }else{
            if(!choices.base.includes(draft.type))throw new Error("This scenario does not allow that kind of unit.");
            patch.type=draft.type;patch.unitType="";
        }
    }
    if(draft.details&&Object.keys(draft.details).length)patch.details=draft.details;
    if(!Object.keys(patch).length&&!cancelOrder)throw new Error("No writable changes were found.");
    return patch;
}
