// Read-only alpha account and catalogue API composition.
// No network listener, database credentials, writes, or user signup.
import {createAlphaReadSurfaces} from './alphaReadSurfaces.mjs';
import {createAccountSessionReadService} from './accountSessionReadService.mjs';
export function createAlphaAccountReadService(config){
 const surfaces=createAlphaReadSurfaces(config);
 return createAccountSessionReadService(surfaces);
}
