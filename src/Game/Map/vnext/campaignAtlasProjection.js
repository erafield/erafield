/* Loading-only atlas projections. Geographic data and gameplay map unchanged.
 * Equidistant conic (one standard parallel at territorial midlatitude) and
 * Equal Earth (2018, standard published coefficients). All units in degrees
 * of projected distance, with one isotropic screen scale.
 */
const RAD=Math.PI/180, DEG=180/Math.PI;
const A1=1.340264,A2=-.081106,A3=.000893,A4=.003796;
const M=Math.sqrt(3)/2;
export function atlasProjection(extent){
  const centralLon=(extent.west+extent.east)/2,centralLat=(extent.south+extent.north)/2;
  const span=extent.east-extent.west,height=extent.north-extent.south;
  const global=span>180||height>120;
  // Conic is appropriate for wide territories in a single hemisphere.
  // Equatorial or strongly cross-equatorial dispersed territories use
  // Equal Earth instead of forcing a northern or southern cone.
  const conic=!global&&span>=45&&Math.abs(centralLat)>=25&&
    (extent.south>=0||extent.north<=0);
  const world=global||(!conic&&span>=95);
  if(world)return {kind:"equal-earth",centralLon,centralLat:0,mode:"global"};
  if(conic){
    const phi=centralLat*RAD,n=Math.sin(phi),g=1/Math.tan(phi)+phi;
    return {kind:"equidistant-conic",centralLon,centralLat,n,g,rho0:g-phi,mode:"regional"};
  }
  return {kind:"local-cylindrical",centralLon,centralLat,lonScale:Math.max(.25,Math.cos(centralLat*RAD)),mode:"regional"};
}
export function capitalAtlasProjection(coordinates){
  const [centralLon,centralLat]=coordinates;
  return {kind:"capital-azimuthal",centralLon,centralLat,mode:"regional",sinLat:Math.sin(centralLat*RAD),cosLat:Math.cos(centralLat*RAD)};
}
export function projectAtlasUnwrapped(p,lon,lat){
  const lambda=(lon-p.centralLon)*RAD,phi=lat*RAD;
  if(p.kind==="capital-azimuthal"){
    const sin=Math.sin(phi),cos=Math.cos(phi),dot=Math.max(-1,Math.min(1,p.sinLat*sin+p.cosLat*cos*Math.cos(lambda)));
    const angle=Math.acos(dot),k=angle<1e-8?1:angle/Math.sin(angle);
    return [k*cos*Math.sin(lambda)*DEG,k*(p.cosLat*sin-p.sinLat*cos*Math.cos(lambda))*DEG];
  }
  if(p.kind==="equidistant-conic"){
    const rho=p.g-phi,theta=p.n*lambda;
    return [rho*Math.sin(theta)*DEG,(p.rho0-rho*Math.cos(theta))*DEG];
  }
  if(p.kind==="equal-earth"){
    const t=Math.asin(M*Math.sin(phi)),t2=t*t,t6=t2*t2*t2;
    const den=M*(A1+3*A2*t2+t6*(7*A3+9*A4*t2));
    return [lambda*Math.cos(t)/den*DEG,t*(A1+A2*t2+t6*(A3+A4*t2))*DEG];
  }
  return [(lon-p.centralLon)*p.lonScale,lat-p.centralLat];
}
export function projectAtlasPoint(p,lon,lat){
  const x=lon+360*Math.round((p.centralLon-lon)/360);
  return projectAtlasUnwrapped(p,x,lat);
}
export function projectedWorldBounds(p){
  const [x]=projectAtlasUnwrapped(p,p.centralLon+180,0);
  const [,y]=projectAtlasUnwrapped(p,p.centralLon,90);
  return {west:-x,east:x,south:-y,north:y};
}
export function includeProjected(b,x,y){
  b.west=Math.min(b.west,x);b.east=Math.max(b.east,x);
  b.south=Math.min(b.south,y);b.north=Math.max(b.north,y);
}
export const emptyProjectedBounds=()=>({west:Infinity,east:-Infinity,south:Infinity,north:-Infinity});
// Exact conservative extrema of a conic geographic bounding rectangle:
// radial linearity means extrema occur at endpoint latitudes and cardinal
// cone angles. This culls context before allocating projected rings.
export function conicBounds(p,b,shift,west,east){
  const a=Math.max(west,b.west+shift),z=Math.min(east,b.east+shift);
  if(a>z)return null;
  const lons=[a,z];
  for(let k=-2;k<=2;k++){const lon=p.centralLon+k*90/p.n;if(lon>a&&lon<z)lons.push(lon);}
  const result=emptyProjectedBounds();
  for(const lon of lons)for(const lat of [b.south,b.north])includeProjected(result,...projectAtlasUnwrapped(p,lon,lat));
  return result;
}

