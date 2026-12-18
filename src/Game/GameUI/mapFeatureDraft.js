/*! erafield | Map Feature Editor drafts. AGPL-3.0-or-later. */
import {MARKER_STATUSES} from "../../runtime/gameState.js";
import {cityFeatureName} from "../../runtime/cityFeatures.js";
import {isGameDate} from "../../runtime/gameDates.js";
import {markerFamilyOf,normalizeMarkerFamily} from "../../runtime/markerFamily.js";
import {mapAdminCoordinates,assertMapAdminMarker,markerNameReserved,citySelection,resolveScenarioCity,
    assertCityNameAvailable,cityProminenceTier,cityPopulationDraft,prepareScenarioCityEdit} from "./worldwrightMapAdmin.js";
import {GM_MAP_FEATURE_KINDS} from "./mapFeatureKinds.js";

const check=(ok,message)=>{if(!ok)throw Error(message);};
const clean=x=>String(x??"").trim();
const fold=x=>clean(x).toLowerCase();
export const cityName=f=>cityFeatureName(f.properties??{});
export const positionOf=f=>({lng:f.geometry?.coordinates?.[0],lat:f.geometry?.coordinates?.[1]});
export function pageOf(rows,page,size=12){
    const count=Math.max(1,Math.ceil(rows.length/size)),index=Math.min(count-1,Math.max(0,page)),start=index*size;
    return {index,count,start,rows:rows.slice(start,start+size)};
}
export function mapMatch(data,hit){
    check(hit,"Click a feature symbol or a scenario city on the map.");
    if(hit.source==="marker"){
        const marker=data.markers.find(m=>m.id===hit.id);
        return {city:false,item:assertMapAdminMarker(data.markers,marker)};
    }
    check(hit.source==="city"&&data.customCities,"Default cities are read-only. Add a world feature instead.");
    const found=data.cities.filter(f=>{
        if(cityName(f)!==hit.baseCity)return false;
        const {lng,lat}=positionOf(f);
        // Rendered tiles quantize points. Never resolve an ambiguous name by list order.
        return Math.abs(lng-hit.lng)<.025&&Math.abs(lat-hit.lat)<.025;
    });
    check(found.length===1,"City could not be identified uniquely. Select it from the list.");
    return {city:true,item:found[0]};
}
export function featureFields(item,city,world,date){
    if(city){
        const loadedPopulation=cityPopulationDraft(item,world,date);
        return {name:cityName(item),...positionOf(item),type:"city",tier:String(cityProminenceTier(item)),population:loadedPopulation.value,loadedPopulation};
    }
    const known=GM_MAP_FEATURE_KINDS.some(k=>k.id===item.kind&&k.id!=="other");
    return {name:item.name,type:known?item.kind:"other",customKind:known?"":item.kind,family:markerFamilyOf(item),
        ownerCode:item.ownerCode??"",status:item.status,note:item.note??"",foundedAt:item.foundedAt??"",lng:item.lng,lat:item.lat};
}
export function markerDraftOps(data,original,fields){
    const name=clean(fields.name),kind=fold(fields.type==="other"?fields.customKind:fields.type);
    check(name&&kind,"Enter a name and a type for the feature.");
    if(original)assertMapAdminMarker(data.markers,original);
    check(!markerNameReserved(data.markers,name,original?.id),"That feature name or alias is already in use.");
    check(MARKER_STATUSES.includes(fields.status),"Choose a valid status.");
    const foundedAt=clean(fields.foundedAt),family=normalizeMarkerFamily(fields.family);
    check(!foundedAt||foundedAt===original?.foundedAt||isGameDate(foundedAt),"Enter a valid established date.");
    check(family,"Choose a map symbol.");
    const values={name,kind,family,ownerCode:clean(fields.ownerCode),status:fields.status,note:clean(fields.note),foundedAt,...mapAdminCoordinates(fields.lng,fields.lat)};
    if(!original)return [{op:"build",marker:values}];
    const ops=[],changes={};
    if(name!==original.name)ops.push({op:"rename",markerId:original.id,name:original.name,newName:name});
    for(const k of ["kind","ownerCode","status","note","foundedAt"])if(values[k]!==original[k])changes[k]=values[k];
    if(family!==markerFamilyOf(original)||changes.kind)changes.family=family;
    if(original.lng!==values.lng||original.lat!==values.lat)Object.assign(changes,{lng:values.lng,lat:values.lat});
    if(Object.keys(changes).length)ops.push({op:"update",markerId:original.id,name,...changes});
    check(ops.length,"No writable changes were found.");
    return ops;
}
export function bulkMarkerOps(markers,selected,status,owner){
    check(selected.length&&new Set(selected.map(m=>m.id)).size===selected.length,"Choose distinct features.");
    check(!status||MARKER_STATUSES.includes(status),"Choose a valid status.");
    const ops=[];
    for(const m of selected){
        assertMapAdminMarker(markers,m);
        const patch={};
        if(status&&status!==m.status)patch.status=status;
        if(owner!==null&&owner!==m.ownerCode)patch.ownerCode=owner;
        if(Object.keys(patch).length)ops.push({op:"update",markerId:m.id,name:m.name,...patch});
    }
    check(ops.length,"Choose a different country or status.");
    return ops;
}
export function planCityChange({action,original,fields,data},collection,world,game){
    if(action==="clear"){
        check(data.customCities&&data.cities.length&&JSON.stringify(data.collection)===JSON.stringify(collection),"The scenario city registry changed. Reload before clearing it.");
        return {collection:{...collection,features:[]},summary:"Cleared the scenario city layer by hand."};
    }
    if(action==="delete"){
        const {index}=resolveScenarioCity(collection.features,citySelection(original));
        return {collection:{...collection,features:collection.features.filter((_,i)=>i!==index)},summary:"Removed the scenario city "+cityName(original)+" by hand."};
    }
    const coords=mapAdminCoordinates(fields.lng,fields.lat,{allowOrigin:true});
    const name=clean(fields.name);
    check(name,"Give the city a name.");
    if(original){
        const old=positionOf(original);
        const plan=prepareScenarioCityEdit({collection,world,selection:citySelection(original),fields,
            coords:old.lng===coords.lng&&old.lat===coords.lat?null:coords,date:game.gameDate,loadedPopulation:fields.loadedPopulation});
        return {...plan,populationFeature:original,summary:"Edited the scenario city "+name+" by hand."};
    }
    const tier=Number(fields.tier),typed=clean(fields.population),population=Number(typed);
    check(Number.isInteger(tier)&&tier>=1&&tier<=4,"Choose a valid prominence.");
    check(!typed||(Number.isSafeInteger(population)&&population>=0),"Enter a nonnegative whole population.");
    assertCityNameAvailable(collection.features,name);
    const feature={type:"Feature",geometry:{type:"Point",coordinates:[coords.lng,coords.lat]},properties:{city:name,name,tier,capital:tier===4?"primary":"",...(typed?{population}:{})}};
    return {collection:{...collection,features:[...collection.features,feature]},summary:"Added the scenario city "+name+" by hand."};
}