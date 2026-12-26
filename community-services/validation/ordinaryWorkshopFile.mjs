import {createHash} from 'node:crypto';
import {inspectOrdinaryWorkshopZip} from './zipEnvelope.mjs';
import {parseOrdinaryScenarioJson,assertOrdinaryScenarioBundle} from './ordinaryScenarioJson.mjs';
export const workshopMediaType=v=>v==='application/json'||v==='application/zip';
export async function inspectOrdinaryWorkshopFile(input,mediaType){
 try{
  if(!(input instanceof Uint8Array)||input.byteLength<1||input.byteLength>50_000_000||!workshopMediaType(mediaType))throw Error('INVALID_SCENARIO_FILE');
  const bytes=Buffer.from(input),sha256=createHash('sha256').update(bytes).digest('hex');
  if(mediaType==='application/zip')await inspectOrdinaryWorkshopZip(bytes);
  else assertOrdinaryScenarioBundle(parseOrdinaryScenarioJson(bytes));
  return Object.freeze({bytes:bytes.length,sha256,mediaType});
 }catch{throw Object.assign(Error('INVALID_SCENARIO_FILE'),{code:'INVALID_SCENARIO_FILE'});}
}
