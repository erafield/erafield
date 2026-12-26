import test from "node:test";
import assert from "node:assert/strict";
const page=new EventTarget();
page.location={origin:"http://localhost",href:"http://localhost/"};
globalThis.window=page;
const {refreshLibraryCatalog}=await import("../../runtime/library.js");
const {JSON_URLS}=await import("../../runtime/assets.js");
const {getUnitOwnershipView,getUnitById,startUnitsSync,captureUnitAdminTarget,unitAdminTargetCurrent,updateUnitAdmin,setInteractionMode,getInteractionMode,clearInteractionMode}=await import("./unitsController.js");
const stores={
    a:{game:{country:"France",gameDate:"1912-01-01",round:1},world:{units:[{id:"same-id",ownerCode:"France",type:"infantry",name:"French Army",lng:2,lat:48,strength:90}]},actions:[]},
    b:{game:{country:"Spain",gameDate:"1912-01-01",round:1},world:{units:[{id:"same-id",ownerCode:"Spain",type:"infantry",name:"Spanish Army",lng:-3,lat:40,strength:70}]},actions:[]},
};
let active="a";
let holdWorld=false,releaseWorld=null;
const writes=[];
globalThis.fetch=async (url,init={})=>{
    const address=new URL(String(url),"http://localhost");
    if(address.pathname==="/api/library")return new Response(JSON.stringify({activeGameId:active,token:active,games:[{id:"a",name:"A"},{id:"b",name:"B"}]}),{status:200});
    const key=/\/api\/runtime\/json\/(\w+)/.exec(address.pathname)?.[1];
    const game=address.searchParams.get("v")||active;
    if(!key||!stores[game]||!Object.hasOwn(stores[game],key))return new Response("missing",{status:404});
    if(String(init.method||"GET").toUpperCase()==="PUT"){
        writes.push({game,key});
        stores[game][key]=JSON.parse(init.body);
        return new Response(init.body,{status:200,headers:{"Content-Type":"application/json"}});
    }
    const value=JSON.stringify(stores[game][key]);
    if(key==="world"&&game==="a"&&holdWorld){holdWorld=false;await new Promise(resolve=>{releaseWorld=resolve;});}
    return new Response(value,{status:200,headers:{"Content-Type":"application/json"}});
};
page.fetch=globalThis.fetch;
const until=async predicate=>{
    for(let i=0;i<100;i++){if(predicate())return;await new Promise(resolve=>setTimeout(resolve,10));}
    assert.fail("Unit sync did not reach expected state: "+JSON_URLS.world);
};
const switchTo=async game=>{active=game;await refreshLibraryCatalog({force:true});};

test("a delayed old-campaign bootstrap cannot populate the next registry, and a stale target cannot repair a reused ID",async()=>{
    await switchTo("a");
    holdWorld=true;
    const stop=startUnitsSync();
    try{
        await until(()=>releaseWorld!==null);
        await switchTo("b");
        assert.deepEqual(getUnitOwnershipView(),{myUnits:[],otherUnits:[]});
        releaseWorld();
        await until(()=>getUnitById("same-id")?.name==="Spanish Army"&&getUnitOwnershipView().myUnits.length===1);
        assert.equal(getUnitOwnershipView().myUnits[0].ownerCode,"Spain");
        const oldTarget=captureUnitAdminTarget(getUnitById("same-id"));assert.ok(oldTarget);
        setInteractionMode({kind:"admin-place",unitId:"same-id",target:oldTarget});
        await switchTo("a");
        assert.equal(getInteractionMode().kind,"idle");
        await until(()=>getUnitById("same-id")?.name==="French Army"&&getUnitOwnershipView().myUnits.length===1);
        assert.equal(unitAdminTargetCurrent(oldTarget),false);
        const before=JSON.stringify(stores.a.world),beforeWrites=writes.length;
        assert.equal(await updateUnitAdmin("same-id",{name:"Wrong campaign"},oldTarget),null);
        assert.equal(JSON.stringify(stores.a.world),before);
        assert.equal(writes.length,beforeWrites);
        // An idle object also changes on switch, invalidating a pending retry.
        clearInteractionMode();const idle=getInteractionMode();
        await switchTo("b");
        assert.notEqual(getInteractionMode(),idle);
        await until(()=>getUnitById("same-id")?.name==="Spanish Army");
        const aliasRow={...getUnitById("same-id"),ownerCode:"Iberian alias"};
        const publish=aliases=>window.dispatchEvent(new CustomEvent("oh:world-updated",{detail:{world:{units:[aliasRow],polityOverrides:{Spain:{code:"Spain",name:"Spain",aliases}}}}}));
        publish([]);assert.equal(getUnitOwnershipView().otherUnits[0].id,"same-id");
        publish(["Iberian alias"]);assert.equal(getUnitOwnershipView().myUnits[0].id,"same-id");
        assert.equal(getUnitOwnershipView().otherUnits.length,0);
    }finally{stop();}
});
