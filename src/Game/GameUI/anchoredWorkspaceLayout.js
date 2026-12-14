// Device-local, presentation-only dimensions. No campaign or account state.
const keys=new Set(["diplomacy","institutions","dispatch-standard","dispatch-expanded","dispatch-compact"]);
export const workspaceSizeKey=key=>keys.has(key)?"erafield-workspace-size-v1:"+key:null;
const valid=n=>Number.isSafeInteger(n)&&n>=80&&n<=16384;
export function readWorkspaceSize(storage,key){
 try{const id=workspaceSizeKey(key);if(!id)return {};const x=JSON.parse(storage?.getItem(id)??"null");if(!x||typeof x!=="object"||Array.isArray(x))return {};return Object.fromEntries(["width","height"].filter(k=>valid(x[k])).map(k=>[k,x[k]]));}catch{return {};}
}
export function writeWorkspaceSize(storage,key,size){
 try{const id=workspaceSizeKey(key);if(!id||!storage)return false;const x=Object.fromEntries(["width","height"].filter(k=>valid(size?.[k])).map(k=>[k,size[k]]));if(Object.keys(x).length)storage?.setItem(id,JSON.stringify(x));else storage?.removeItem(id);return true;}catch{return false;}
}
export function resizeWorkspace(start,axis,dx,dy){
 const size={};
 if(axis==="width"||axis==="both")size.width=Math.max(80,Math.min(16384,Math.round(start.width+dx)));
 if(axis==="height"||axis==="both")size.height=Math.max(80,Math.min(16384,Math.round(start.height-dy)));
 return size;
}
export function measuredWorkspaceSize(request,rect,previous){
 const result={...previous};for(const k of ["width","height"])if(Object.hasOwn(request,k)&&valid(Math.round(rect[k])))result[k]=Math.round(rect[k]);return result;
}
