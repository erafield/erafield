/*! erafield World Tools • reviewed territorial changes. AGPL-3.0-or-later. */
import { applyEventImpactsToWorld } from "../../runtime/gameState.js";
import { annexationImpacts } from "../../runtime/gmAnnex.js";
import { polityNameInUse } from "../../runtime/gmPolityNames.js";
import { recordGmChange } from "../../runtime/gmChanges.js";
import { normalizeGroups, normalizeGroupAreas, normalizeGroupName, normalizeGroupColor, normalizeGroupDescription,
    findGroupKey, groupFlag, MAX_GROUPS, MAX_GROUP_OP_REGIONS } from "../../runtime/groups.js";
import { buildOwnerAliasMap, createOwnerResolver, isDissolvedPolity } from "../../runtime/ownerNames.js";
import { mapAdminPolityExists } from "./worldwrightMapAdmin.js";
import { applyGmPuppetChange, gmPuppetRows } from "./puppetStatesTool.js";
import { planCountryDraft } from "../../Editor/countryCreationDraft.js";
import { applyRelationUpdates, relationPairKey } from "../AI/nativeDiplomaticDirector.js";

import { appendReviewedTreasuryAdjustment } from "../../runtime/nationalTreasurySettlement.js";
import { nationalTreasuryView } from "../../runtime/nationalTreasuryView.js";

const clean=value=>String(value??"").trim();
const check=(condition,message)=>{if(!condition)throw new Error(message);};
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const reserved=key=>Object.hasOwn(Object.prototype,key)||/^@group-flag\//i.test(key)||/^(unclaimed|none)$/i.test(key);
export function territoryRows(world,catalog){
    const resolve=createOwnerResolver(buildOwnerAliasMap(world.polityOverrides));
    const owner=raw=>clean(raw).toLowerCase()==="unclaimed"?"":resolve(raw);
    const rows=[], ids=new Set();
    for(const entry of catalog){
        const id=clean(entry.id);
        if(!id)continue;
        check(!ids.has(id),"The map contains duplicate region IDs. Check the map before transferring land.");
        ids.add(id);
        const seed=Object.hasOwn(entry,"bakedOwner")?entry.bakedOwner:entry.country||entry.countryCode||"";
        const from=owner(world.regionOwnershipOverrides?.[id]??seed);
        const sovereign=owner(world.regionSovereigntyOverrides?.[id]??from);
        rows.push({id,name:clean(entry.name)||id,from,sovereign,claims:world.regionClaimants?.[id]??[],group:world.groupAreas?.[id]??""});
    }
    return rows;
}

function applyImpacts(world,impacts,game,catalog,eventId){
    return applyEventImpactsToWorld({world,regionCatalog:catalog,round:game.round,events:[{
        id:eventId,date:game.gameDate,title:"World Tools",description:"Reviewed world edit.",
        importance:"minor",kind:"world",source:"manual-admin",notable:false,playerRelated:false,impacts,
    }]}).world;
}

function createPolity(world,form,polities){
    const occupiedKeys=[...polities.flatMap(p=>[p.code,p.name]),...Object.keys(world.groups??{}),
        ...Object.keys(world.countryStats??{}),...(world.relations??[]).flatMap(r=>[r.a,r.b]),
        ...(world.ownerCodes??[])].filter(Boolean);
    const result=planCountryDraft({draft:form,polities:world.polityOverrides,occupiedKeys,
        puppets:world.puppets,polityChoices:polities.map(p=>({key:p.code}))});
    check(result.ok,result.reason);
    const {key,record,color,flag,tags}=result;
    for(const name of [key,...record.aliases,...record.formerNames]){
        check(!reserved(name)&&!polityNameInUse(world,name,polities),"That name is already in use or reserved.");
    }
    check(!flag||groupFlag(flag),"Select a valid flag.");
    for(const [field,value] of Object.entries(form.military??{})){
        check(value===""||Number(value)===record.military?.[field],"Check the range and precision of the military figures.");
    }
    const hex=color?"#"+color.map(n=>n.toString(16).padStart(2,"0")).join(""):"";
    const next={...world,polityOverrides:{...world.polityOverrides,[key]:{...record,...(hex?{color:hex}:{})}},
        ...(tags.length?{countryTags:{...world.countryTags,[key]:tags}}:{})};
    return {next,key,edits:result.relationEdits};
}

