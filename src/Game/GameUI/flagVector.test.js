import test from "node:test";
import assert from "node:assert/strict";
import {designFile,flagSvg,newLayer,readDesignFile,templates} from "./flagArt.js";
import {vectorDesign} from "../../../server/flagDesign.js";
import {starters,makeLayer} from "./flagTemplates.js";
import {selection,copies,bounds,transformDrag,cleanLayers,arrange} from "./flagOperations.js";
import {countries,flagQuery,countryKey} from "./flagCountries.js";
import codes from "../../runtime/generated/bundledFlagCodes.js";
import {parsePublicCatalogueTarget} from "../../../server/erafieldPublicCatalogueContract.js";

test("national flags and pattern starters reopen as editable projects",()=>{
  assert.equal(templates.length,20);
  for(const entry of [...templates,...starters]){
    const reopened=readDesignFile(designFile(entry));
    assert.deepEqual(reopened,entry);
    assert.equal(reopened.design.version,2);
    assert.ok(flagSvg(reopened.design).startsWith("<svg"));
    if(entry.name!=="Blank flag")assert.ok(reopened.design.layers.length);
    assert.ok(!reopened.design.layers.some(x=>x.type==="image"));
  }
  assert.equal(templates.find(t=>t.name==="Mexico").design.layers[3].device,"mx");
});

test("original flag files keep their original constraints",()=>{
  const entry={name:"Original",design:{version:1,ratio:"3:2",division:"plain",
    colours:["#aabbcc","#112233","#fefefe"],layers:[newLayer()]}};
  assert.deepEqual(readDesignFile(designFile(entry)),entry);
  assert.throws(()=>readDesignFile(designFile(entry).replace("flag/1","flag/2")));
  entry.design.layers=Array(17).fill(newLayer());
  assert.throws(()=>designFile(entry));
});

test("group copy, clipping relationships, hidden and locked selection, drag snapshot",()=>{
  const [a,b,c]=templates[0].design.layers.map(l=>({...l,group:"g1"}));
  b.clip=a.id;c.locked=true;
  const objects=[a,b,c];
  assert.deepEqual(selection(objects,b),[a.id,b.id]);
  assert.deepEqual(selection([{...a,hidden:true},b,c],b),[b.id]);
  const [x,y]=copies([a,b],20,0,true);
  assert.notEqual(x.group,a.group);assert.equal(x.group,y.group);
  assert.equal(y.clip,x.id);assert.equal(cleanLayers([y])[0].clip,null);
  assert.deepEqual(arrange(objects,[a.id,b.id],"Front"),[c,a,b]);
  const d={kind:"move",items:objects,ids:[a.id,b.id],start:[1,1],box:bounds([a,b])};
  const moved=transformDrag(d,[18,21],false,false,false,1000);
  assert.equal(moved.layers[0].x,a.x+17);assert.equal(moved.layers[1].y,b.y+20);
  assert.deepEqual(moved.layers[2],c);
});

test("only bounded, escaped artwork reaches the SVG renderer",()=>{
  const t=makeLayer("text",200,80,330,55,"#123456",{id:"sample",text:"</text><script>alert()</script>",font:"Arial",bend:20});
  const project=layer=>vectorDesign({ratio:"3:2",layers:[layer]});
  assert.doesNotMatch(flagSvg(project(t)),/<script/);
  for(const extra of [{fill:"url(https://example.org)"},{id:'bad"'},{w:Infinity},{angle:NaN},
    {clip:t.id},{font:"url()"},{type:"image",png:"data:image/svg+xml,<svg/>"},{type:"device",device:"constructor"}]){
    assert.throws(()=>project({...t,...extra}));
  }
  assert.throws(()=>vectorDesign({ratio:"3:2",layers:[t,t]}));
});

test("country thumbnails stay bundled and structured filtering round trips",()=>{
  assert.ok(countries.every(x=>!x.image||codes.includes(x.image)));
  assert.equal(new Set(countries.map(c=>c.key)).size,countries.length);
  assert.equal(countries.find(c=>c.aliases.includes("Latvija")).key,"iso-lv");
  const country=countryKey("fictional","  Baltic  Federation ");
  assert.equal(country,"fictional-baltic federation");
  const filters={q:"Līvõ + Liivi",country,ideology:"social-democracy",type:"civil",year:"1931",sort:"rating"};
  const target=parsePublicCatalogueTarget(flagQuery(filters,2));
  assert.deepEqual({...target.query},{...filters,limit:"12",v:"2",page:"2"});
  assert.throws(()=>parsePublicCatalogueTarget(flagQuery({year:"-1"})));
});