// Clip only at the projection's longitude seam. Even-odd ring filling
// retains holes and coincident seam bridges; do not infer missing land.
// Intersections use the same endpoint ordering for either edge direction.
function clipHalf(ring,boundary,lower,axis=0){
  const out=[],inside=p=>lower?p[axis]>=boundary:p[axis]<=boundary;
  let a=ring.at(-1),ai=inside(a);
  for(const b of ring){
    const bi=inside(b);
    if(ai!==bi){
      const first=a[axis]<b[axis]?a:b,last=first===a?b:a,other=1-axis;
      const p=[];p[axis]=boundary;p[other]=first[other]+(last[other]-first[other])*(boundary-first[axis])/(last[axis]-first[axis]);out.push(p);
    }
    if(bi)out.push(b);
    a=b;ai=bi;
  }
  return out;
}
export function* projectAtlasRing(ring,shift,p,west,east,south=-90,north=90){
  let raw=[];
  for(let i=0;i<ring.length-1;i++){
    raw.push([ring[i][0]+shift,ring[i][1]]);
    if((i&127)===0)yield;
  }
  if(raw.some(a=>a[0]<west))raw=clipHalf(raw,west,true);
  if(raw.length&&raw.some(a=>a[0]>east))raw=clipHalf(raw,east,false);
  if(raw.length&&raw.some(a=>a[1]<south))raw=clipHalf(raw,south,true,1);
  if(raw.length&&raw.some(a=>a[1]>north))raw=clipHalf(raw,north,false,1);
  if(raw.length<3)return [];
  const out=[];
  for(let i=0;i<raw.length;i++){
    const a=raw[i],b=raw[(i+1)%raw.length];
    const forward=a[0]<b[0]||(a[0]===b[0]&&a[1]<=b[1]);
    const first=forward?a:b,last=forward?b:a;
    // Identical shared edges have identical subdivision coordinates in
    // reverse order. Short native edges remain untouched.
    const n=p.kind==="local-cylindrical"?1:Math.max(1,Math.ceil(Math.max(Math.abs(last[0]-first[0]),Math.abs(last[1]-first[1]))/2));
    for(let k=0;k<n;k++){
      const j=forward?k:n-k,t=j/n;
      const lon=j===0?first[0]:j===n?last[0]:first[0]+(last[0]-first[0])*t;
      const lat=j===0?first[1]:j===n?last[1]:first[1]+(last[1]-first[1])*t;
      out.push(projectAtlasUnwrapped(p,lon,lat));
      if((out.length&127)===0)yield;
    }
  }
  out.push(out[0]);
  return out;
}

// Real projected meridians and parallels; decoration is bounded and
// generated in the same worker, never a new map or a geography request.
export function* atlasGraticule(frame){
  const p=frame.projection,span=Math.max(frame.east-frame.west,frame.north-frame.south);
  const step=p.kind==="capital-azimuthal"?(frame.north-frame.south<10?[.01,.025,.05,.1,.25,.5,1,2,5].find(s=>span/s<=10)??5:5):p.kind==="local-cylindrical"?[.01,.025,.05,.1,.25,.5,1,2,5,10,15,30].find(s=>span/s<=10)??30:30;
  const dx=frame.east-frame.west,dy=frame.north-frame.south;
  const paths=[];
  const point=(lon,lat)=>{const [x,y]=projectAtlasUnwrapped(p,lon,lat);return Math.round((frame.width/2+(x-frame.centerX)*frame.sx)*10)/10+" "+Math.round((frame.height/2-(y-frame.centerY)*frame.sy)*10)/10;};
  const count=(length)=>p.kind==="local-cylindrical"?1:Math.max(1,Math.ceil(length/3));
  for(let j=Math.ceil(frame.west/step);j*step<=frame.east+1e-8;j++){
    if(paths.length>=36)break;
    const lon=j*step,n=count(dy);let d="";
    for(let i=0;i<=n;i++){d+=(i?"L":"M")+point(lon,frame.south+dy*i/n);if((i&31)===0)yield;}
    paths.push(d);yield;
  }
  for(let j=Math.ceil(frame.south/step);j*step<=frame.north+1e-8;j++){
    if(paths.length>=36)break;
    const lat=j*step,n=count(dx);let d="";
    for(let i=0;i<=n;i++){d+=(i?"L":"M")+point(frame.west+dx*i/n,lat);if((i&31)===0)yield;}
    paths.push(d);yield;
  }
  return paths.join("");
}
