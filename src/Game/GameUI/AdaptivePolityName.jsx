import React,{useLayoutEffect,useRef} from "react";
// Text fitting is purely presentational. Never derive or change polity identity.
export default function AdaptivePolityName({name}){
 const host=useRef(null),label=useRef(null);
 useLayoutEffect(()=>{
  const box=host.current,el=label.current;if(!box||!el)return;
  let alive=true;
  const fit=()=>{if(!alive)return;const base=parseFloat(getComputedStyle(box).fontSize);if(!(base>0))return;const floor=Math.min(base,Math.max(10,base*.82));el.style.maxHeight="none";el.style.fontSize=base+"px";for(let n=base;n>=floor;n-=.5){el.style.fontSize=n+"px";if(el.scrollHeight<=box.clientHeight+1&&el.scrollWidth<=box.clientWidth+1)break;}if(parseFloat(el.style.fontSize)<floor)el.style.fontSize=floor+"px";el.style.maxHeight=box.clientHeight+"px";};
  fit();const observer=new ResizeObserver(fit);observer.observe(box);document.fonts?.ready?.then(fit).catch(()=>{});return()=>{alive=false;observer.disconnect();};
 },[name]);
 return <span ref={host} title={name} data-no-translate="" style={{flex:1,minWidth:0,height:"100%",display:"flex",alignItems:"center",fontFamily:"var(--ef-font-ui)",fontSize:".75rem",fontWeight:700,color:"var(--ef-text)",textAlign:"left"}}><span ref={label} style={{display:"block",width:"100%",lineHeight:1.16,overflow:"hidden",overflowWrap:"anywhere",whiteSpace:"normal"}}>{name}</span></span>;
}
