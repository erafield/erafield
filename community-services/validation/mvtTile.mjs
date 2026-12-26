// Narrow MVT 2 wire/schema/command evidence. Source: Mapbox Vector Tile
// specification 2.1 and actual native @mapbox/vector-tile 3.0.0 reader.
// No generic protobuf object materialization, geometry topology or projection.
export const MVT_LIMITS=Object.freeze({tileBytes:8_000_000,layers:512,features:250_000,keys:65_536,values:250_000,stringBytes:1_000_000,nameBytes:256,
 tileWireValues:4_000_000,aggregateWireValues:64_000_000,tilePositions:1_000_000,aggregatePositions:16_000_000,aggregateFeatures:4_000_000});
const L=MVT_LIMITS;
const check=(v,code)=>{if(!v)throw Object.assign(Error(code),{code});};
const unsupported=code=>{throw Object.assign(Error(code),{code});};
const utf8=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true});
const MAX=BigInt(Number.MAX_SAFE_INTEGER);
const sint=v=>(v&1)?-(v+1)/2:v/2;
function cursor(b,charge){
 let pos=0;
 const read32=()=>{
  charge();let v=0;
  for(let i=0;i<5;i++){
   check(pos<b.length,'MVT_TRUNCATED_VARINT');const byte=b[pos++];
   check(i<4||byte<=15,'MVT_UINT32_OVERFLOW');v+=(byte&127)*2**(7*i);
   if(!(byte&128)){check(i===0||(byte&127)!==0,'MVT_NONCANONICAL_VARINT');return v;}
  }
  check(false,'MVT_UINT32_OVERFLOW');
 };
 const read64=()=>{
  charge();let v=0n;
  for(let i=0;i<10;i++){
   check(pos<b.length,'MVT_TRUNCATED_VARINT');const byte=b[pos++];
   check(i<9||byte<=1,'MVT_UINT64_OVERFLOW');v|=BigInt(byte&127)<<BigInt(7*i);
   if(!(byte&128)){check(i===0||(byte&127)!==0,'MVT_NONCANONICAL_VARINT');return v;}
  }
  check(false,'MVT_UINT64_OVERFLOW');
 };
 const take=n=>{check(n<=b.length-pos,'MVT_FIELD_RANGE');const out=b.subarray(pos,pos+n);pos+=n;return out;};
 const field=()=>{const v=read32(),id=Math.floor(v/8),wire=v%8;check(id>0&&[0,1,2,5].includes(wire),'MVT_INVALID_WIRE_TAG');return {id,wire};};
 return {read32,read64,field,bytes:()=>take(read32()),take,done:()=>pos===b.length,remaining:()=>b.length-pos};
}
function text(b,max){check(b.length<=max,'MVT_STRING_LIMIT');try{return utf8.decode(b);}catch{check(false,'MVT_INVALID_UTF8');}}
function expect(wire,want){check(wire===want,'MVT_WIRE_TYPE_MISMATCH');}
function single(seen,id){check(!seen.has(id),'MVT_DUPLICATE_SINGULAR_FIELD');seen.add(id);}
function geometry(b,type,charge,addPositions){
 const c=cursor(b,charge);let x=0,y=0,positions=0,parts=0;
 const command=(id,min,max=min)=>{
  const v=c.read32(),count=Math.floor(v/8);
  check(v%8===id&&count>=min&&count<=max,'MVT_GEOMETRY_COMMAND');
  return count;
 };
 const coords=(n,line)=>{
  check(n<=Math.floor(c.remaining()/2),'MVT_GEOMETRY_PARAMETER_COUNT');
  addPositions(n);positions+=n;
  for(let i=0;i<n;i++){
   const a=c.read32(),b=c.read32();check(a!==0xffffffff&&b!==0xffffffff,'MVT_GEOMETRY_DELTA_RANGE');
   check(!line||a!==0||b!==0,'MVT_ZERO_LENGTH_SEGMENT');x+=sint(a);y+=sint(b);
   check(Number.isSafeInteger(x)&&Number.isSafeInteger(y)&&Math.abs(x)<=0x7fffffff&&Math.abs(y)<=0x7fffffff,'MVT_GEOMETRY_CURSOR_RANGE');
  }
 };
 if(type===1){const n=command(1,1,0x1fffffff);coords(n,false);parts=n;check(c.done(),'MVT_GEOMETRY_COMMAND');}
 else while(!c.done()){
  command(1,1);coords(1,false);coords(command(2,type===2?1:2,0x1fffffff),true);
  if(type===3)command(7,1);parts++;
 }
 check(positions>0&&parts>0,'MVT_EMPTY_GEOMETRY');return {positions,parts};
}
function value(b,charge,stats){
 const c=cursor(b,charge);check(!c.done(),'MVT_EMPTY_VALUE');
 const {id,wire}=c.field();
 let decoded;
 if(id===1){expect(wire,2);decoded=text(c.bytes(),L.stringBytes);}
 else if(id===2){expect(wire,5);decoded=c.take(4).readFloatLE();check(Number.isFinite(decoded),'MVT_NONFINITE_VALUE');}
 else if(id===3){expect(wire,1);decoded=c.take(8).readDoubleLE();check(Number.isFinite(decoded),'MVT_NONFINITE_VALUE');}
 else if([4,5,6].includes(id)){
  expect(wire,0);const v=c.read64(),n=id===4?BigInt.asIntN(64,v):id===6?((v>>1n)^-(v&1n)):v;
  if(n>MAX||n< -MAX){stats.unsafeIntegerValues++;decoded=n;}else decoded=Number(n);
 }else if(id===7){expect(wire,0);const n=c.read32();check(n<=1,'MVT_INVALID_BOOLEAN');decoded=n===1;}
 else unsupported('MVT_UNSUPPORTED_FIELD');
 check(c.done(),'MVT_MULTIPLE_VALUE_FIELDS');
 return decoded;
}
function feature(b,keys,values,charge,addPositions,stats,projection=null,dictionary=null){
 const c=cursor(b,charge),seen=new Set();let type=null,geom=null,tags=null;
 while(!c.done()){
  const {id,wire}=c.field();
  if(id===1){single(seen,id);expect(wire,0);if(c.read64()>MAX)stats.unsafeFeatureIds++;}
  else if(id===2||id===4){
   // Native reader accepts packed fields; multiple geometry segments are
   // last-wins there. Deliberately do not claim support for that encoding.
   if(wire===0||seen.has(id))unsupported('MVT_UNSUPPORTED_PACKING');
   single(seen,id);expect(wire,2);if(id===2)tags=c.bytes();else geom=c.bytes();
  }else if(id===3){single(seen,id);expect(wire,0);type=c.read32();}
  else unsupported('MVT_UNSUPPORTED_FIELD');
 }
 check(type!==null&&geom!==null,'MVT_MISSING_FEATURE_FIELDS');
 if(type===0)unsupported('MVT_UNSUPPORTED_GEOMETRY_TYPE');
 check([1,2,3].includes(type),'MVT_INVALID_GEOMETRY_TYPE');
 const selected=projection?Object.create(null):null;
 if(tags!==null){
  const t=cursor(tags,charge),used=new Set();
  while(!t.done()){
   const k=t.read32();check(!t.done(),'MVT_ODD_TAG_COUNT');const v=t.read32();
   check(k<keys.length&&v<values,'MVT_TAG_INDEX_RANGE');
   check(!used.has(keys[k]),'MVT_DUPLICATE_FEATURE_KEY');used.add(keys[k]);stats.tagPairs++;
   if(selected&&projection.keys.has(keys[k]))selected[keys[k]]=dictionary[v];
  }
 }
 const g=geometry(geom,type,charge,addPositions);
 stats.positions+=g.positions;stats.geometryParts+=g.parts;stats.geometryTypes[type]++;
 projection?.observe(type,selected);
}
function layer(b,charge,addPositions,addFeature,stats,projection=null){
 const c=cursor(b,charge),seen=new Set(),keys=[],keyNames=new Set(),features=[];let values=0,name=null,version=null,extent=null;const dictionary=projection?[]:null;
 while(!c.done()){
  const {id,wire}=c.field();
  if(id===1){single(seen,id);expect(wire,2);name=text(c.bytes(),L.nameBytes);check(name.length>0,'MVT_EMPTY_LAYER_NAME');}
  else if(id===2){expect(wire,2);check(features.length<L.features,'MVT_FEATURE_LIMIT');addFeature();features.push(c.bytes());}
  else if(id===3){expect(wire,2);check(keys.length<L.keys,'MVT_KEY_LIMIT');const k=text(c.bytes(),L.nameBytes);check(!keyNames.has(k),'MVT_DUPLICATE_DICTIONARY_KEY');keyNames.add(k);keys.push(k);}
  else if(id===4){expect(wire,2);check(++values<=L.values,'MVT_VALUE_LIMIT');const decoded=value(c.bytes(),charge,stats);if(dictionary)dictionary.push(decoded);}
  else if(id===5||id===15){single(seen,id);expect(wire,0);const v=c.read32();if(id===5)extent=v;else version=v;}
  else unsupported('MVT_UNSUPPORTED_FIELD');
 }
 check(name!==null&&version!==null,'MVT_MISSING_LAYER_FIELDS');
 if(version!==2)unsupported('MVT_UNSUPPORTED_LAYER_VERSION');
 if(extent===null)stats.defaultedExtents++;
 else check(extent>0&&extent<=0x7fffffff,'MVT_EXTENT_RANGE');
 stats.layers++;stats.features+=features.length;stats.keys+=keys.length;stats.values+=values;
 for(const f of features)feature(f,keys,values,charge,addPositions,stats,projection?.layer===name?projection:null,dictionary);
 return name;
}
export function createMvtTileInspector({maxWireValues=L.aggregateWireValues,maxPositions=L.aggregatePositions,maxFeatures=L.aggregateFeatures}={}){
 check(Number.isSafeInteger(maxWireValues)&&maxWireValues>0&&maxWireValues<=L.aggregateWireValues&&Number.isSafeInteger(maxPositions)&&maxPositions>0&&maxPositions<=L.aggregatePositions&&Number.isSafeInteger(maxFeatures)&&maxFeatures>0&&maxFeatures<=L.aggregateFeatures,'INVALID_MVT_LIMITS');
 let wireTotal=0,positionTotal=0,featureTotal=0;
 return (input,projection=null)=>{
  check(Buffer.isBuffer(input)&&input.length<=L.tileBytes,'MVT_TILE_SIZE');
  let wireValues=0,positions=0,features=0;
  const charge=()=>check(++wireValues<=L.tileWireValues&&++wireTotal<=maxWireValues,'MVT_WIRE_VALUE_LIMIT');
  const addPositions=n=>{positions+=n;positionTotal+=n;check(positions<=L.tilePositions&&positionTotal<=maxPositions,'MVT_POSITION_LIMIT');};
  const addFeature=()=>check(++features<=L.features&&++featureTotal<=maxFeatures,'MVT_FEATURE_LIMIT');
  const stats={layers:0,features:0,keys:0,values:0,tagPairs:0,positions:0,geometryParts:0,geometryTypes:{1:0,2:0,3:0},defaultedExtents:0,unsafeFeatureIds:0,unsafeIntegerValues:0};
  const names=new Set(),c=cursor(input,charge);
  while(!c.done()){
   const {id,wire}=c.field();if(id!==3)unsupported('MVT_UNSUPPORTED_FIELD');
   expect(wire,2);check(names.size<L.layers,'MVT_LAYER_LIMIT');
   const name=layer(c.bytes(),charge,addPositions,addFeature,stats,projection);
   check(!names.has(name),'MVT_DUPLICATE_LAYER_NAME');names.add(name);
  }
  return Object.freeze({...stats,geometryTypes:Object.freeze(stats.geometryTypes),wireValues,layerNames:Object.freeze([...names])});
 };
}
export const inspectMvtTile=input=>createMvtTileInspector()(input);
