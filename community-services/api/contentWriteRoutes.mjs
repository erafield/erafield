// Shared exact writer route classifier. No admission or authorization grant.
// The cloud package path also has a GET read owner; method dispatch must
// preserve that existing contentReadRoute boundary.
import {uuid} from './contentWriterContracts.mjs';
import {WORKSHOP_ARTWORK_RESERVE_LIMIT} from './ordinaryWorkshopContracts.mjs';
export function contentWriteRoute(path,ordinaryWorkshop=false){
 if(typeof path!=='string')return null;
 if(ordinaryWorkshop===true&&path==='/v1/flags/activity')return Object.freeze({kind:'flag',op:'activity',method:'POST',limit:512,media:'application/json'});
 if(ordinaryWorkshop===true&&path==='/v1/flags/publish')return Object.freeze({kind:'flag',op:'publish',method:'POST',limit:2_690_000,media:'application/json'});
 if(ordinaryWorkshop===true&&path.startsWith('/v1/me/cloud/portable/')){
  const id=path.slice('/v1/me/cloud/portable/'.length);
  if(uuid(id))return Object.freeze({kind:'portable',op:'upload',method:'PUT',id,limit:50_000_000,media:'application/zip'});
 }
 if(ordinaryWorkshop===true&&path==='/v1/workshop/publications/reserve-artwork')return Object.freeze({kind:'workshop',op:'reserve',artwork:true,method:'POST',limit:WORKSHOP_ARTWORK_RESERVE_LIMIT,media:'application/json'});
 for(const [kind,prefix] of [['workshop','/v1/workshop/publications'],['cloud','/v1/me/cloud/revisions']]){
  if(path===prefix+'/reserve')return Object.freeze({kind,op:'reserve',method:'POST',limit:16384,media:'application/json'});
  const suffix=path.startsWith(prefix+'/')?path.slice(prefix.length+1):null;
  if(suffix===null)continue;
  const a=suffix.split('/');
  if(a.length===2&&uuid(a[0])&&a[1]==='package')return Object.freeze({kind,op:'upload',method:'PUT',id:a[0],limit:50_000_000,media:'application/zip'});
  if(a.length===2&&a[0]==='attempts'&&uuid(a[1]))return Object.freeze({kind,op:'attempt',method:'GET',id:a[1],limit:0,media:null});
 }
 return null;
}