function groupEdit(world,draft,game,catalog,eventId,rows){
    const groups=normalizeGroups(world.groups),selected=draft.selected, op=draft.action;
    const existing=selected?groups[selected]:null;
    check(!selected||existing&&same(existing,draft.before),"The group changed. Reopen it before editing.");
    check(selected||op==="profile","Select a group first.");
    const form=draft.form;
    const name=op==="profile"?normalizeGroupName(form.name):selected;
    const clash=findGroupKey(groups,name);
    check(name&&!reserved(name)&&(!clash||clash===selected),"Choose a unique group name.");
    check(selected||Object.keys(groups).length<MAX_GROUPS,"The group limit has been reached.");
    const previous=normalizeGroupAreas(world.groupAreas,groups);
    const area=rows.filter(r=>previous[r.id]===selected);
    let summary,ops,affected=[];
    if(op==="profile"){
        const color=normalizeGroupColor(form.color);
        check(color,"Enter a six-digit map colour.");
        check(!form.flag||groupFlag(form.flag),"Choose a valid flag.");
        ops=[{op:selected?"update":"create",name:selected||name,...(selected&&selected!==name?{newName:name}:{}),
            description:normalizeGroupDescription(form.description),color}];
        summary=selected?"Updated "+selected+(name!==selected?" to "+name:"")+".":"Created "+name+".";
    }else if(op==="erase"||op==="clear"){
        affected=area;
        ops=[{op:op==="erase"?"dissolve":"release",name,regionIds:[]}];
        summary=(op==="erase"?"Removed "+name:"Cleared the area of "+name)+" ("+area.length+" regions).";
    }else{
        check(op==="area","Unknown group change.");
        const ids=new Set(draft.ids);
        affected=rows.filter(r=>ids.has(r.id));
        check(ids.size&&affected.length===ids.size,"Pick the regions again.");
        ops=[];
        for(const take of [true,false]){
            const list=affected.filter(r=>(previous[r.id]!==name)===take).map(r=>r.id);
            for(let i=0;i<list.length;i+=MAX_GROUP_OP_REGIONS)
                ops.push({op:take?"take":"release",name,regionIds:list.slice(i,i+MAX_GROUP_OP_REGIONS)});
        }
        summary="Changed "+name+"'s control over "+affected.length+" regions. Country ownership stays the same.";
    }
    let next=applyImpacts(world,{groupOps:ops},game,catalog,eventId);
    if(op==="profile"){
        check(Object.hasOwn(next.groups,name),"The group name was refused.");
        const record={...next.groups[name],description:normalizeGroupDescription(form.description)};
        if(form.flag!==undefined){
            delete record.flag;delete record.flagKey;
            if(form.flag){
                check(/^@group-flag\/[1-9]\d*$/.test(form.flagKey),"The flag asset is missing.");
                record.flagKey=form.flagKey;
            }
        }
        next={...next,groups:{...next.groups,[name]:record}};
    }else{
        for(const row of affected){
            const after=next.groupAreas?.[row.id]??"";
            check(after===(op==="area"&&previous[row.id]!==name?name:""),"The group area could not be updated in full.");
        }
        check(op!=="erase"||!next.groups?.[name],"The group could not be erased.");
    }
    return {next,summary,affected,name};
}

