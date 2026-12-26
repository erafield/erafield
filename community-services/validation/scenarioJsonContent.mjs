// erafield E001: narrow JSON content checks. Never grants publication approval.
export const JSON_CONTENT_LIMITS=Object.freeze({
  liftedJsonBytes:32_000_000, capturedBytes:64_000_000, positions:1_000_000,
  // Native Modern Day: 70,132,914 bytes, 3,416,622 positions. Region-only
  // budget; ordinary JSON and all other map geometries retain prior bounds.
  regionBytes:80_000_000,regionValues:12_000_000,regionPositions:4_000_000,regionRows:100_000,regionCaptureBytes:96_000_000
});
const object=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const own=(v,k)=>Object.hasOwn(v,k);
function check(ok,code){if(!ok){const e=new Error(code);e.code=code;throw e;}}
const list=(v,min=1)=>Array.isArray(v)&&v.length>=min;

// Coordinates may use a scenario's projected layout. No assumed Earth longitude
// bounds. Shape/closure only, NOT topology, projection or polity reconciliation.
export const isLiftedRegionPath=name=>name==="assets/regions.geojson"||name==="assets/regionsGeojson/regions.geojson";
function geometryChecker(max=JSON_CONTENT_LIMITS.positions){
  let count=0;
  const position=p=>{
    check(list(p,2)&&p.length<=3&&p.every(v=>typeof v==='number'&&Number.isFinite(v)),'INVALID_MAP_POSITION');
    check(++count<=max,'MAP_POSITION_LIMIT');
  };
  const line=(v,min=2)=>{
    check(list(v,min),'INVALID_MAP_GEOMETRY');v.forEach(position);
  };
  const ring=v=>{
    line(v,4);const a=v[0],b=v.at(-1);
    check(a.length===b.length&&a.every((x,i)=>x===b[i]),'UNCLOSED_MAP_RING');
  };
  const polygon=v=>{check(list(v),'INVALID_MAP_GEOMETRY');v.forEach(ring);};
  function geom(g,allowed){
    check(object(g)&&allowed.includes(g.type),'INVALID_MAP_GEOMETRY');
    const c=g.coordinates;
    switch(g.type){
      case 'Point':position(c);break;
      case 'MultiPoint':line(c,1);break;
      case 'LineString':line(c);break;
      case 'MultiLineString':check(list(c),'INVALID_MAP_GEOMETRY');c.forEach(v=>line(v));break;
      case 'Polygon':polygon(c);break;
      case 'MultiPolygon':check(list(c),'INVALID_MAP_GEOMETRY');c.forEach(polygon);break;
      default:check(false,'INVALID_MAP_GEOMETRY');
    }
  }
  function collection(v,allowed){
    check(object(v)&&v.type==='FeatureCollection'&&Array.isArray(v.features),'INVALID_FEATURE_COLLECTION');
    for(const f of v.features){
      check(object(f)&&f.type==='Feature'&&(f.properties===null||object(f.properties)),'INVALID_MAP_FEATURE');
      geom(f.geometry,allowed);
    }
    return v.features.length;
  }
  return {collection,count:()=>count};
}
const allGeometry=['Point','MultiPoint','LineString','MultiLineString','Polygon','MultiPolygon'];

