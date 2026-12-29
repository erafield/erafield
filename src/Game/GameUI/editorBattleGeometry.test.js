/*! erafield | Editor gestures use real battlefield ownership and scenario geometry. */
import test from "node:test";
import assert from "node:assert/strict";
import {encodeMask} from "../../runtime/fronts/codec.js";
import {battleArea,distributeLine,mapBoundaries,mapOrder,sharedBorder} from "./editorBattleGeometry.js";
const grid=(rowShift=false)=>{
  const frame={lng0:10,lat0:10,cols:32,rows:24,cell:.2};
  const cells=Array.from({length:frame.cols*frame.rows},(_,i)=>+(i%32>=16+(rowShift&&i>300&&i<640?3:0)));
  return {sides:[["West","Ally"],["East"]],frame,field:{mask:encodeMask(cells)}};
};
const box=(owner,left,bottom,id)=>({
  properties:{owner,id},geometry:{type:"Polygon",coordinates:[[
    [left,bottom],[left+5,bottom],[left+5,bottom+5],[left,bottom+5],[left,bottom],
  ]]},
});

test("Even distribution counts line length rather than pointer samples",()=>{
  assert.deepEqual(distributeLine([[10,10],[11,10],[14,10]],2),[[11,10],[13,10]]);
  assert.deepEqual(distributeLine([[10,20],[10,20],[10,22]],1),[[10,21]]);
  assert.deepEqual(distributeLine([[10,20]],2),[[10,20],[10,20]]);
  assert.deepEqual(distributeLine([[179,20],[-179,20]],2),[[179.5,20],[-179.5,20]]);
  for (const bad of [0,401,-1,NaN]) assert.deepEqual(distributeLine([[10,20]],bad),[]);
  assert.deepEqual(distributeLine([[10,NaN]],1),[]);
});
test("Each side gets its own legal cells, including coalition members, bends and drag subsections",()=>{
  const record=grid(true);
  for(const owner of ["West","Ally","East"]) {
    const area=battleArea(record,owner);
    const lines=sharedBorder(area,null);
    assert.equal(lines.length,1);
    const line=lines[0];
    const whole=mapOrder("border",[line[0]],area,lines);
    const section=mapOrder("front",[line[5],line[9]],area,lines);
    assert.equal(whole.kind,"front");
    assert.ok(section.points.length<whole.points.length);
    const placed=distributeLine(whole.points,120,record,owner);
    assert.equal(placed.length,120);
    assert.ok(placed.every(p=>area.holders[area.cell(p)]===area.side));
    assert.deepEqual(distributeLine([area.point(1,1)],5,record,"East"),[]);
  }
});
test("A drawn fallback stays in friendly territory. Only opposing ground accepts offensive plans.",()=>{
  const area=battleArea(grid(),"West"), edge=sharedBorder(area,null);
  const inland=[area.point(1,2),area.point(1,19)], abroad=[area.point(26,3),area.point(25,11)];
  assert.equal(mapOrder("front",inland,area,edge).kind,"fallback");
  assert.ok(mapOrder("attack",inland,area,edge).error);
  assert.ok(mapOrder("front",abroad,area,edge).error);
  assert.ok(mapOrder("attack",[inland[0],abroad[0]],area,edge).error);
  assert.equal(mapOrder("attack",[abroad[0]],area,edge).kind,"attack");
  assert.equal(mapOrder("attack",abroad,area,edge).kind,"attack");
  assert.ok(mapOrder("border",[inland[1]],area,edge).error);
});
test("Map-only border follows shared edges, excludes neutral land and respects world owner overrides",()=>{
  const geo={features:[box("West",5,0,"w"),box("East",10,0,"e"),box("West",5,5,"w2"),box("Other",10,5,"e2"),box("West",5,15,"w3"),box("East",10,15,"e3")]};
  const sides=[["West"],["East"]];
  const before=mapBoundaries(geo,{},sides,0);
  assert.equal(before.lines.length,2);
  assert.ok(mapOrder("border",[[10,8]],null,before.lines).error);
  for (const side of [0,1]) {
    const after=mapBoundaries(geo,{e2:"East"},sides,side);
    const line=mapOrder("border",[[10,9]],null,after.lines);
    assert.equal(line.kind,"front");
    assert.equal(line.points.length,3);
    assert.ok(distributeLine(line.points,12).every(([x,y])=>(side===0?x<10:x>10)&&y<10));
    assert.ok(mapOrder("border",[[10,12]],null,after.lines).error);
  }
  assert.ok(mapOrder("front",Array.from({length:1111},(_,i)=>[i/1000,Math.sin(i)]),null,[]).points.length<=128);
});
