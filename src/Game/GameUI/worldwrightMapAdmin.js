/*! erafield Worldwright read-side review and native map administration guards. AGPL-3.0-or-later. */
import { applyEventImpactsToWorld } from "../../runtime/gameState.js";
import { buildOwnerAliasMap, createOwnerResolver, ownerIdentityKey, isDissolvedPolity } from "../../runtime/ownerNames.js";
import { normalizeGroups, normalizeGroupAreas, findGroupKey } from "../../runtime/groups.js";
import { cityFeatureName, isPrimaryCityCapital } from "../../runtime/cityFeatures.js";
import { cityPopulationKey, cityPopulationOverridesByTileName, effectiveCityPopulation, hasPopulationByYear } from "../../runtime/cityPopulation.js";

const clean = value => String(value ?? "").trim();
const fold = value => clean(value).toLowerCase();
const has = (obj, key) => Object.hasOwn(obj ?? {}, key);
const ownerResolver = world => createOwnerResolver(buildOwnerAliasMap(world?.polityOverrides));
const ownerOrBlank = (value, resolve) => fold(value) === "unclaimed" ? "" : resolve(value);

export function mapAdminRegion(world, catalog, id) {
    const matches = (catalog ?? []).filter(row => clean(row?.id) === id);
    if (!id || matches.length !== 1) throw new Error("The selected region is no longer uniquely identifiable. Pick it again.");
    const row = matches[0], resolve = ownerResolver(world);
    const baked = has(row, "bakedOwner") ? row.bakedOwner : row.country || row.countryCode || "";
    const baseOwner = ownerOrBlank(baked, resolve);
    const controller = ownerOrBlank(has(world.regionOwnershipOverrides, id) ? world.regionOwnershipOverrides[id] : baseOwner, resolve);
    const sovereign = ownerOrBlank(has(world.regionSovereigntyOverrides, id) ? world.regionSovereigntyOverrides[id] : controller, resolve);
    const claimants = [...new Set((world.regionClaimants?.[id] ?? []).map(name => ownerOrBlank(name, resolve)).filter(name => name && ownerIdentityKey(name) !== ownerIdentityKey(controller)))];
    const groups = normalizeGroups(world.groups);
    const group = normalizeGroupAreas(world.groupAreas, groups)[id] ?? "";
    return { id, name: clean(row.name) || id, baseGeography: clean(row.country), baseGid0: clean(row.countryCode), baseOwner, controller, sovereign, claimants, group,
        settled: (world.settledRegionClaims ?? []).includes(id), custom: row.custom === true };
}
export const mapAdminRegionKey = view => JSON.stringify(view);
export function mapAdminPolityExists(world, catalog, value) {
    const resolve = ownerResolver(world);
    const wanted = ownerIdentityKey(ownerOrBlank(value, resolve));
    if (!wanted || isDissolvedPolity(world, value)) return false;
    const known = [
        ...Object.keys(world.polityOverrides ?? {}), ...(world.ownerCodes ?? []),
        ...Object.values(world.regionOwnershipOverrides ?? {}), ...Object.values(world.regionSovereigntyOverrides ?? {}),
        ...(catalog ?? []).map(row => has(row,"bakedOwner") ? row.bakedOwner : row.country || row.countryCode),
    ];
    return known.some(name => ownerIdentityKey(ownerOrBlank(name, resolve)) === wanted);
}