// Embedded image URL syntax only, never decode or trust media. SVG and external
// URLs are excluded from this prototype. Image byte validation is still required.
function rasterUrl(value,validBase64){
  check(typeof value==='string','INVALID_RASTER_REFERENCE');
  const prefix=/^data:image\/(?:png|jpeg|webp);base64,/.exec(value);
  check(prefix&&validBase64(value.slice(prefix[0].length)),'INVALID_RASTER_REFERENCE');
}
function mapPayload(payload,kind,geo,validBase64){
  check(object(payload),'INVALID_MAP_PAYLOAD');
  const keys=Object.keys(payload);
  if(kind==='image'){
    check(keys.length===1&&own(payload,'dataUrl'),'MAP_PAYLOAD_KIND_MISMATCH');
    rasterUrl(payload.dataUrl,validBase64);return null;
  }
  check(kind==='vector'&&keys.length===1&&own(payload,'geojson'),'MAP_PAYLOAD_KIND_MISMATCH');
  return geo.collection(payload.geojson,allGeometry);
}
function tiledIdentity(t){
  check(object(t),'INVALID_TILED_MAP_DESCRIPTOR');
  const named=typeof t.id==='string'&&/^[a-z0-9][a-z0-9-]{0,63}$/.test(t.id)&&Number.isSafeInteger(t.version)&&t.version>=1;
  const hashed=typeof t.hash==='string'&&/^[a-f0-9]{64}$/.test(t.hash);
  check((named&&!own(t,'hash'))||(hashed&&!own(t,'id')&&!own(t,'version')),'INVALID_TILED_MAP_DESCRIPTOR');
}
export function inspectJsonAssetContent(bundle,payloads,parseJson,validBase64,parseRegionJson){
  const values=new Map(),pendingBinary=[],defaults=[];
  const binary=new Set(['cover','cities','countries','regions']);
  for(const [key,d] of Object.entries(bundle.assets)){
    if(d.mode==='default'){defaults.push(key);continue;}
    if(binary.has(key)){pendingBinary.push(key);continue;}
    const v=d.mode==='embedded'?d.data:key==='regionsGeojson'?parseRegionJson(payloads.get(d.file)):parseJson(payloads.get(d.file),JSON_CONTENT_LIMITS.liftedJsonBytes,'LIFTED_JSON_SIZE_LIMIT');
    // Native Stats may use arrays in legacy definitions. Other optional JSON
    // slot semantics are deferred; this is a syntax + coarse container check.
    check(object(v)||(key==='stats'&&Array.isArray(v)),'INVALID_JSON_ASSET_SHAPE');
    values.set(key,v);
  }
  const geo=geometryChecker();
  const liftedRegion=bundle.assets.regionsGeojson.mode==='file',regionGeo=liftedRegion?geometryChecker(JSON_CONTENT_LIMITS.regionPositions):geo;
  if(values.has('regionsGeojson')){const region=values.get('regionsGeojson');check(!Array.isArray(region.features)||region.features.length<=JSON_CONTENT_LIMITS.regionRows,'NATIVE_MAP_CATALOG_LIMIT');regionGeo.collection(region,['Polygon','MultiPolygon']);}
  if(values.has('citiesGeojson'))geo.collection(values.get('citiesGeojson'),['Point']);
  const world=bundle.data.world;
  check(object(world),'INVALID_WORLD_SHAPE');
  const unresolvedTiled=[];
  // No network access or automatic dependency resolution. Named tiled maps are
  // reported unresolved rather than treated as present or approved.
  const background=world.background;
  if(background!==undefined&&background!==null)check(object(background),'INVALID_MAP_DESCRIPTOR');
  const kind=background?.kind;
  if(kind!==undefined&&kind!==null&&kind!=='')check(['image','vector'].includes(kind),'INVALID_MAP_DESCRIPTOR');
  if(kind==='image'||kind==='vector'){
    check(values.has('backgroundData'),'MISSING_BACKGROUND_PAYLOAD');
    const count=mapPayload(values.get('backgroundData'),kind,geo,validBase64);
    if(background.tiled!=null){
      check(kind==='vector'&&count>0,'DETAILED_MAP_NEEDS_BASIC_MAP');
      tiledIdentity(background.tiled);
      unresolvedTiled.push('background');
    }
  }else{
    check(!values.has('backgroundData'),'ORPHAN_BACKGROUND_PAYLOAD');
    check(background?.tiled==null,'DETAILED_MAP_NEEDS_BASIC_MAP');
  }
  if(world.customCities===true)check(values.has('citiesGeojson'),'MISSING_CUSTOM_CITIES');
  const maps=world.ownBasemaps??[];
  check(Array.isArray(maps),'INVALID_OWN_MAPS');
  const ownPayloads=values.get('ownBasemapsData')??{};
  const ids=new Set(),used=new Set();
  for(const m of maps){
    check(object(m)&&typeof m.id==='string'&&m.id.length>0&&m.id.length<=256&&
      !['__proto__','constructor','prototype'].includes(m.id)&&
      ['image','vector','tiled'].includes(m.kind)&&!ids.has(m.id),'INVALID_OWN_MAP_DESCRIPTOR');
    ids.add(m.id);
    if(m.kind==='tiled'){
      check(!own(ownPayloads,m.id),'INVALID_TILED_MAP_DESCRIPTOR');
      tiledIdentity(m.tiled);
      unresolvedTiled.push('own:'+m.id);continue;
    }
    check(own(ownPayloads,m.id),'MISSING_OWN_MAP_PAYLOAD');
    mapPayload(ownPayloads[m.id],m.kind,geo,validBase64);
    used.add(m.id);
  }
  check(Object.keys(ownPayloads).every(id=>used.has(id)),'ORPHAN_OWN_MAP_PAYLOAD');
  return Object.freeze({status:'partial',jsonAssets:values.size,positions:geo.count()+(liftedRegion?regionGeo.count():0),
    unresolvedTiled:Object.freeze(unresolvedTiled),defaultSlots:Object.freeze(defaults),
    pendingBinary:Object.freeze(pendingBinary),nativeSemanticsVerified:false,mediaVerified:false,
    rightsVerified:false,dependenciesVerified:false});
}
