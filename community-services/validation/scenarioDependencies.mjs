// Dependency inventory only, called after the SAME immutable ZIP snapshot
// passes structure, CRC and partial JSON/map checks. No URL lookup.
const own=(o,k)=>Object.hasOwn(o,k);
function check(ok,code){if(!ok)throw Object.assign(Error(code),{code});}
const slug=v=>typeof v==='string'&&v.length>=1&&v.length<=64&&/^[a-z0-9][a-z0-9-]*$/.test(v)&&!(/[^a-z0-9-]/.test(v));
const digest=v=>typeof v==='string'&&v.length===64&&/^[a-f0-9]+$/.test(v);
function tiled(t,slot){
 // Legacy descriptors may carry hubUrl and presentation metadata. Never
 // transport them into resolver inputs. Identity is exact, not normalized.
 check(t&&typeof t==='object'&&!Array.isArray(t),'INVALID_TILED_MAP_DESCRIPTOR');
 const named=own(t,'id')&&own(t,'version')&&!own(t,'hash')&&slug(t.id)&&Number.isSafeInteger(t.version)&&t.version>=1;
 const hashed=own(t,'hash')&&!own(t,'id')&&!own(t,'version')&&digest(t.hash);
 check(named||hashed,'INVALID_TILED_MAP_DESCRIPTOR');
 return Object.freeze({slot,...(named?{kind:'named',id:t.id,version:t.version}:{kind:'hash',sha256:t.hash})});
}
export function collectScenarioDependencyRequirements(bundle){
 const defaults=Object.keys(bundle.assets).filter(k=>bundle.assets[k].mode==='default').sort();
 const world=bundle.data.world,maps=[];
 if(world.background?.tiled!=null)maps.push(tiled(world.background.tiled,'background'));
 for(const m of world.ownBasemaps??[])if(m.kind==='tiled')maps.push(tiled(m.tiled,'own:'+m.id));
 check(maps.length<=64,'TILED_DEPENDENCY_LIMIT');
 // Native music references are a separate unresolved dependency domain.
 // Never silently treat omitted media as available or fetch inherited URLs.
 const other=[];
 const music=bundle.scenario.music,channels=['loading','game','atWar','battle'];
 // Native empty playlist descriptor has no audio dependencies. Preserve
 // rejection of every nonempty/unknown descriptor, even when volume is zero.
 const silent=music&&typeof music==='object'&&!Array.isArray(music)&&Object.keys(music).length===5&&channels.every(k=>Array.isArray(music[k])&&music[k].length===0)&&music.volume&&typeof music.volume==='object'&&!Array.isArray(music.volume)&&Object.keys(music.volume).length===4&&channels.every(k=>music.volume[k]===0);
 if(own(bundle.scenario,'music')&&music!==null&&!silent)other.push('scenario.music');
 return Object.freeze({schema:'erafield-scenario-dependencies/1',defaultSlots:Object.freeze(defaults),
  tiled:Object.freeze(maps),unsupported:Object.freeze(other),complete:false});
}