// The same event-impact seam as the engine, applied to detached or queued fresh
// world state. The projection deliberately does not pretend to be a full
// territorial-component/accounting diff.
export function prepareRegionImpact({ world, catalog, id, impacts, game, eventId, expectedKey }) {
    const before = mapAdminRegion(world, catalog, id);
    if (expectedKey !== undefined && expectedKey !== mapAdminRegionKey(before))
        throw new Error("The territorial state changed. Pick the region again before editing.");
    const allowed = new Set(["regionControlOps","regionTransfers","regionClaims","groupOps"]);
    if (!impacts || Object.keys(impacts).some(key => !allowed.has(key)) ||
        !Object.values(impacts).some(rows => Array.isArray(rows) && rows.length))
        throw new Error("No supported regional operation was selected.");
    for (const [family, rows] of Object.entries(impacts)) {
        if (!Array.isArray(rows)) throw new Error("Invalid regional operation.");
        for (const op of rows) {
            if (family === "groupOps") {
                if (!["take","release"].includes(op.op) || op.regionIds?.length !== 1 || op.regionIds[0] !== id || !findGroupKey(world.groups, op.name))
                    throw new Error("The selected group or region changed. Pick the region again.");
                continue;
            }
            if (op.regionId !== id) throw new Error("The operation does not belong to the selected region.");
            if (family === "regionControlOps" && !["control","clear_contest"].includes(op.op)) throw new Error("Unsupported regional control operation.");
            const destination = family === "regionTransfers" || (family === "regionControlOps" && op.op === "control") ? op.toCode : family === "regionClaims" && !op.drop ? op.claimantCode : "";
            if (destination && !mapAdminPolityExists(world, catalog, destination)) throw new Error("The selected polity is no longer available.");
            if ((family === "regionTransfers" || (family === "regionControlOps" && op.op === "control")) && !destination)
                throw new Error("Select an existing destination polity.");
        }
    }
    const result = applyEventImpactsToWorld({ world, regionCatalog: catalog, round: game.round, events:[{
        id: eventId, date: game.gameDate, title: "Region Inspector administrative change",
        description: "Structured administrative mutation from the Region Inspector.", importance:"minor", kind:"world", notable:false, playerRelated:false, impacts, source:"manual-admin",
    }] });
    const after = mapAdminRegion(result.world, catalog, id);
    if (mapAdminRegionKey(before) === mapAdminRegionKey(after)) throw new Error("The native operation did not change this region.");
    return { before, after, world: result.world };
}

export function mapAdminCoordinates(lng, lat, { allowOrigin = false } = {}) {
    if (lng == null || lat == null || !clean(lng) || !clean(lat)) throw new Error("The feature needs valid map coordinates.");
    const x = Number(lng), y = Number(lat);
    if (!Number.isFinite(x) || !Number.isFinite(y) || x < -180 || x > 180 || y < -90 || y > 90 || (!allowOrigin && x === 0 && y === 0))
        throw new Error("The feature needs valid map coordinates.");
    return { lng:x, lat:y };
}

// Runtime IDs are authoritative; never fall back to a name when an ID was
// offered. A legacy authored city without an ID is selected by exact content,
// not by the array index that happens to be visible after a refresh.
export const mapAdminMarkerKey = marker => JSON.stringify(marker);
export function assertMapAdminMarker(markers, selected) {
    const matches = (markers ?? []).filter(marker => clean(marker.id) === clean(selected?.id));
    if (!clean(selected?.id) || matches.length !== 1 || mapAdminMarkerKey(matches[0]) !== mapAdminMarkerKey(selected))
        throw new Error("The selected runtime feature changed or disappeared. Reload the registry.");
    return matches[0];
}
export const markerNameReserved = (markers, name, exceptId = "") => (markers ?? []).some(marker =>
    marker.id !== exceptId && [marker.name,...(marker.aliases ?? [])].some(value => fold(value) === fold(name)));
export const cityIdentity = feature => {
    const authoredId = feature?.id ?? feature?.properties?.id;
    return authoredId != null && clean(authoredId) ? "id:" + clean(authoredId) : "legacy:" + JSON.stringify(feature);
};
export const citySelection = feature => ({ identity:cityIdentity(feature), snapshot:JSON.stringify(feature) });
export function resolveScenarioCity(features, selection) {
    const matches = (features ?? []).map((feature,index)=>({feature,index})).filter(({feature})=>cityIdentity(feature) === selection?.identity);
    if (matches.length !== 1 || JSON.stringify(matches[0].feature) !== selection?.snapshot)
        throw new Error("The selected scenario city changed, disappeared, or is ambiguous. Reload the registry.");
    return matches[0];
}
export function readScenarioCityCollection(value) {
    if (!value || value.type !== "FeatureCollection" || !Array.isArray(value.features))
        throw new Error("The scenario city layer could not be read. Nothing was changed.");
    return value;
}
export function assertCityNameAvailable(features, name, exceptIndex = -1) {
    if ((features ?? []).some((feature,index)=>index !== exceptIndex && cityPopulationKey(cityFeatureName(feature.properties)) === cityPopulationKey(name)))
        throw new Error("Another scenario city already has that name.");
}
export function assertCityIdentityEditSafe(world, feature, nextName) {
    const old = cityPopulationKey(cityFeatureName(feature.properties));
    const next = cityPopulationKey(nextName);
    if (old === next) return;
    const references = new Set([old,next].filter(Boolean));
    if (Object.keys(world.cityPopulations ?? {}).some(key=>references.has(cityPopulationKey(key))) ||
        Object.entries(world.cityRenames ?? {}).some(([from,to])=>references.has(cityPopulationKey(from)) || references.has(cityPopulationKey(to))) ||
        Object.values(world.countryStats ?? {}).some(sheet=>[sheet?.capital, sheet?.capitalMap?.current?.baseName].some(value=>references.has(cityPopulationKey(value)))))
        throw new Error("This city name has live population, rename, or capital references. Identity changes require their native owner.");
}

