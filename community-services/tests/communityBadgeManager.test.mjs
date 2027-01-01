import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID as uuid} from 'node:crypto';
import {crc32,deflateSync} from 'node:zlib';
import {EventEmitter} from 'node:events';
import * as contract from '../api/workshopLifecycleContract.mjs';
import {createProductionWorkshopLifecycleService} from '../api/productionWorkshopLifecycleService.mjs';
import {createWorkshopLifecycleClient} from '../client/workshopLifecycleClient.mjs';
import {installNativeWorkshopLifecycleBridge} from '../../electron/erafieldNativeWorkshopLifecycleBridge.mjs';

const command=payload=>({operation:'community',payload});
const badge='custom_'+uuid().replaceAll('-',''),accountId=uuid(),artId=uuid();
const details={name:'Map maker',description:'Made a map',color:'#a7c3b9',priority:35};
const item={key:badge,...details,artId,revision:'4',retired:false};
const reason='Community award',requestId=uuid();
const batch={operation:'badgeBatch',action:'award',badge,revision:'4',reason,requestId,accountIds:[accountId]};
const manage={operation:'badgeManage',action:'retire',badge,revision:'4',reason,requestId};
const catalog={operation:'badgeCatalog',manage:false},art={operation:'badgeArt',artId};
const holders={operation:'badgeHolders',badge,query:'Pla',after:null};
const history={operation:'badgeHistory',badge,afterId:null};
function chunk(type,payload){
 const result=Buffer.alloc(payload.length+12);
 result.writeUInt32BE(payload.length);result.write(type,4);payload.copy(result,8);
 result.writeUInt32BE(crc32(result.subarray(4,-4)),result.length-4);
 return result;
}
function png({size=64,extra=[],filter=0}={}){
 const header=Buffer.alloc(13),pixels=Buffer.alloc(size*(4*size+1));
 header.writeUInt32BE(size);header.writeUInt32BE(size,4);header[8]=8;header[9]=6;
 pixels[0]=filter;
 return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',header),...extra,
  chunk('IDAT',deflateSync(pixels)),chunk('IEND',Buffer.alloc(0))]).toString('base64');
}
const image=png();
const create={...manage,...details,action:'create',badge:null,revision:'0',image};
const project=(payload,result)=>contract.actionProjection(result,contract.actionInput(command(payload)));
const reject=payload=>assert.throws(()=>contract.actionInput(command(payload)),/INVALID_BODY/);

test('badge commands bind the action, target, request identity and limits',()=>{
 for(const payload of [catalog,{...catalog,manage:true},art,history,{...history,afterId:uuid()},holders,
  {...holders,query:accountId},{...holders,after:'player_1'}]){
  assert.equal(contract.mutation(contract.actionInput(command(payload))),false);
  reject({...payload,actorId:uuid()});
 }
 for(const payload of [create,{...manage,action:'edit',...details,image:null},manage,
  {...manage,action:'restore'},{...manage,action:'delete'},batch,
  {...batch,action:'revoke',accountIds:Array.from({length:25},()=>uuid())},
  {operation:'badge',badge,action:'award',reason,requestId,accountId,revision:'2'}]){
  assert.equal(contract.mutation(contract.actionInput(command(payload))),true);
  const receipt={eventId:uuid()};
  assert.deepEqual(project(payload,receipt),receipt);
  assert.throws(()=>project(payload,{...receipt,badge}));
  reject({...payload,requestId:null});
  reject({...payload,administrator:true});
  reject({...payload,reason:' '});
  reject({...payload,badge:'moderator'});
 }
 for(const patch of [{badge},{revision:'1'},{action:'rename'},{reason:'x'.repeat(501)},{priority:1000},
  {priority:-1},{priority:1.5},{name:' xx '},{name:'a'.repeat(41)},{description:'a'.repeat(241)},
  {description:'x\ny'},{color:'red'},{image:null},{image:'data:image/png;base64,'+image},
  {image:'x'.repeat(92)},{image:png({size:65})},{image:image+'x'.repeat(12288)}])reject({...create,...patch});
 for(const accountIds of [[],[accountId,accountId],[null],['invalid'],Array.from({length:26},()=>uuid())])reject({...batch,accountIds});
 for(const p of [{...catalog,manage:1},{...holders,after:'Player_1'},{...holders,query:accountId,after:'player_1'},
  {...holders,badge:'administrator'},{...history,afterId:''},{...art,artId:'url'},
  {...manage,image},{...manage,action:'delete',badge:'developer'},{...manage,action:'create'},
  {...batch,action:'edit'},{...batch,badge:'custom_'+'a'.repeat(31)},{...batch,reason:'x'.repeat(501)}])reject(p);
});

