import { useRef } from "react";

// Only a deliberate gesture that begins and ends on the backdrop can close
// a modal. Native dialog backdrops retarget pointer events to the dialog.
export function isBackdropPoint(event, nativeDialog = false) {
    if (event.target !== event.currentTarget) return false;
    if (!nativeDialog) return true;
    const r = event.currentTarget.getBoundingClientRect();
    return event.clientX < r.left || event.clientX > r.right ||
        event.clientY < r.top || event.clientY > r.bottom;
}
export function createBackdropDismissHandlers(gesture, onDismiss, { enabled = true, nativeDialog = false } = {}) {
    const outside = event => enabled && isBackdropPoint(event, nativeDialog);
    const near = (event, start) => Math.hypot(event.clientX-start.x,event.clientY-start.y) <= 8;
    return {
        onPointerDown(event) {
            gesture.current = outside(event) && event.button === 0 && event.isPrimary
                ? { id:event.pointerId,x:event.clientX,y:event.clientY,ready:false } : null;
        },
        onPointerMove(event) {
            const start=gesture.current;
            if(start && (event.pointerId!==start.id || !near(event,start))) gesture.current=null;
        },
        onPointerCancel() { gesture.current=null; },
        onPointerUp(event) {
            const start=gesture.current;
            if(start && event.pointerId===start.id && near(event,start) && outside(event)) start.ready=true;
            else gesture.current=null;
        },
        onClick(event) {
            const start=gesture.current;
            gesture.current=null;
            if(!start?.ready || !near(event,start) || !outside(event)) return;
            event.preventDefault();
            event.stopPropagation();
            onDismiss?.();
        },
    };
}

export function useBackdropDismiss(onDismiss, options) {
    const gesture=useRef(null);
    const dispatch=(name,event)=>createBackdropDismissHandlers(gesture,onDismiss,options)[name](event);
    return {
        onPointerDown:event=>dispatch("onPointerDown",event),
        onPointerMove:event=>dispatch("onPointerMove",event),
        onPointerCancel:event=>dispatch("onPointerCancel",event),
        onPointerUp:event=>dispatch("onPointerUp",event),
        onClick:event=>dispatch("onClick",event),
    };
}
