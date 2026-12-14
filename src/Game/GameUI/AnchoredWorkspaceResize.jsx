import React,{useLayoutEffect,useRef} from "react";
import {readWorkspaceSize,writeWorkspaceSize,resizeWorkspace,measuredWorkspaceSize} from "./anchoredWorkspaceLayout.js";
import "./anchoredWorkspace.css";
const storage=()=>{try{return window.localStorage;}catch{return null;}};
const apply=(node,size)=>{if(!node)return;for(const k of ["width","height"]){const v="--ef-workspace-user-"+k;Number.isFinite(size[k])?node.style.setProperty(v,size[k]+"px"):node.style.removeProperty(v);}};
export function useAnchoredWorkspace(key,enabled,open){
 const panelRef=useRef(null);
 useLayoutEffect(()=>{const node=panelRef.current;if(!node)return;apply(node,enabled?readWorkspaceSize(storage(),key):{});return ()=>apply(node,{});},[key,enabled,open]);
 return panelRef;
}
// Bottom-left is a fixed HUD anchor. Resize the TOP and RIGHT edges, never
// translate the window. Only the handles capture pointer input; map input
// elsewhere and the existing scroll/composer paths remain unchanged.
export function AnchoredWorkspaceHandles({panelRef,workspaceKey,shown}){
 const drag=useRef(null);
 const restore=()=>apply(panelRef.current,readWorkspaceSize(storage(),workspaceKey));
 function abort(){const d=drag.current;if(!d)return;drag.current=null;if(d.frame!==null)cancelAnimationFrame(d.frame);restore();}
 useLayoutEffect(()=>()=>{abort();},[workspaceKey,shown]);
 function down(e,axis){
  if(e.button!==0||!e.isPrimary||drag.current||!panelRef.current)return;
  e.preventDefault();e.stopPropagation();e.currentTarget.focus({preventScroll:true});
  const rect=panelRef.current.getBoundingClientRect();const before=readWorkspaceSize(storage(),workspaceKey);
  try{e.currentTarget.setPointerCapture(e.pointerId);}catch{return;}
  drag.current={id:e.pointerId,axis,x:e.clientX,y:e.clientY,start:{width:rect.width,height:rect.height},before,request:null,frame:null};
 }
 function move(e){const d=drag.current;if(!d||d.id!==e.pointerId)return;e.preventDefault();e.stopPropagation();d.request=resizeWorkspace(d.start,d.axis,e.clientX-d.x,e.clientY-d.y);
  if(d.frame===null)d.frame=requestAnimationFrame(()=>{d.frame=null;if(drag.current===d)apply(panelRef.current,{...d.before,...d.request});});
 }
 function finish(e){const d=drag.current;if(!d||d.id!==e.pointerId)return;e.preventDefault();e.stopPropagation();drag.current=null;if(d.frame!==null)cancelAnimationFrame(d.frame);
  const node=panelRef.current;if(d.request&&node){apply(node,{...d.before,...d.request});const measured=measuredWorkspaceSize(d.request,node.getBoundingClientRect(),d.before);writeWorkspaceSize(storage(),workspaceKey,measured);apply(node,measured);}
 }
 function reset(axis){const next=readWorkspaceSize(storage(),workspaceKey);if(axis!=="height")delete next.width;if(axis!=="width")delete next.height;writeWorkspaceSize(storage(),workspaceKey,next);apply(panelRef.current,next);}
 function keyboard(e,axis){
  if(drag.current)return;
  if(e.key==="Home"){e.preventDefault();e.stopPropagation();reset(axis);return;}
  const dx=axis!=="height"?(e.key==="ArrowRight"?1:e.key==="ArrowLeft"?-1:0):0,dy=axis!=="width"?(e.key==="ArrowDown"?1:e.key==="ArrowUp"?-1:0):0;
  if(!dx&&!dy)return;e.preventDefault();e.stopPropagation();const node=panelRef.current;if(!node)return;
  const before=readWorkspaceSize(storage(),workspaceKey),rect=node.getBoundingClientRect(),step=e.shiftKey?64:16,request=resizeWorkspace(rect,dx&&dy?"both":dx?"width":"height",dx*step,dy*step);
  apply(node,{...before,...request});const measured=measuredWorkspaceSize(request,node.getBoundingClientRect(),before);writeWorkspaceSize(storage(),workspaceKey,measured);apply(node,measured);
 }
 if(!shown)return null;
 return <>{[["height","Resize panel height"],["width","Resize panel width"],["both","Resize panel width and height"]].map(([axis,label])=><button key={axis} type="button" className={"ef-workspace-resize ef-workspace-resize-"+axis} aria-label={label+"; arrow keys adjust, Home resets"} title={label+" (double-click to reset)"} onPointerDown={e=>down(e,axis)} onPointerMove={move} onPointerUp={finish} onPointerCancel={abort} onLostPointerCapture={abort} onKeyDown={e=>keyboard(e,axis)} onDoubleClick={e=>{e.preventDefault();e.stopPropagation();reset(axis);}} onClick={e=>e.stopPropagation()}/>)}</>;
}