// These are preconditions and postconditions around the existing markerOps
// engine, not another marker writer.
export function prepareMapMarkerImpact({world, catalog, ops, expectedMarkers, removeAll = false, game, eventId}) {
    const before = world.markers ?? [];
    const expected = expectedMarkers ?? [];
    if (!Array.isArray(ops) || !ops.length) throw new Error("No runtime feature operation was selected.");
    if (removeAll && (before.length !== expected.length || ops.length !== expected.length)) throw new Error("The runtime feature registry changed. Reload before clearing it.");
    const affected = new Set();
    const resolve = ownerResolver(world);
    const knownOwner = value => !value || mapAdminPolityExists(world,catalog,value) || isDissolvedPolity(world,value);
    for (const op of ops) {
        if (op.op === "build") {
            if (!clean(op.marker?.name) || markerNameReserved(before,op.marker.name)) throw new Error("That runtime feature name or alias is already in use.");
            mapAdminCoordinates(op.marker.lng,op.marker.lat);
            if (!knownOwner(op.marker.ownerCode)) throw new Error("The selected polity is no longer available.");
            continue;
        }
        if (!["update","rename","remove"].includes(op.op) || !clean(op.markerId)) throw new Error("Runtime feature edits require a stable marker ID.");
        const selected = expected.find(marker=>marker.id === op.markerId);
        assertMapAdminMarker(before,selected);
        affected.add(op.markerId);
        if (op.op === "rename" && (!clean(op.newName) || markerNameReserved(before,op.newName,op.markerId))) throw new Error("That runtime feature name or alias is already in use.");
        if (op.op === "update") {
            if (has(op,"lng") || has(op,"lat")) mapAdminCoordinates(op.lng,op.lat);
            if (has(op,"ownerCode") && !knownOwner(op.ownerCode) && op.ownerCode !== selected.ownerCode) throw new Error("The selected polity is no longer available.");
        }
    }
    const result = applyEventImpactsToWorld({world,round:game.round,regionCatalog:catalog,events:[{
        id:eventId,date:game.gameDate,title:"Map Feature Editor administrative change",description:"Structured administrative mutation from the Map Feature Editor.",
        importance:"minor",kind:"world",notable:false,playerRelated:false,impacts:{markerOps:ops},source:"manual-admin",
    }]});
    const after = result.world.markers ?? [];
    const fail = () => { throw new Error("The native feature operation was not fully accepted. Nothing was saved."); };
    let expectedCount = before.length;
    for (const op of ops) {
        const found = op.markerId ? after.filter(marker=>marker.id===op.markerId) : after.filter(marker=>fold(marker.name)===fold(op.marker?.name));
        if (op.op === "remove") { if (found.length) fail(); expectedCount -= 1; continue; }
        if (found.length !== 1) fail();
        const marker = found[0];
        if (op.op === "build") {
            expectedCount += 1;
            if (before.some(row=>row.id===marker.id)) fail();
        }
        if (op.op === "rename" && marker.name !== clean(op.newName)) fail();
        const requested = op.op === "build" ? op.marker : op.op === "update" ? op : null;
        if (requested) for (const key of ["name","kind","family","ownerCode","status","lng","lat","note","foundedAt"]) {
            if (!has(requested,key) || (key === "name" && op.op === "update")) continue;
            const wanted = key === "ownerCode" ? resolve(requested[key]) : ["kind","family","status"].includes(key) ? fold(requested[key]) : ["lng","lat"].includes(key) ? Number(requested[key]) : clean(requested[key]);
            if ((marker[key] ?? "") !== wanted) fail();
        }
    }
    if (after.length !== expectedCount) fail();
    for (const marker of before) if (!affected.has(marker.id) && !after.some(row=>row.id===marker.id && mapAdminMarkerKey(row)===mapAdminMarkerKey(marker))) fail();
    return result.world;
}

