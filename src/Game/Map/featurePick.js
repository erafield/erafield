/*! erafield | A single explicit World Tools pick. AGPL-3.0-or-later. */
let pending=null;
export function armFeaturePick(handler){
    pending=handler;
    return ()=>{if(pending===handler)pending=null;};
}
export function consumeFeaturePick(lngLat,hitTest){
    if(!pending)return false;
    const take=pending;
    pending=null;
    try{take({lngLat,feature:hitTest()});}
    catch(error){take({error});}
    return true;
}