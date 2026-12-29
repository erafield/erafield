import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {EventEmitter} from "node:events";
import {gameAccount,installSaves} from "./gameAccount.mjs";

function fixture(){
  const state={id:randomUUID(),owned:true,valid:true,events:0,logouts:0,closed:0,checks:0};
  const account=gameAccount({paths:{},ownsProfile:()=>state.owned,notify:()=>state.events++,
    connect:async()=>({ownerId:state.id,name:"Discord_"+state.id.slice(0,8),expires:Date.now()+60000,
      logout:async()=>state.logouts++,current:()=>state.valid,
      checkSession:async()=>{state.checks++;return state.valid;}}),
    createLibrary:async()=>({close:()=>state.closed++,perform:async(_op,_id,fence)=>{
      await state.wait;
      return {phase:fence()?"history":"session_changed"};
    }})});
  return {state,account,link:()=>account.link("a".repeat(32),()=>true)};
}
test("owner remains fixed across logouts, only presentation reaches the game",async()=>{
  const {account,state,link}=fixture();
  assert.equal(await account.link("bad",()=>true),"bad_code");
  assert.equal(await link(),"linked");
  const view=await account.verify();
  assert.equal(view.phase,"verified");
  assert.equal(JSON.stringify(view).includes(state.id),false);
  assert.equal(state.checks,1);
  assert.equal(await link(),"busy");
  const prior=state.id;
  await account.logout();
  state.id=randomUUID();
  assert.equal(await link(),"different_owner");
  assert.equal(state.logouts,2);
  assert.equal(state.closed,1);
  state.id=prior;
  assert.equal(await link(),"linked");
  assert.notEqual((await account.verify()).presentationEpoch,view.presentationEpoch);
  await account.dispose();
  assert.equal(await link(),"busy");
});
test("cancelled pairing and invalidated profiles cannot retain a session",async()=>{
  const {account,state,link}=fixture();
  const task=link();
  await account.logout();
  assert.equal(await task,"cancelled");
  assert.equal(state.logouts,1);
  assert.equal(await link(),"linked");
  state.owned=false;
  assert.equal((await account.verify()).phase,"signed_out");
  assert.equal(state.closed,1);
  assert.equal(account.connected(),false);
});
test("stale frames, changed accounts and sign-out fence pending transfers",async()=>{
  const {account,state,link}=fixture();
  await link();
  assert.equal((await account.backup(randomUUID(),"list",null,()=>true)).phase,"session_changed");
  assert.equal((await account.backup(state.id,"list",null,()=>false)).phase,"session_changed");
  let resume;
  state.wait=new Promise(resolve=>{resume=resolve;});
  const pending=account.backup(state.id,"list",null,()=>true);
  await account.logout();
  resume();
  assert.equal((await pending).phase,"session_changed");
});
test("only native saves register and only the exact game frame is admitted",async()=>{
  const {account,link}=fixture();
  const handlers=new Map();
  const ipcMain={handle:(k,v)=>handlers.set(k,v),removeHandler:k=>handlers.delete(k)};
  const wc=Object.assign(new EventEmitter(),{mainFrame:{url:"http://127.0.0.1:4180/"},isDestroyed:()=>false});
  const bridge=installSaves({ipcMain,win:{webContents:wc},account,dialog:{}});
  assert.deepEqual([...handlers.keys()],["erafield:ordinary-workshop:backup"]);
  const run=(frame=wc.mainFrame)=>[...handlers.values()][0]({sender:wc,senderFrame:frame},{operation:"list",id:null});
  assert.equal((await run()).phase,"sign_in_required");
  await link();
  assert.equal((await run()).phase,"history");
  assert.equal((await run({...wc.mainFrame})).phase,"unavailable");
  wc.mainFrame.url+="?untrusted";
  assert.equal((await run()).phase,"unavailable");
  bridge.dispose();
  assert.equal(handlers.size,0);
  await account.dispose();
});
