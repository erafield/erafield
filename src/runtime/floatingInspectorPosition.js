import { useEffect, useRef, useState } from "react";

export function fitInspectorPosition(point, size, viewport) {
    const inset=8;
    return {
        x:Math.min(Math.max(inset,point.x),Math.max(inset,viewport.width-size.width-inset)),
        y:Math.min(Math.max(inset,point.y),Math.max(inset,viewport.height-size.height-inset)),
    };
}
const viewportNow=()=>({width:window.innerWidth,height:window.innerHeight});

// Presentation-only, session-local position. Title text is the drag handle;
// flag, close, tabs, links and scroll content retain their native interactions.
export function useFloatingInspectorPosition(enabled, open) {
    const panelRef=useRef(null),gesture=useRef(null);
    const [position,setPosition]=useState(null);
    const fit=(point,rect)=>fitInspectorPosition(point,rect,viewportNow());
    useEffect(()=>{
        if(!enabled || !open)return undefined;
        const el=panelRef.current;
        if(!el)return undefined;
        const reconcile=()=>{
            const rect=el.getBoundingClientRect();
            setPosition(old=>{
                if(!old)return old;
                const next=fitInspectorPosition(old,rect,viewportNow());
                return old.x===next.x&&old.y===next.y?old:next;
            });
        };
        const observer=typeof ResizeObserver==="function"?new ResizeObserver(reconcile):null;
        observer?.observe(el);
        window.addEventListener("resize",reconcile);
        reconcile();
        return()=>{observer?.disconnect();window.removeEventListener("resize",reconcile);gesture.current=null;};
    },[enabled,open]);
    const move=event=>{
        const g=gesture.current;
        if(!enabled||!g||g.id!==event.pointerId)return;
        setPosition(fit({x:g.left+event.clientX-g.x,y:g.top+event.clientY-g.y},panelRef.current.getBoundingClientRect()));
    };
    return {
        panelRef,
        style:enabled&&position?{left:position.x,top:position.y,right:"auto"}:undefined,
        handle:enabled?{
            role:"group",tabIndex:0,"aria-label":"Move country details. Arrow keys move the window.",
            onPointerDown(event){
                if(event.button!==0||!event.isPrimary||gesture.current||!panelRef.current)return;
                event.preventDefault();
                const r=panelRef.current.getBoundingClientRect();
                gesture.current={id:event.pointerId,x:event.clientX,y:event.clientY,left:r.left,top:r.top};
                event.currentTarget.setPointerCapture(event.pointerId);
            },
            onPointerMove:move,
            onPointerUp(event){if(gesture.current?.id!==event.pointerId)return;move(event);gesture.current=null;},
            onPointerCancel(){gesture.current=null;},
            onLostPointerCapture(){gesture.current=null;},
            onKeyDown(event){
                const delta={ArrowLeft:[-16,0],ArrowRight:[16,0],ArrowUp:[0,-16],ArrowDown:[0,16]}[event.key];
                if(!delta||!panelRef.current)return;
                event.preventDefault();event.stopPropagation();
                const r=panelRef.current.getBoundingClientRect();
                setPosition(fit({x:r.left+delta[0],y:r.top+delta[1]},r));
            },
        }: {},
    };
}
