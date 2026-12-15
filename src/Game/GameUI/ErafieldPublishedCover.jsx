import {useEffect,useRef,useState} from "react";
import {CATALOGUE_DESKTOP_ORIGIN,CATALOGUE_WEB_ORIGINS,parsePublicCatalogueTarget,readPublicCatalogueResponse} from "../../../server/erafieldPublicCatalogueContract.js";
// Batch up to eight visible exact version identities per request, serially,
// rather than spending the production rate budget on individual cards.
let waiting=[],timer=null,running=false;
function enqueue(item){waiting.push(item);if(!running&&timer===null)timer=setTimeout(flush,30);}
async function flush(){
 timer=null;if(running)return;running=true;
 try{while(waiting.length){waiting=waiting.filter(x=>!x.signal.aborted);if(!waiting.length)break;
 const group=[];const keys=new Set();
 for(const x of waiting){if(keys.has(x.key)||keys.size<8){group.push(x);keys.add(x.key);}}
 waiting=waiting.filter(x=>!group.includes(x));const origin=location.origin;
 try{const raw="/v1/workshop/covers?"+new URLSearchParams({targets:[...keys].join(",")}),target=parsePublicCatalogueTarget(raw),url=origin+raw;const response=await fetch(url,{headers:{Accept:"application/json"},credentials:"omit",cache:"no-store",redirect:"error",signal:AbortSignal.timeout(10000)});const result=await readPublicCatalogueResponse(response,url,target),byKey=new Map(result.items.map(x=>[x.scenarioId+"."+x.versionId,x.cover]));for(const x of group)if(!x.signal.aborted)x.apply(byKey.get(x.key)??null);}catch{}
 }}finally{running=false;if(waiting.length&&timer===null)timer=setTimeout(flush,30);}
}
export function PublishedCover({row,children,className,alt,revision}){
 const ref=useRef(null),[cover,setCover]=useState(null),[visible,setVisible]=useState(false);
 const key=row.scenarioId+"."+row.versionId,id=key+"/"+(revision??row.updatedAt??"");
 useEffect(()=>{const el=ref.current;if(!el)return;const observer=new IntersectionObserver(entries=>{if(entries.some(e=>e.isIntersecting)){setVisible(true);observer.disconnect();}});observer.observe(el);return()=>observer.disconnect();},[]);
 useEffect(()=>{setCover(null);if(!visible||row.distributable===false)return;const origin=location.origin;if(origin!==CATALOGUE_DESKTOP_ORIGIN&&!CATALOGUE_WEB_ORIGINS.includes(origin))return;const abort=new AbortController();enqueue({key,signal:abort.signal,apply:value=>setCover({id,value})});return()=>abort.abort();},[id,visible,row.distributable]);
 const actual=cover?.id===id?cover.value:null;
 return <div ref={ref} className={className} data-artwork={actual?true:undefined}>{actual?<img src={"data:image/jpeg;base64,"+actual.base64} alt={alt??("Cover for "+row.title)} width={actual.width} height={actual.height}/>:children}</div>;
}
