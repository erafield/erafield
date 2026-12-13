import test from "node:test";
import assert from "node:assert/strict";
import { scheduleVisibleIntro, INTRO_VISIBLE_MS } from "./visibleIntro.js";

function fixture(initial="hidden"){
    let clock=0,id=0,finished=0,visible=false,presented=false;
    const frames=new Map(),listeners=new Set();
    const doc={visibilityState:initial,addEventListener:(_,fn)=>listeners.add(fn),removeEventListener:(_,fn)=>listeners.delete(fn)};
    const dispose=scheduleVisibleIntro({
        document:doc,
        requestFrame:fn=>{frames.set(++id,fn);return id;},
        cancelFrame:i=>frames.delete(i),
        isPresented:()=>presented&&visible,
        onVisible:v=>{visible=v;},
        onComplete:()=>{finished++;},
    });
    function paint(ms=20){
        clock+=ms;
        const batch=[...frames.values()];frames.clear();
        batch.forEach(fn=>fn(clock));
    }
    return {dispose,frames,listeners,paint,
        visibility:v=>{doc.visibilityState=v;for(const fn of [...listeners])fn();},
        presentation:v=>{presented=v;},
        advance:ms=>{clock+=ms;},
        presentFor:ms=>{while(ms>0){const step=Math.min(ms,20);paint(step);ms-=step;}},
        get finished(){return finished;},get visible(){return visible;},
    };
}
test("hidden time and unpresented animation cannot consume the introduction",()=>{
    const f=fixture();f.advance(10000);assert.equal(f.finished,0);assert.equal(f.visible,false);
    f.visibility("visible");f.paint();assert.equal(f.visible,false);f.paint();assert.equal(f.visible,true);
    f.presentFor(5000);assert.equal(f.finished,0);
    f.presentation(true);f.paint();f.presentFor(INTRO_VISIBLE_MS-1);assert.equal(f.finished,0);
    f.presentFor(1);assert.equal(f.finished,1);assert.equal(f.listeners.size,0);
    f.visibility("hidden");f.visibility("visible");f.presentFor(10000);assert.equal(f.finished,1);
    f.dispose();
});
test("a long task cannot satisfy visible hold without sustained frames",()=>{
    const f=fixture("visible");f.paint();f.paint();f.presentation(true);f.paint();
    f.advance(10000);assert.equal(f.finished,0);f.paint();assert.equal(f.finished,0);
    f.presentFor(INTRO_VISIBLE_MS-100);assert.equal(f.finished,1);
});
test("minimization interrupts and restarts the entrance",()=>{
    const f=fixture("visible");f.paint();f.paint();f.presentation(true);f.paint();f.presentFor(1000);
    f.visibility("hidden");f.advance(10000);assert.equal(f.finished,0);assert.equal(f.visible,false);
    f.visibility("visible");f.paint();f.paint();f.paint();f.presentFor(INTRO_VISIBLE_MS-1);
    assert.equal(f.finished,0);f.presentFor(1);assert.equal(f.finished,1);
});
test("a foreground overlay or unsettled identity resets presented time",()=>{
    const f=fixture("visible");f.paint();f.paint();f.presentation(true);f.paint();f.presentFor(1000);
    f.presentation(false);f.paint();f.presentFor(2000);assert.equal(f.finished,0);
    f.presentation(true);f.paint();f.presentFor(INTRO_VISIBLE_MS-1);assert.equal(f.finished,0);
    f.presentFor(1);assert.equal(f.finished,1);
});
test("unmount cancels pending frame and removes listener",()=>{
    for(const painted of [false,true]){
        const f=fixture("visible");if(painted){f.paint();f.paint();f.presentation(true);f.paint();}
        f.dispose();f.presentFor(10000);
        assert.equal(f.finished,0);assert.equal(f.frames.size,0);assert.equal(f.listeners.size,0);
    }
});
