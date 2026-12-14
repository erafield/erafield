// MAIN-owned native lifetime fence. Instantiate exactly once for the admitted
// profile. No worker construction, generic RPC or renderer-facing authority.
import {randomBytes} from "node:crypto";
import {createNativeLifecycleProjection} from "./erafieldAccountLifecycleProjection.mjs";
const exact=(v,k)=>v&&typeof v==="object"&&!Array.isArray(v)&&Object.keys(v).length===k.length&&k.every(x=>Object.hasOwn(v,x));
export function createAuthLaneOwnerFence(){
 let active=null;
 function reserve(){
  if(active)throw Error("AUTH_LANE_OWNER_NOT_RELEASED");
  let worker=null,gate=null,dead=false,closed=false,seq=0,frameEpoch=0,delivery=0,exitResolve,closePromise;
  const epoch=randomBytes(16).toString("hex"),projection=createNativeLifecycleProjection(),exited=new Promise(r=>exitResolve=r);
  const slot={};
  active=slot;
  function fence(){if(closed)return;closed=true;frameEpoch++;projection.clear();gate?.revoke();}
  function bind(w,g){
   if(active!==slot||worker||closed||!w||typeof w.once!=="function"||typeof w.terminate!=="function"||typeof g?.revoke!=="function")throw Error("INVALID_AUTH_LANE_OWNER");
   worker=w;gate=g;
   w.once("error",fence);
   w.once("exit",()=>{fence();dead=true;if(active===slot)active=null;exitResolve(true);});
  }
  // Release only if no Worker constructor was entered. Caller explicitly
  // attests the launch did not occur; after bind only exit releases the slot.
  function abandonBeforeLaunch(){if(worker||active!==slot)throw Error("AUTH_LANE_OWNER_NOT_RELEASED");fence();dead=true;active=null;exitResolve(true);}
  function close(){
   fence();
   if(closePromise)return closePromise;
   if(dead)return Promise.resolve(true);
   if(!worker)return Promise.resolve(false); // reservation remains fenced
   // The promise from terminate is not the exit event. A rejection must not
   // drop the reference or admit a replacement. No positive result until exit.
   try{void Promise.resolve(worker.terminate()).catch(()=>{});}catch{}
   closePromise=exited;
   return closePromise;
  }
  function frameChanged(){frameEpoch++;delivery=0;return frameEpoch;}
  // Event delivery is for presentation only. The actual current Worker
  // instance and epoch must match BEFORE the projector sees any generations.
  function accept(w,message){
   if(active!==slot||closed||dead||w!==worker||!exact(message,["ownerEpoch","sequence","snapshot"])||message.ownerEpoch!==epoch||!Number.isSafeInteger(message.sequence)||message.sequence!==seq+1)return null;
   seq=message.sequence;
   return projection.accept(message.snapshot);
  }
  function readForFrame(expectedFrameEpoch){
   if(active!==slot||closed||dead||!worker||expectedFrameEpoch!==frameEpoch)return null;
   return Object.freeze({frameEpoch,sequence:++delivery,view:projection.getSnapshot()});
  }
  return Object.freeze({epoch,bind,close,abandonBeforeLaunch,frameChanged,accept,readForFrame,isCurrent:()=>active===slot&&!closed&&!dead&&worker!==null,hasExited:()=>dead});
 }
 return Object.freeze({reserve,canReserve:()=>active===null});
}
