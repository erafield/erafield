import {useEffect,useRef,useState} from "react";
import {browserPublishedCoverStore} from "../../runtime/erafieldPublishedCoverStore.js";

export function PublishedCover({row,children,className,alt,revision}){
 const ref=useRef(null),[result,setResult]=useState(null),[visible,setVisible]=useState(()=>typeof IntersectionObserver!=="function");
 const {scenarioId,versionId}=row,store=browserPublishedCoverStore(),id=scenarioId+"."+versionId+"/"+(revision??row.updatedAt??"");
 const disabled=row.distributable===false;
 useEffect(()=>{
  const el=ref.current;if(!el)return;
  if(typeof IntersectionObserver!=="function")return;
  const observer=new IntersectionObserver(entries=>{if(entries.some(e=>e.isIntersecting)){setVisible(true);observer.disconnect();}},{rootMargin:"200px"});
  observer.observe(el);return()=>observer.disconnect();
 },[]);
 useEffect(()=>{
  if(!visible||disabled||!store)return;
  const abort=new AbortController();
  void store.read({scenarioId,versionId,updatedAt:revision===undefined?row.updatedAt:undefined},abort.signal).then(value=>{if(!abort.signal.aborted)setResult({id,value});});
  return()=>abort.abort();
 },[id,visible,disabled,store,scenarioId,versionId,row.updatedAt,revision]);
 const cached=disabled?undefined:store?.peek(row),settled=result?.id===id;
 const value=disabled?null:cached!==undefined?cached:settled?result.value:undefined;
 const loading=!disabled&&!!store&&value===undefined&&!settled,unavailable=!disabled&&value===undefined&&(!store||settled);
 return <div ref={ref} className={className} data-artwork={value?true:undefined} data-cover-state={loading?"loading":unavailable?"unavailable":value?"ready":"absent"} aria-busy={loading||undefined} aria-label={loading?"Loading cover artwork":unavailable?"Cover artwork unavailable":undefined}>
  {value?<img src={"data:image/jpeg;base64,"+value.base64} alt={alt??("Cover for "+row.title)} width={value.width} height={value.height}/>:loading||unavailable?null:children}
 </div>;
}
