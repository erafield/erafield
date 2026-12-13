import test from "node:test";
import assert from "node:assert/strict";
import {atlasProjection,capitalAtlasProjection,projectAtlasPoint,projectAtlasUnwrapped,projectedWorldBounds,conicBounds,projectAtlasRing} from "./campaignAtlasProjection.js";
const run=g=>{let s;do{s=g.next();}while(!s.done);return s.value;};
const close=(a,b,tol=1e-8)=>Math.abs(a-b)<tol;
test("continental north and south use equidistant conic panorama, not stretched axes",()=>{
 for(const extent of [{west:20,east:190,south:41,north:82},{west:-80,east:40,south:-80,north:-40}]){
  const p=atlasProjection(extent);assert.equal(p.kind,"equidistant-conic");
  const [x,y]=projectAtlasPoint(p,p.centralLon,p.centralLat);assert.ok(close(x,0)&&close(y,0));
  const l=projectAtlasPoint(p,p.centralLon-60,p.centralLat),r=projectAtlasPoint(p,p.centralLon+60,p.centralLat);
  assert.ok(l[0]<0&&r[0]>0&&close(l[0],-r[0])&&close(l[1],r[1]));
  assert.ok(Math.abs(l[1])>5,"meridian curvature is materially visible");
  assert.ok(projectAtlasPoint(p,p.centralLon,p.centralLat+1)[1]>y);
 }
});
test("world projection is symmetric and contracts longitude toward poles",()=>{
 const p=atlasProjection({west:-180,east:180,south:-80,north:80});
 assert.equal(p.kind,"equal-earth");
 const b=projectedWorldBounds(p);assert.ok(b.west<0&&b.east>0&&b.south<0&&b.north>0);
 assert.ok(Math.abs(projectAtlasUnwrapped(p,120,75)[0])<Math.abs(projectAtlasUnwrapped(p,120,0)[0]));
 for(const lon of [-180,-120,0,120,180])for(const lat of [-90,-70,0,70,90]){
  const [x,y]=projectAtlasUnwrapped(p,lon,lat);assert.ok(x>=b.west-1e-8&&x<=b.east+1e-8&&y>=b.south-1e-8&&y<=b.north+1e-8);
 }
});
test("shared projected edges subdivide deterministically in either direction",()=>{
 const p=atlasProjection({west:20,east:190,south:41,north:82});
 const a=[20,45],b=[39,60],c=[55,40];
 const one=run(projectAtlasRing([a,b,c,a],0,p,-75,285));
 const two=run(projectAtlasRing([b,a,c,b],0,p,-75,285));
 const n=Math.ceil(19/2);
 assert.deepEqual(one.slice(0,n+1),two.slice(0,n+1).reverse());
});
test("conic conservative context bounds include every projected sample",()=>{
 for(const e of [{west:20,east:190,south:41,north:82},{west:-120,east:30,south:-80,north:-35}]){
  const p=atlasProjection(e),b={west:p.centralLon-150,east:p.centralLon+130,south:-70,north:85};
  const q=conicBounds(p,b,0,p.centralLon-180,p.centralLon+180);
  for(let lon=b.west;lon<=b.east;lon+=5)for(let lat=b.south;lat<=b.north;lat+=5){
   const [x,y]=projectAtlasUnwrapped(p,lon,lat);assert.ok(x>=q.west-1e-8&&x<=q.east+1e-8&&y>=q.south-1e-8&&y<=q.north+1e-8);
  }
 }
});
test("seam clipping projects both sides without a world-spanning bridge",()=>{
 const p=atlasProjection({west:-180,east:180,south:-70,north:70});
 const ring=[[175,10],[185,10],[185,20],[175,20],[175,10]];
 const a=run(projectAtlasRing(ring,0,p,-180,180)),b=run(projectAtlasRing(ring,-360,p,-180,180));
 assert.ok(a.length&&b.length);assert.ok(a.every(([x])=>x>0)&&b.every(([x])=>x<0));
});

test("capital-centered azimuthal preserves radial angular distances and dateline symmetry",()=>{
 const p=capitalAtlasProjection([179,55]);
 const origin=projectAtlasPoint(p,179,55);assert.ok(Math.hypot(...origin)<1e-8);
 assert.ok(Math.abs(Math.hypot(...projectAtlasPoint(p,179,60))-5)<1e-8);
 const one=projectAtlasPoint(p,-179,55),two=projectAtlasPoint(p,177,55);
 assert.ok(one[0]>0&&two[0]<0&&close(one[0],-two[0])&&close(one[1],two[1]));
 const ring=[[175,45],[185,45],[185,65],[175,65],[175,45]];
 const clipped=run(projectAtlasRing(ring,0,p,170,190,50,60));assert.ok(clipped.length&&clipped.every(v=>v.every(Number.isFinite)));
});