// Rebuild the same native operation inside the serialized world mutation.
// No full-world snapshot is restored, and a refused step never publishes a partial plan.
export function planTerritory({world,catalog,game,polities,draft,eventId,expected}){
    const rows=territoryRows(world,catalog);
    const valid=key=>mapAdminPolityExists(world,catalog,key)&&!isDissolvedPolity(world,key);
    let next=world,summary="",affected=[],name="",reputation=null,rel=null;
    let kind="territory", to=draft.to, from=draft.from;
    if(draft.type==="group"){
        kind="groups";
        ({next,summary,affected,name}=groupEdit(world,draft,game,catalog,eventId,rows));
    }else{
        if(draft.type==="create"){
            kind="polity";
            const created=createPolity(world,draft.form,polities);
            next=created.next;name=to=created.key;
            summary="Created "+name+".";
            if(created.edits.length){
                check(created.edits.every(e=>valid(e.b)),"A diplomatic counterpart is no longer available.");
                const result=applyRelationUpdates({world:next,updates:created.edits,stopDate:game.gameDate,round:game.round});
                check(result.appliedIds.length===created.edits.length&&result.relations.length===(world.relations??[]).length+created.edits.length,
                    "The diplomatic registry cannot accept all these relations.");
                for(const edit of created.edits)check(result.relations.some(r=>relationPairKey(r.a,r.b)===relationPairKey(edit.a,edit.b)&&r.score===edit.score),"The relationship score could not be verified.");
                next=result.world;
            }
            if(draft.form.overlord)rel={op:"install",puppet:to,overlord:draft.form.overlord,kind:draft.form.dependencyKind,
                secrecy:draft.form.secrecy,loyalty:draft.form.loyalty};
        }else if(draft.type==="puppet"){
            rel=draft.change;kind="puppets";
            const live=gmPuppetRows(world).live.find(r=>r.puppet===rel.puppet&&r.overlord===rel.overlord);
            check(rel.op==="install"?!live:live&&same(live,draft.before),"The relationship changed. Reopen it.");
            if(rel.op==="annex"){from=rel.puppet;to=rel.overlord;}
        }else check(draft.type==="country"||draft.type==="regions","Unknown transfer.");
        if(draft.type!=="puppet"||rel.op==="annex"){
            check(to&&to!==from&&(draft.type==="create"||valid(to)),"Choose a different, active new owner.");
            const whole=draft.type==="country"||rel?.op==="annex";
            const ids=new Set(draft.ids??[]);
            if(whole)check(from&&valid(from),"Choose a country to annex.");
            affected=rows.filter(r=>whole?r.from===from:ids.has(r.id));
            check(whole||affected.length===ids.size,"The selected regions changed. Select them again.");
            check(draft.type==="create"||affected.length,"No mapped regions to transfer.");
            check(affected.every(r=>r.from!==to),"A selected region already belongs to the new owner.");
            if(affected.length){
                next=applyImpacts(next,annexationImpacts(next,affected,to,"Reviewed transfer in World Tools"),game,catalog,eventId);
                const after=new Map(territoryRows(next,catalog).map(r=>[r.id,r]));
                check(affected.every(r=>after.get(r.id)?.from===to&&after.get(r.id)?.sovereign===to),"The engine could not transfer every selected region.");
                summary+=(summary?" ":"")+"Transferred "+affected.length+(affected.length===1?" region":" regions")+(from?" from "+from:"")+" to "+to+".";
            }
        }
        if(rel){
            if(["edit","install"].includes(rel.op)){
                check(Number.isInteger(rel.loyalty)&&rel.loyalty>=0&&rel.loyalty<=100,"Loyalty must be a whole number between 0 and 100.");
                check(["protectorate","satellite","client"].includes(rel.kind)&&["open","covert"].includes(rel.secrecy),"Check the relationship type and visibility.");
            }
            check(valid(rel.overlord)&&rel.overlord!==rel.puppet,"Select a valid overlord.");
            if(rel.op==="install")check(territoryRows(next,catalog).some(r=>r.from===rel.puppet),"A subject must hold land.");
            const result=applyGmPuppetChange(next,rel,{regionCatalog:catalog,date:game.gameDate,round:game.round});
            check(!result.error&&result.summary,result.error||"Nothing to change.");
            next=result.world;summary+=(summary?" ":"")+result.summary;
            if(rel.op==="annex")reputation=[world.internationalReputation?.[rel.overlord]??50,next.internationalReputation?.[rel.overlord]];
        }
    }
    const key=JSON.stringify([draft,affected,summary,reputation,world.puppets,world.groups&&draft.type==="group"?world.groups:null,
        [to,from,rel?.overlord,rel?.puppet].map(x=>x&&world.polityOverrides?.[x])]);
    check(expected===undefined||expected===key,"The affected records changed. Review the change again.");
    return {world:recordGmChange(next,{kind,summary,round:game.round,date:game.gameDate}),key,summary,affected,name,reputation};
}

export function reviewedCashDelta(text){
    const match=/^([+-]?)(\d{1,28}|\d{1,3}(?:,\d{3}){1,9})(?:\.(\d{1,2}))?$/.exec(clean(text));
    if(!match)throw Error("Enter a signed 2026 USD amount with up to two decimals.");
    const cents=BigInt(match[2].replaceAll(",","")+String(match[3]||"").padEnd(2,"0"));
    if(!cents||cents>=10n**30n)throw Error("Enter a non-zero adjustment within the treasury limit.");
    return {direction:match[1]==="-"?"debit":"credit",amountMinor:cents.toString()};
}

export function countryCashPlan({world,game,target,input,loaded,shared}){
    if(shared!==false)throw Error("Treasury edits require a private campaign.");
    const view=nationalTreasuryView(world,game,{target,shared});
    if(view.status!=="settled"||view.asOfDate!==game.gameDate||view.owner!==target||!loaded||
        JSON.stringify(world.nationalTreasury)!==JSON.stringify(loaded))throw Error("This treasury is unavailable or changed. Reload the country.");
    const treasury=appendReviewedTreasuryAdjustment(world.nationalTreasury,{
        ...reviewedCashDelta(input),owner:target,gameDate:game.gameDate,projectFinance:world.projectFinance,
        authorize:entry=>entry.beforeMinor===view.liquidCashMinor&&entry.date===game.gameDate,
    });
    return {treasury,entry:treasury.settlement.gmAdjustments.at(-1)};
}
