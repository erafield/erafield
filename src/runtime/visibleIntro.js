// The introduction must be presented, not merely mounted or timed in a
// hidden window. Count visible foreground frames after the identity settles.
export const INTRO_VISIBLE_MS = 1400;
export const MAX_PRESENTED_FRAME_MS = 100;

export function scheduleVisibleIntro({ document:doc, requestFrame, cancelFrame, isPresented, onVisible, onComplete }) {
    let frame=null, completed=false, disposed=false, elapsed=0, previous=null;
    const visible=()=>doc.visibilityState==="visible";
    function cancel(){
        if(frame!==null)cancelFrame(frame);
        frame=null;elapsed=0;previous=null;
    }
    function tick(now){
        frame=null;
        if(disposed||completed||!visible())return;
        if(isPresented()){
            if(previous!==null && Number.isFinite(now))
                elapsed+=Math.max(0,Math.min(MAX_PRESENTED_FRAME_MS,now-previous));
            previous=Number.isFinite(now)?now:null;
        }else{
            // Lost foreground visibility must not consume the entrance.
            elapsed=0;previous=null;
        }
        if(elapsed>=INTRO_VISIBLE_MS){
            completed=true;
            doc.removeEventListener("visibilitychange",reconcile);
            onComplete();
            return;
        }
        frame=requestFrame(tick);
    }
    function reconcile(){
        if(disposed||completed)return;
        cancel();onVisible(false);
        if(!visible())return;
        frame=requestFrame(()=>{
            frame=requestFrame(()=>{
                frame=null;
                if(disposed||!visible())return;
                onVisible(true);
                frame=requestFrame(tick);
            });
        });
    }
    doc.addEventListener("visibilitychange",reconcile);
    reconcile();
    return ()=>{
        disposed=true;cancel();
        doc.removeEventListener("visibilitychange",reconcile);
    };
}