test('catalog, holders and audit history expose only requested fields and valid cursors',()=>{
 const entries={items:[item,{...item,key:'developer',artId:null,retired:true}],revision:'8'};
 assert.deepEqual(project(catalog,entries),entries);
 const admin={...catalog,manage:true},counts={items:[{...item,holders:0}],revision:'8'};
 assert.deepEqual(project(admin,counts),counts);
 assert.throws(()=>project(catalog,counts));
 assert.throws(()=>project(admin,entries));
 for(const items of [[item,item],[{...item,key:'administrator'}],[{...item,artId:null}],
  [{...item,image}],[{...item,description:'\u202e'}],[{...item,actorId:uuid()}]])assert.throws(()=>project(catalog,{...entries,items}));
 const holder={accountId,username:'Player_1',status:'active'},page={items:[holder],next:null};
 assert.deepEqual(project(holders,page),page);
 assert.equal(project(holders,{items:[{...holder,status:'banned'}],next:null}).items[0].status,'banned');
 for(const items of [[{...holder,status:'disabled'}],[{...holder,role:'player'}],[holder,holder],[{...holder,username:'Different'}]])assert.throws(()=>project(holders,{items,next:null}));
 assert.throws(()=>project(holders,{...page,next:'player_1'}));
 const record={eventId:uuid(),action:'award',actorId:uuid(),actorUsername:'Staff_1',accountId,username:holder.username,reason,createdAt:new Date().toISOString()};
 const records={items:[record,{...record,eventId:uuid(),action:'edit',actorUsername:null,accountId:null,username:null}],next:null};
 assert.deepEqual(project(history,records),records);
 for(const items of [[record,record],[{...record,action:'ban'}],[{...record,email:''}],[{...record,action:'edit'}]])assert.throws(()=>project(history,{items,next:null}));
 assert.throws(()=>project(history,{...records,next:record.eventId}));
 assert.throws(()=>project({...history,afterId:record.eventId},records));
});

test('dynamic badge keys and audit events require opt in while static projections stay compatible',()=>{
 const badges=Array.from({length:32},(_,i)=>'custom_'+i.toString(16).padStart(32,'0'));
 const self={accountId,role:null,badges,displayed:badges,badgeRevision:'8',catalogRevision:'9',staffSetup:true,notices:[],sanctions:[]};
 const row={accountId,username:'Player_1',role:'player',status:'active',until:null,badges};
 const audit={items:['badgeManage','badgeBatch'].map(operation=>({actorId:uuid(),operation,requestId:uuid(),createdAt:new Date().toISOString(),
  targetId:null,reason,actorUsername:'Admin_1',subjectName:item.name,detailAction:operation==='badgeBatch'?'award':'edit'}))};
 for(const [p,v] of [[{operation:'self',staffSetup:true},self],
  [{operation:'directory',query:'',after:null},{items:[row],next:null}],
  [{operation:'account',accountId},{...row,revision:'2',badgeRevision:'8'}],
  [{operation:'indicators',accountIds:[accountId]},{items:[{accountId,staffRole:null,displayed:badges}]}],
  [{operation:'audit'},audit]]){
  assert.deepEqual(project({...p,badgeCatalog:true},v),v);
  assert.throws(()=>project(p,v));
  reject({...p,badgeCatalog:false});
 }
 const select={operation:'selectBadges',requestId,badges,revision:'8',badgeCatalog:true};
 assert.equal(contract.mutation(contract.actionInput(command(select))),true);
 reject({operation:'selectBadges',requestId,badges:[badge],revision:'8'});
 for(const invalid of [[badge,badge],['moderator'],[...badges,'developer']])reject({...select,badges:invalid});
 assert.throws(()=>project({operation:'self',staffSetup:true,badgeCatalog:true},{...self,displayed:['developer']}));
});

test('audit labels are opt-in, nullable and exclude private fields',()=>{
 const legacy={operation:'audit'},opt={...legacy,badgeCatalog:true};
 const entry={actorId:uuid(),operation:'decide',requestId,createdAt:new Date().toISOString(),targetId:null,reason};
 const labels={actorUsername:'Admin_1',subjectName:'Sample scenario',detailAction:'dismiss'};
 const show=(p,fields)=>project(p,{items:[{...entry,...fields}]});
 show(legacy,{});
 show(opt,labels);
 show(opt,{actorUsername:null,subjectName:null,detailAction:null});
 assert.throws(()=>show(legacy,labels));
 assert.throws(()=>show(opt,{}));
 for(const patch of [{reporter:uuid()},{actorUsername:'bad name'},{subjectName:'a'.repeat(161)},
  {detailAction:'free text'},{subjectName:'invalid\nname'}])assert.throws(()=>show(opt,{...labels,...patch}));
});