export const cityProminenceTier = feature => {
    const props = feature?.properties ?? {};
    return Math.max(1,Math.min(4,Number(props.tier) || (isPrimaryCityCapital(props) ? 4 : 2)));
};
export function cityPopulationDraft(feature, world, date) {
    const props = feature?.properties ?? {}, key = cityPopulationKey(cityFeatureName(props));
    const overrides = cityPopulationOverridesByTileName(world.cityPopulations,world.cityRenames);
    const source = has(overrides,key) ? "live" : hasPopulationByYear(props) ? "series" : "authored";
    const value = source === "authored" ? String(props.population ?? "") : String(effectiveCityPopulation(props,{date,cityPopulations:overrides}));
    return { key, source, value, writeKey:cityPopulationKey(world.cityRenames?.[key] || key) };
}
export function prepareScenarioCityEdit({collection,world,selection,fields,coords,date,loadedPopulation}) {
    const {feature,index}=resolveScenarioCity(collection.features,selection);
    const props=feature.properties ?? {}, oldName=cityFeatureName(props), name=clean(fields.name ?? oldName);
    if (!name) throw new Error("Give the city a name.");
    const renamed = name !== oldName;
    if (renamed) { assertCityNameAvailable(collection.features,name,index); assertCityIdentityEditSafe(world,feature,name); }
    const tier=Number(fields.tier ?? cityProminenceTier(feature));
    if (!Number.isInteger(tier) || tier<1 || tier>4) throw new Error("Choose a valid city prominence.");
    const priorPopulation=cityPopulationDraft(feature,world,date);
    const typed=String(fields.population ?? loadedPopulation?.value ?? "");
    const changedPopulation=typed !== loadedPopulation?.value;
    if (changedPopulation && JSON.stringify(priorPopulation)!==JSON.stringify(loadedPopulation)) throw new Error("The live city population changed. Reload the registry.");
    let populationPatch=null;
    let nextProps={...props};
    if (renamed) nextProps={...nextProps,city:name,name};
    if (tier!==cityProminenceTier(feature)) nextProps={...nextProps,tier,capital:tier===4?"primary":""};
    if (changedPopulation) {
        const n=Number(typed);
        if (!typed.trim() || !Number.isSafeInteger(n) || n<0) throw new Error("Enter an explicit nonnegative whole city population.");
        if (priorPopulation.source==="authored") nextProps.population=n;
        else {
            const key=renamed?cityPopulationKey(name):priorPopulation.writeKey;
            const otherNames=collection.features.filter((_,i)=>i!==index).flatMap(row=>{const base=cityPopulationKey(cityFeatureName(row.properties));return [base,cityPopulationKey(world.cityRenames?.[base])];});
            if (otherNames.includes(key) || otherNames.includes(priorPopulation.key) || markerNameReserved(world.markers,key) || markerNameReserved(world.markers,priorPopulation.key)) throw new Error("The live city population name is ambiguous across map features.");
            populationPatch={key,value:n,expected:priorPopulation};
        }
    }
    const geometry=coords?{...feature.geometry,type:"Point",coordinates:[coords.lng,coords.lat]}:feature.geometry;
    const next={...feature,properties:nextProps,geometry};
    const changed=JSON.stringify(next)!==JSON.stringify(feature);
    if (!changed && !populationPatch) throw new Error("No writable changes were found.");
    return {collection:changed?{...collection,features:collection.features.map((row,i)=>i===index?next:row)}:collection,populationPatch,name,tier};
}