// The browser gateway and native host share this Workshop client. Use an
// in-process service so these tests cannot touch real accounts or storage.
function harness({aal2=true,stored=image}={}){
 const origin='https://api.erafield.net';
 const context={issuer:'https://dojiwnpjggufhpimpzmz.supabase.co/auth/v1',subject:uuid(),sessionId:uuid(),accountId,
  governanceRevision:'3',aal2,expiresEpoch:Math.floor(Date.now()/1000)+300};
 const account={accountId,emailVerified:true,profileComplete:true,mfaSatisfied:aal2};
 const state={phase:'verified',account},calls=[];
 const authority={resolve:async()=>context,currentWriteContext:async()=>context,isCurrent:async()=>true};
 const receipt={eventId:uuid()};
 const community={transaction:async f=>f({async query(sql,args){
  assert.match(sql,/erafield_community_bridge\.perform_action/);
  const payload=JSON.parse(args.at(-1));calls.push(payload);
  const result=payload.operation==='badgeArt'?{image:stored}:payload.operation==='badgeCatalog'?
   {revision:'3',items:[item]}:receipt;
  return {rows:[{result}]};
 }})};
 const service=createProductionWorkshopLifecycleService({origin,fallback:assert.fail,pool:{connect:assert.fail},sessionAuthority:authority,ordinaryWorkshop:true,community});
 const request=req=>req.url===origin+'/v1/me/session'?Response.json({schemaVersion:1,...account},{headers:{'Cache-Control':'no-store'}}):service.handle(req);
 const client=createWorkshopLifecycleClient({request,ordinaryWorkshop:true,getAccountState:()=>state,
  getSession:async()=>({data:{session:{access_token:'test.only.local'}}})});
 const handlers=new Map(),event={senderFrame:{url:'http://127.0.0.1:4180/'}};
 event.sender=Object.assign(new EventEmitter(),{mainFrame:event.senderFrame,isDestroyed:()=>false});
 const bridge=installNativeWorkshopLifecycleBridge({ipcMain:{handle:(k,h)=>handlers.set(k,h),removeHandler:k=>handlers.delete(k)},
  webContents:event.sender,accountRuntime:{sessionClient:{getState:()=>state},subscribeSessionChange:()=>()=>{}},
  workshop:client,workshopContract:contract,assertAdmitted:()=>true});
 return {calls,receipt,client,bridge,send:p=>handlers.get('erafield:workshop-lifecycle:action')(event,command(p))};
}

test('native IPC and shared browser client deliver validated badge writes and reads',async t=>{
 const h=harness();t.after(h.bridge.dispose);
 assert.deepEqual(await h.send(create),{phase:'accepted',value:h.receipt});
 assert.deepEqual(await h.client.action(command(batch)),{phase:'accepted',value:h.receipt});
 assert.deepEqual(await h.send(catalog),{phase:'accepted',value:{revision:'3',items:[item]}});
 assert.deepEqual(await h.send(art),{phase:'accepted',value:{image}});
 assert.deepEqual(h.calls,[create,batch,catalog,art]);
 const read=h.send(art);
 assert.equal((await h.send(batch)).phase,'busy');
 assert.equal((await read).phase,'accepted');
 assert.deepEqual(h.calls,[create,batch,catalog,art,art]);
});

test('server checks MFA before administrator commands and rejects bad PNGs on input and output',async t=>{
 const ordinary=harness({aal2:false});t.after(ordinary.bridge.dispose);
 for(const p of [create,batch,history,holders,{...catalog,manage:true}])
  assert.deepEqual(await ordinary.send(p),{phase:'rejected',code:'COMMUNITY_FORBIDDEN'});
 assert.equal((await ordinary.send(catalog)).phase,'accepted');
 assert.equal((await ordinary.send(art)).phase,'accepted');
 assert.deepEqual(ordinary.calls,[catalog,art]);
 const corrupt=Buffer.from(image,'base64');corrupt[32]^=1;
 const invalid=corrupt.toString('base64');
 const h=harness({stored:invalid});t.after(h.bridge.dispose);
 for(const bad of [invalid,png({filter:5}),png({extra:[chunk('tEXt',Buffer.from('metadata'))]}),image+'AAAA'])
  assert.deepEqual(await h.send({...create,image:bad}),{phase:'rejected',code:'COMMUNITY_INVALID'});
 assert.deepEqual(h.calls,[]);
 assert.equal((await h.send(art)).phase,'unavailable');
 assert.deepEqual(h.calls,[art]);
});
