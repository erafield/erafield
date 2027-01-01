// No Discord calls. Every HTTP method, SQL read and gateway packet uses a local fixture.
import {test} from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,readdir,rm,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {setImmediate as tick,setTimeout as delay} from "node:timers/promises";
import {createDiscordBot,discover} from "../community-services/deploy/discord-bot/index.mjs";
import {guildId,rest} from "../community-services/deploy/discord-bot/discord.mjs";
import {renderEvent,displayedBadgeLabels} from "../community-services/deploy/discord-bot/worker.mjs";
const id=n=>String(1000000000000000000n+BigInt(n));
const botId=id(1),user=id(2),botRole=id(3),other=id(4),owner=id(5);
const config={guildId,moderatorRoleId:id(6),qaTesterRoleId:id(7),verifiedRoleId:id(8),
  trusteeRoleId:id(9),logChannelId:id(10),reportsChannelId:id(11)};
const row={discordId:user,moderator:true,qaTester:true,verified:true};
const event=(n,type="report")=>({id:String(n),type,category:"scenario",
  channel:["report","appeal"].includes(type)?"reports":"log",createdAt:"2026-12-29T10:00:00Z",
  caseId:"10000000-0000-4000-8000-000000000001",actor:"private",target:"@everyone",reason:"redacted"});
const json=(value,status=200)=>Response.json(value,{status});
const empty=()=>new Response(null,{status:204});
async function fixture(t){
  const stateDir=await mkdtemp(join(tmpdir(),"synthetic-discord-"));
  t.after(()=>rm(stateDir,{recursive:true,force:true}));
  const role=(id,name,position)=>({id,name,managed:false,position,permissions:"0"});
  const roles=[role(guildId,"@everyone",0),{...role(botRole,"Sync",8),permissions:"268519424",
    managed:true,tags:{bot_id:botId}},role(other,"Unmanaged",1),role(id(6),"Moderator ⭐",6),
    role(id(7),"🧪 QA Tester",4),role(id(8),"✅ Verified",2),role(id(9),"Trustee",9)];
  const channels=[["log",id(10)],["reports",id(11)]].map(([suffix,id])=>({
    id,guild_id:guildId,type:0,name:"📜・erafield-"+suffix,permission_overwrites:[
      {id:guildId,type:0,allow:"0",deny:"1024"},{id:botRole,type:0,allow:"1024",deny:"0"},
      {id:config.trusteeRoleId,type:0,allow:"1024",deny:"0"},
      {id:config.moderatorRoleId,type:0,allow:"1024",deny:"0"}]}));
  const f={calls:[],queries:[],events:[],roles,channels,desired:[row],member:new Set([other,id(9)]),
    messages:[],commands:[{id:id(90),name:"unrelated",type:1}],responses:[]};
  const query=async p=>{
    f.queries.push(p);
    if(p.operation==="roles")return {items:f.desired,next:null};
    if(p.operation==="profile")return f.desired.find(x=>x.discordId===p.discordId)??null;
    if(p.operation==="summary")return f.summary??null;
    if(p.operation==="events"){
      const all=f.events.filter(x=>Number(x.id)>Number(p.after));
      return {items:all.slice(0,25),next:all.length>25?all[24].id:null};
    }
    assert.fail("unexpected SQL query");
  };
  const fetchImpl=async(url,o)=>{
    const path=new URL(url).pathname.replace(/^\/api\/v10/,"");
    const form=o.body instanceof FormData?o.body:null;
    const {method}=o,data=form?JSON.parse(form.get("payload_json")):o.body?JSON.parse(o.body):null;
    f.calls.push({method,path,data,auth:!!o.headers.Authorization,...(form?{form}:{})});
    if(form){
      assert.equal(o.headers["Content-Type"],undefined);
      if(f.rejectFile)return json({code:50013},403);
    }
    assert.equal(o.redirect,"error");
    assert.equal(new URL(url).origin,"https://discord.com");
    if(path==="/gateway/bot")return json({url:"wss://gateway.discord.gg/",session_start_limit:{remaining:5}});
    if(path==="/users/@me")return json({id:botId,bot:true});
    const guild="/guilds/"+guildId;
    if(path===guild)return json({id:guildId,owner_id:owner,roles});
    if(path===guild+"/channels")return json(channels);
    if(path===guild+"/members/"+botId)return json({user:{id:botId},roles:[botRole]});
    if(path===guild+"/members/"+user)return f.absent?json({code:10007},404):json({user:{id:user},roles:[...f.member]});
    if(path.startsWith(guild+"/members/"+user+"/roles/")){
      const role=path.split("/").at(-1);
      if(method==="PUT")f.member.add(role);else if(method==="DELETE")f.member.delete(role);else assert.fail(method);
      return empty();
    }
    const channel=channels.find(c=>path.startsWith("/channels/"+c.id));
    if(channel){
      if(path.endsWith("/messages")){
        if(method==="GET")return json(f.messages);
        const message={...data,id:id(50+f.messages.length),author:{id:botId},channel_id:channel.id};
        f.messages.unshift(message);
        if(f.lose){f.lose=false;throw Error("secret remote details");}
        return json(message);
      }
      return json(channel);
    }
    if(path==="/applications/"+botId+guild+"/commands"){
      if(method==="GET")return json(f.commands);
      const cmd={id:id(100+f.commands.length),guild_id:guildId,...data};f.commands.push(cmd);return json(cmd);
    }
    if(path.startsWith("/interactions/"))return empty();
    if(path.startsWith("/webhooks/")){f.responses.push(data);return json({id:id(42)});}
    throw Error("invalid synthetic operation");
  };
  class FakeSocket{
    constructor(url){f.socket=this;this.url=url;this.packets=[];}
    send(s){this.packets.push(JSON.parse(s));}
    close(){this.closed=true;}
    message(obj){this.onmessage({data:JSON.stringify(obj)});}
  }
  f.options={token:"SyntheticBot",config,guildId,fetchImpl,query,stateDir,WebSocketImpl:FakeSocket};
  f.bot=()=>createDiscordBot(f.options);
  f.writes=()=>f.calls.filter(x=>x.method!=="GET");
  return f;
}

test("read-only discovery and dry run pin decorated IDs and never mutate state",async t=>{
  const f=await fixture(t);f.events=[event(1)];
  const metadata=await discover(f.options);
  assert.deepEqual(metadata.config,config);assert.equal(metadata.ready,true);
  assert.doesNotMatch(JSON.stringify(metadata),/SyntheticBot|permission_overwrites/);
  const plan=await f.bot().runOnce({dryRun:true});
  assert.equal(plan.added,3);assert.equal(plan.events,1);
  assert.deepEqual(f.writes(),[]);assert.deepEqual(await readdir(f.options.stateDir),[]);
  f.roles.push({...f.roles[3],id:id(27)});
  assert.equal((await discover(f.options)).config,null);
  await assert.rejects(discover({...f.options,guildId:id(99)}),/WRONG_GUILD/);
});
test("bot permissions, hierarchy, role pinning and destination checks fail closed",async t=>{
  for(const unsafe of [
    f=>f.roles[1].permissions=String(268519424+8),
    f=>f.roles[0].permissions="8", f=>f.roles[1].position=6, f=>f.roles[3].permissions="8",
    f=>f.roles[3].name="Trustee", f=>f.channels[0].type=5,
    f=>f.channels[0].permission_overwrites[1].allow="0",
    f=>f.channels[0].permission_overwrites.push({id:botId,type:1,allow:"0",deny:"2048"}),
    f=>f.channels[1].permission_overwrites.push({id:botId,type:1,allow:"0",deny:"16384"}),
    f=>f.channels[0].name="erafield-logs",f=>f.channels[1].guild_id=id(66)]){
    const f=await fixture(t);unsafe(f);await assert.rejects(f.bot().runOnce(),/DISCORD_/);
    assert.deepEqual(f.writes(),[]);
  }
});
test("only bot-added roles are removed after restart and unlink; manual and Trustee roles survive",async t=>{
  const f=await fixture(t);f.member.add(config.moderatorRoleId);
  assert.equal((await f.bot().runOnce()).added,2);
  assert.equal((await f.bot().runOnce()).added,0);
  f.desired=[];
  assert.equal((await f.bot().runOnce()).removed,2);
  assert.deepEqual([...f.member],[other,config.trusteeRoleId,config.moderatorRoleId]);
  assert.ok(f.writes().every(x=>["PUT","DELETE"].includes(x.method)&&x.path.endsWith(id(7))||
    ["PUT","DELETE"].includes(x.method)&&x.path.endsWith(id(8))));
});
test("grant and revoke Moderator, no manual adoption, absent members and stale targets",async t=>{
  const f=await fixture(t);
  f.absent=true;assert.equal((await f.bot().runOnce()).absent,1);
  f.absent=false;
  const query=f.options.query;
  f.options.query=p=>p.operation==="profile"?null:query(p);
  assert.equal((await f.bot().runOnce()).changed,3);
  assert.equal(f.writes().length,0);
  f.options.query=query;
  assert.equal((await f.bot().runOnce()).added,3);
  f.desired=[{...row,moderator:false}];
  assert.equal((await f.bot().runOnce()).removed,1);
  assert.ok(!f.member.has(config.moderatorRoleId));assert.ok(f.member.has(config.trusteeRoleId));
});
test("refuse malformed snapshots and invalid state without edits",async t=>{
  const f=await fixture(t);f.desired=[row,row];
  await assert.rejects(f.bot().runOnce(),/BAD_SNAPSHOT/);
  await writeFile(join(f.options.stateDir,"discord-worker.json"),"not a state");
  await assert.rejects(f.bot().runOnce(),/STATE_UNREADABLE/);
  assert.equal(f.writes().length,0);
});
test("private report cards identify the target and category without reporter data or private text",()=>{
  const details={title:"Horse Mod",version:1,creator:"CreatorQA",category:"content",
    reporter:"ReporterQA",explanation:"private explanation",body:"private review"};
  const row={...event(10),actorUsername:"ReporterQA",targetUsername:"WrongUser",decisionReason:"private",
    scenarioTitle:"Wrong title",scenarioOrdinal:9,reportDetails:details};
  for(const [kind,title,field,owner] of [
    ["scenario","New world report","World","Creator"],["flag","New flag report","Flag","Creator"],
    ["pack","New flag pack report","Flag pack","Creator"],["review","New review report","Review of","Author"]
  ]){
    const body=renderEvent({...row,category:kind});
    assert.deepEqual(body.allowed_mentions,{parse:[]});
    assert.equal(body.nonce,"ef-10");
    const [embed]=body.embeds;
    assert.equal(embed.title,title);
    assert.deepEqual(embed.fields.map(f=>[f.name,f.value]),[
      [field,"`Horse Mod`"],...(["scenario","review"].includes(kind)?[["Version","1"]]:[]),
      [owner,"`CreatorQA`"],["Category","Inappropriate content"],["Case",row.caseId]
    ]);
    assert.doesNotMatch(JSON.stringify(body),/ReporterQA|private|Wrong|@/);
  }
  for(const [category,label] of Object.entries({rights:"Rights or attribution",metadata:"Misleading listing",
    harassment:"Harassment",spam:"Spam",other:"Other"})){
    const {fields}=renderEvent({...row,reportDetails:{category}}).embeds[0];
    assert.deepEqual(fields.map(f=>f.value),[label,row.caseId]);
  }
  for(const reportDetails of [undefined,null,{}, {...details,category:"__proto__"},{...details,category:"private"}]){
    const body=renderEvent({...row,reportDetails});
    assert.deepEqual(body.embeds[0].fields.map(f=>f.value),["World",row.caseId]);
  }
  const appeal=renderEvent({...row,type:"appeal"});
  assert.doesNotMatch(JSON.stringify(appeal),/Horse Mod|CreatorQA|ReporterQA|private|Wrong|Category/);
  const malicious=renderEvent({...row,reportDetails:{...details,creator:"@everyone",version:-1,
    title:"\n`<@1234> @everyone \u202e https://example.invalid name@example.invalid "+"\u{1F40E}".repeat(600)}});
  const [first]=malicious.embeds[0].fields;
  assert.ok(first.value.length<=1024&&first.value.isWellFormed());
  assert.doesNotMatch(JSON.stringify(malicious),/everyone|1234|@|example|https|\u202e|Version|Creator/);
});

test("only private report cards display the projected comment, with no free-text fallbacks",()=>{
  const reportDetails={creator:"CreatorQA",title:"Sample",version:1,category:"content",
    comment:"Too many horses.\n\u202e`<@1234> @everyone name@example.invalid https://example.invalid",
    explanation:"private explanation",reporter:"ReporterQA",body:"private review"};
  const row={...event(10),reportDetails,comment:"private raw",explanation:"private",reporter:"ReporterQA"};
  for(const category of ["scenario","flag","pack","review"]){
    const body=renderEvent({...row,category});
    const fields=body.embeds[0].fields;
    assert.deepEqual(body.allowed_mentions,{parse:[]});
    assert.equal(fields.at(-2).name,"Reporter's comment");
    assert.match(fields.at(-2).value,/^`Too many horses\. \[redacted\]/);
    assert.equal(fields.at(-1).value,row.caseId);
    assert.doesNotMatch(JSON.stringify(body),/private|ReporterQA|@|everyone|example|https|\u202e|<|>/);
  }
  for(const comment of [undefined,null,{},false," \n\t "]){
    const body=renderEvent({...row,reportDetails:{...reportDetails,comment}});
    assert.doesNotMatch(JSON.stringify(body),/comment|private|ReporterQA/);
  }
  for(const type of ["appeal","remove","dismiss","verify","ban"]){
    const body=renderEvent({...event(11,type),reportDetails});
    assert.doesNotMatch(JSON.stringify(body),/horses|comment|ReporterQA|private/);
  }
});

test("a full length report comment fits in one embed without losing supplementary characters",()=>{
  const comment="a"+"\u{1f40e}".repeat(1999);
  const row={...event(12),reportDetails:{category:"other",comment,creator:"Example",version:24,title:"b".repeat(1024)}};
  const [embed]=renderEvent(row).embeds;
  const parts=embed.fields.filter(f=>/comment/i.test(f.name));
  assert.equal(parts.length,4);
  assert.equal(parts.map(f=>f.value.slice(1,-1)).join(""),comment);
  assert.ok(embed.fields.every(f=>f.value.length<=1024&&f.value.isWellFormed()));
  assert.ok(embed.fields.reduce((n,f)=>n+f.name.length+f.value.length,embed.title.length+embed.footer.text.length)<6000);
});

test("event kinds route to redacted embeds, only stable case UUIDs and no mentions",()=>{
  for(const type of ["report","appeal","remove","dismiss","direct_remove","uphold","restore","reverse",
    "appoint_moderator","revoke_moderator","appoint_administrator","revoke_administrator","restrict_publishing",
    "lift_publishing","ban","badge_award","badge_revoke"]){
    const body=renderEvent(event(2,type));
    assert.deepEqual(body.allowed_mentions,{parse:[]});assert.equal(body.enforce_nonce,true);
    assert.doesNotMatch(JSON.stringify(body),/private|everyone|redacted|@/);
  }
  for(const type of ["feature","unfeature","verify","unverify"]){
    const row={...event(3,type),targetUsername:"PlayerQA",actorUsername:"StaffQA"};
    const body=renderEvent(row);
    assert.deepEqual(body.allowed_mentions,{parse:[]});
    assert.deepEqual(body.embeds[0].fields.map(f=>f.name),["Subject","Creator","Staff","Version","Reason"]);
    assert.doesNotMatch(JSON.stringify(body),/private|everyone|redacted|@/);
    const named=renderEvent({...row,scenarioTitle:"Fault Lines",scenarioOrdinal:1});
    assert.deepEqual(named.embeds[0].fields.map(f=>[f.name,f.value]),[
      ["Scenario","`Fault Lines`"],["Creator","`PlayerQA`"],["Staff","`StaffQA`"],["Version","1"],["Reason","No reason recorded"]]);
    const escaped=renderEvent({...row,scenarioTitle:"`\n<@123> @everyone \u202e**demo**",scenarioOrdinal:2});
    assert.deepEqual(escaped.allowed_mentions,{parse:[]});
    assert.doesNotMatch(escaped.embeds[0].fields[0].value,/[\n@<>\u202e]/);
    assert.throws(()=>renderEvent({...row,category:"account"}),/BAD_EVENT/);
  }
  for(const bad of [{category:"@everyone"},{channel:"log"},{caseId:"no"},{type:"unknown"}])
    assert.throws(()=>renderEvent({...event(1),...bad}),/BAD_EVENT/);
});
test("lost reply recovers by private history, cursor survives terminal page and later events",async t=>{
  const f=await fixture(t);f.desired=[];f.events=[event(1),event(2,"appeal"),event(3,"badge_revoke")];f.lose=true;
  await assert.rejects(f.bot().runOnce(),/DISCORD_NETWORK/);
  assert.equal(f.messages.length,1);
  assert.equal((await f.bot().runOnce()).recovered,1);
  assert.equal(f.messages.length,3);
  assert.equal(f.messages[0].channel_id,config.logChannelId);
  assert.equal(f.messages[1].channel_id,config.reportsChannelId);
  assert.equal((await f.bot().runOnce()).events,0);
  f.events.push(event(4,"direct_remove"));
  assert.equal((await f.bot().runOnce()).events,1);
  assert.deepEqual(f.messages.map(x=>x.nonce),["ef-4","ef-3","ef-2","ef-1"]);
});
test("upgrading a pending report does not repost it, and new cards reach the reports channel",async t=>{
  const f=await fixture(t);f.desired=[];f.events=[event(1)];f.lose=true;
  await assert.rejects(f.bot().runOnce(),/DISCORD_NETWORK/);
  const reportDetails={title:"Example",version:2,creator:"CreatorQA",category:"metadata"};
  f.events[0].reportDetails=reportDetails;
  f.events.push({...event(2),reportDetails});
  assert.equal((await f.bot().runOnce()).recovered,1);
  assert.equal((await f.bot().runOnce()).events,0);
  assert.deepEqual(f.messages.map(m=>[m.channel_id,m.nonce,m.embeds[0].title]),[
    [config.reportsChannelId,"ef-2","New world report"],[config.reportsChannelId,"ef-1","New report"]
  ]);
});
test("Discord controls both audiences, including added roles, members and inherited permissions",async t=>{
  const f=await fixture(t);f.desired=[];
  f.events=[event(1),event(2,"dismiss")];
  for(const channel of f.channels){
    channel.permission_overwrites.push({id:other,type:0,allow:"1024",deny:"0"},
      {id:user,type:1,allow:"1024",deny:"0"});
  }
  f.channels[0].permission_overwrites.shift();
  f.channels[1].permission_overwrites[0]={id:guildId,type:0,allow:"1024",deny:"0"};
  assert.equal((await f.bot().runOnce()).events,2);
  assert.deepEqual(f.messages.map(m=>m.channel_id),[config.logChannelId,config.reportsChannelId]);
  assert.ok(f.writes().every(x=>x.method==="POST"&&x.path.endsWith("/messages")));
});
test("stop before delivery if the bot loses its own ability to post",async t=>{
  const f=await fixture(t);f.desired=[];f.events=[event(1)];
  const query=f.options.query;
  f.options.query=p=>{if(p.operation==="events")f.channels[1].permission_overwrites[1].deny="2048";return query(p);};
  await assert.rejects(f.bot().runOnce(),/CHANNEL_PERMISSIONS/);assert.equal(f.messages.length,0);
});
test("REST respects 429 cooldown and never emits transport details",async()=>{
  let calls=0;
  const waits=[];
  const request=rest({token:"dummy",sleep:async n=>waits.push(n),fetchImpl:async()=>{
    if(!calls++)return json({retry_after:1.5},429);
    return json({ok:true});
  }});
  assert.deepEqual(await request("/users/@me"),{ok:true});
  assert.ok(waits[0]>=1400);
  await assert.rejects(rest({token:"dummy",fetchImpl:async()=>{throw Error("secret");}})("/users/@me"),
    e=>e.message==="DISCORD_NETWORK");
});
test("guild-only commands, no privileged intents, private responses and SQL-checked staff totals",async t=>{
  const f=await fixture(t);const bot=f.bot();t.after(()=>bot.stop());
  await bot.start();
  assert.equal(f.commands.length,7);
  const ws=f.socket;
  ws.message({op:10,d:{heartbeat_interval:45000}});
  assert.equal(ws.packets[0].d.intents,0);
  assert.deepEqual(ws.packets[0].d.presence.activities,[{name:"over erafield",type:3}]);
  ws.message({op:0,t:"READY",s:1,d:{session_id:"sample",user:{id:botId},application:{id:botId},
    resume_gateway_url:"wss://gateway.discord.gg"}});
  assert.equal(bot.status().ready,true);
  let seq=1;
  async function invoke(name,guild=guildId){
    const cmd=f.commands.find(c=>c.name===name);
    ws.message({op:0,t:"INTERACTION_CREATE",s:++seq,d:{type:2,application_id:botId,id:id(500+seq),guild_id:guild,
      member:{user:{id:user},roles:[config.moderatorRoleId]},token:"private-token",data:{id:cmd.id,name}}});
    await tick();await tick();
  }
  await invoke("unrelated");await invoke("reports",id(55));assert.equal(f.responses.length,0);
  await invoke("reports");assert.match(f.responses.at(-1).content,/requires/);
  f.summary={reports:8,appeals:2};await invoke("reports");assert.match(f.responses.at(-1).content,/8.*2/);
  f.desired=[];await invoke("verify");assert.match(f.responses.at(-1).content,/Sign in with Discord/);
  f.desired=[{...row,username:"AtlasChief",staffRole:"administrator",displayed:["closed_beta_tester","verified_designer","developer"]}];
  for(const name of ["badges","profile","status"])await invoke(name);
  assert.match(f.responses.at(-3).content,/Administrator, Developer, Verified Designer, Closed Beta Tester/);assert.match(f.responses.at(-2).content,/AtlasChief/);
  assert.ok(f.responses.every(r=>!r.allowed_mentions.parse.length));
  assert.ok(f.calls.filter(x=>x.path.includes("private-token")).every(x=>!x.auth&&(x.method!=="POST"||x.data.data.flags===64)));
  await invoke("sync");
  for(let n=0;n<200&&f.responses.length<7;n++)await delay(10);
  assert.ok(f.member.has(config.verifiedRoleId));
  assert.ok(f.member.has(config.qaTesterRoleId));
  assert.match(f.responses.at(-1).content,/Checked/);
  assert.ok(f.queries.filter(q=>q.operation==="summary"||q.operation==="profile").every(q=>q.discordId===user));
  bot.stop();assert.equal(ws.closed,true);
  await bot.start();assert.equal(f.commands.length,7);
});
test("same-name command conflicts preserve unrelated commands",async t=>{
  const f=await fixture(t);
  f.commands.push({id:id(222),type:1,name:"profile",description:"Another feature"});
  await assert.rejects(f.bot().start(),/COLLISION/);
  assert.deepEqual(f.writes(),[]);
});

test("event pages continue after 25 and reject forged routes",async t=>{
  const f=await fixture(t);f.desired=[];
  f.events=Array.from({length:26},(_,n)=>event(n+1,"remove"));
  const first=await f.bot().runOnce();assert.equal(first.more,true);assert.equal(first.events,25);
  const last=await f.bot().runOnce();assert.equal(last.more,false);assert.equal(last.events,1);
  f.events.push({...event(27),channel:"log"});
  await assert.rejects(f.bot().runOnce(),/BAD_EVENT/);
  assert.equal(f.messages.length,26);
});
test("no concurrent state writer and no target changes on failed paginated snapshot",async t=>{
  const f=await fixture(t);f.desired=[];
  const old=f.options.query;
  f.options.query=async p=>p.operation==="roles"?(p.after?{items:[],next:p.after}:{items:[row],next:row.discordId}):old(p);
  const run=f.bot().runOnce();
  await assert.rejects(f.bot().runOnce(),/WORKER_BUSY/);
  await assert.rejects(run,/BAD_CURSOR/);
  assert.equal(f.writes().length,0);
});
test("no Gateway identification or registration on invalid endpoint",async t=>{
  const f=await fixture(t);const original=f.options.fetchImpl;
  f.options.fetchImpl=(url,o)=>url.endsWith("/gateway/bot")?json({url:"wss://untrusted.invalid",session_start_limit:{remaining:5}}):original(url,o);
  await assert.rejects(f.bot().start(),/GATEWAY_UNAVAILABLE/);
  assert.equal(f.socket,undefined);
  assert.equal(f.writes().length,0);
});

const icon="iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAYAAACqaXHeAAAAJ0lEQVR4nO3BAQ0AAADCoPdPbQ43oAAAAAAAAAAAAAAAAAAAAIB3A0BAAAGP8slRAAAAAElFTkSuQmCC";
const badgeEvent=(n,action,extra={})=>({...event(n,"badge_"+action),caseId:null,category:"account",
  badge:"custom_"+"a".repeat(32),badgeName:"Cartographer",badgeImage:icon,actorUsername:"Atlas",...extra});
const enableFiles=f=>{f.channels[0].permission_overwrites[1].allow=String(1024+32768);};

test("all seven log actions send the exact badge as a single attached thumbnail",async t=>{
  const f=await fixture(t);enableFiles(f);
  f.events=["create","edit","retire","restore","delete","award","revoke"].map((a,i)=>badgeEvent(i+1,a));
  const result=await f.bot().runOnce();
  assert.equal(result.canAttachBadges,true);
  assert.equal(result.events,7);
  assert.ok(f.queries.some(q=>q.operation==="events"&&q.badgeArt===true));
  const uploads=f.calls.filter(c=>c.form);
  assert.equal(uploads.length,7);
  for(const [i,{path,form,data}] of uploads.entries()){
    assert.equal(path,"/channels/"+config.logChannelId+"/messages");
    assert.deepEqual([...form.keys()],["payload_json","files[0]"]);
    assert.deepEqual(data.attachments,[{id:0,filename:"badge.png"}]);
    assert.equal(data.embeds[0].thumbnail.url,"attachment://badge.png");
    assert.deepEqual(data.allowed_mentions,{parse:[]});
    assert.equal(data.nonce,"ef-"+(i+1));assert.equal(data.enforce_nonce,true);
    assert.ok(!JSON.stringify(data).includes(icon));
    const file=form.get("files[0]");
    assert.equal(file.name,"badge.png");assert.equal(file.type,"image/png");
    assert.equal(Buffer.from(await file.arrayBuffer()).toString("base64"),icon);
  }
  assert.equal((await f.bot().runOnce()).events,0);
});

test("stock badges use distinct game artwork until an administrator replaces it",async t=>{
  const f=await fixture(t);enableFiles(f);
  f.events=["developer","verified_designer","closed_beta_tester"].map((badge,i)=>
    badgeEvent(i+1,"award",{badge,badgeImage:undefined}));
  f.events.push(badgeEvent(4,"edit",{badge:"developer"}));
  await f.bot().runOnce();
  const pngs=await Promise.all(f.calls.filter(c=>c.form).map(async c=>
    Buffer.from(await c.form.get("files[0]").arrayBuffer()).toString("base64")));
  assert.equal(pngs.length,4);assert.equal(new Set(pngs).size,4);assert.equal(pngs[3],icon);
});

test("no files for reports, ordinary events, malformed icons or channels without Attach Files",async t=>{
  const f=await fixture(t);
  f.events=[badgeEvent(1,"award")];
  assert.equal((await f.bot().runOnce()).canAttachBadges,false);
  enableFiles(f);
  const corrupt=Buffer.from(icon,"base64");corrupt[45]^=1;
  for(const badgeImage of [undefined,"https://example.invalid/x.png",icon+" ","A".repeat(12292),corrupt.toString("base64")]){
    f.events.push(badgeEvent(f.events.length+1,"edit",{badgeImage}));
  }
  for(const type of ["report","appeal","ban"])f.events.push({...event(f.events.length+1,type),
    category:"account",badge:"developer",badgeImage:icon});
  await f.bot().runOnce();
  assert.equal(f.messages.length,f.events.length);
  assert.ok(f.messages.every(m=>!m.attachments&&!m.embeds[0].thumbnail));
  assert.ok(!JSON.stringify(f.messages).includes(icon));
  assert.equal(f.calls.filter(c=>c.form).length,0);
});

test("a rejected upload falls back to one text log, a lost response recovers without reposting",async t=>{
  const f=await fixture(t);enableFiles(f);f.rejectFile=true;
  f.events=[badgeEvent(1,"create")];
  await f.bot().runOnce();
  assert.equal(f.messages.length,1);assert.equal(f.messages[0].attachments,undefined);
  assert.equal(f.calls.filter(c=>c.form).length,1);
  f.rejectFile=false;f.lose=true;f.events.push(badgeEvent(2,"edit"));
  await assert.rejects(f.bot().runOnce(),/DISCORD_NETWORK/);
  assert.equal((await f.bot().runOnce()).recovered,1);
  assert.equal(f.messages.length,2);
  assert.equal(f.calls.filter(c=>c.form).length,2);
});

test("custom badge activity keeps names inert and private profile labels follow display choices",()=>{
  const key="custom_"+"a".repeat(32);
  for(const action of ["create","edit","retire","restore","delete","award","revoke"]){
    const message=renderEvent({...event(5,"badge_"+action),caseId:null,category:"account",badge:key,
      badgeName:"Cartographer @everyone",actorUsername:"Atlas",targetUsername:"Ocean",decisionReason:"Map project"});
    assert.deepEqual(message.allowed_mentions.parse,[]);
    const fields=Object.fromEntries(message.embeds[0].fields.map(f=>[f.name,f.value]));
    assert.match(fields.Badge,/Cartographer/);
    assert.doesNotMatch(JSON.stringify(message),/@everyone/);
    assert.match(fields.Staff,/Atlas/);
    assert.equal(Boolean(fields.Account),["award","revoke"].includes(action));
    assert.match(fields.Reason,/Map project/);
  }
  assert.deepEqual(displayedBadgeLabels({displayed:[key,"administrator","developer",key],
    badgeNames:{[key]:"Cartographer",administrator:"Fake",developer:"Contributor",verified_designer:"Hidden"}}),
    ["`Cartographer`","`Contributor`"]);
});

test("badge events use the changed badge, including the original single-badge format",()=>{
  for(const [badge,name] of [["developer","Developer"],["verified_designer","Verified Designer"],[undefined,"Closed Beta Tester"]]){
    for (const action of ["award","revoke"]){
      const item={...event(3,"badge_"+action),badge};
      assert.equal(renderEvent(item).embeds[0].title,name+(action==="award"?" awarded":" revoked"));
    }
  }
  assert.throws(()=>renderEvent({...event(3,"badge_award"),badge:"administrator"}),/DISCORD_BAD_EVENT/);
});
test("administrator log identifies the affected account and manual operation without a Discord mention",()=>{
  for(const type of ["appoint_administrator","revoke_administrator"]){
    const body=renderEvent({...event(1,type),category:"account",caseId:null,targetUsername:"OwnerQA",actorUsername:"ForgedActor"});
    assert.deepEqual(body.embeds[0].fields,[
      {name:"Account",value:"`OwnerQA`",inline:true},{name:"Changed via",value:"Supabase",inline:true},
      {name:"Reason",value:"No reason recorded"}]);
    assert.deepEqual(body.allowed_mentions,{parse:[]});
    assert.equal(body.embeds[0].footer.text,"erafield · event 1");
  }
});
test("private log displays names for decisions only, validates canonical names, keeps older rows readable",()=>{
  for(const [type,category,field] of [["badge_revoke","account","Account"],["badge_award","account","Account"],
    ["appoint_moderator","account","Account"],["revoke_moderator","account","Account"],["remove","review","Author"],
    ["restore","scenario","Creator"],["dismiss","flag","Creator"],["direct_remove","pack","Creator"]]){
    const log={...event(7,type),category,targetUsername:"Game__User",actorUsername:"TeamQA",reporter:"ReporterQA"};
    const body=renderEvent(log);
    assert.deepEqual(body.embeds[0].fields.filter(f=>f.name===field||f.name==="Staff"),[
      {name:field,value:"`Game__User`",inline:true},{name:"Staff",value:"`TeamQA`",inline:true}]);
    assert.doesNotMatch(JSON.stringify(body),/ReporterQA|private|everyone|redacted|@/);
    assert.equal(renderEvent(event(4,type)).embeds[0].fields[0].name,"Subject");
    for(const bad of ["@everyone","<@1234>","https://example.test","aaaaaaaaaaaaaaaaaaaaaaaaa","abc\n","a`b",1234,["abc"]]){
      const fields=renderEvent({...log,targetUsername:bad,actorUsername:bad}).embeds[0].fields;
      assert.deepEqual(fields.map(f=>f.name),["Subject","Case","Reason"]);
    }
  }
  for(const type of ["report","appeal"]){
    const data=renderEvent({...event(8,type),targetUsername:"GameQA",actorUsername:"TeamQA",reporter:"ReporterQA"});
    assert.doesNotMatch(JSON.stringify(data),/GameQA|TeamQA|ReporterQA|private|redacted|@/);
  }
});
test("only staff decision reasons reach the private log, including manual role changes",async t=>{
  const f=await fixture(t);f.desired=[];
  const decisionReason="Approved a revised timeline";
  f.events=["report","appeal","feature","verify","appoint_administrator","revoke_administrator","badge_award","ban"]
    .map((type,i)=>({...event(i+1,type),decisionReason,reporter:"ReporterQA",explanation:"private appeal",evidence:"private evidence"}));
  assert.equal((await f.bot().runOnce()).events,f.events.length);
  assert.equal(f.messages.length,f.events.length);
  for(const body of f.messages){
    const reason=body.embeds[0].fields.find(x=>x.name==="Reason");
    if(body.channel_id===config.logChannelId){
      assert.deepEqual(reason,{name:"Reason",value:"`"+decisionReason+"`"});
    }else{
      assert.equal(body.channel_id,config.reportsChannelId);
      assert.equal(reason,undefined);
      assert.ok(!JSON.stringify(body).includes(decisionReason));
    }
    assert.deepEqual(body.allowed_mentions,{parse:[]});
    assert.doesNotMatch(JSON.stringify(body),/redacted|ReporterQA|private/);
  }
  assert.equal((await f.bot().runOnce()).events,0);
});
test("private log reasons are bounded inert text without links, mentions or identity tokens",()=>{
  const reason=decisionReason=>renderEvent({...event(1,"feature"),decisionReason}).embeds[0].fields.at(-1).value;
  for(const value of [undefined,null,5,{},[],true,"","  \n\t\u202e"])assert.equal(reason(value),"No reason recorded");
  const input="\u202eReview\n``` **rule 6** @everyone <@123> <#"+id(2)+"> https://host.invalid/secret user@hidden.invalid "+event(1).caseId+" "+"f".repeat(64);
  const output=reason(input);
  assert.ok(output.startsWith("`Review **rule 6** ")&&output.endsWith("`"));
  assert.equal(output.split("`").length,3);
  assert.doesNotMatch(output,/[@<>\n\u202e]|invalid|secret|everyone|123|[0-9]{17}|[0-9a-f]{8}/);
  const long=reason("\u{1f30e}".repeat(1000));
  assert.ok(long.length<=1024&&long.isWellFormed()&&long.endsWith("\u2026`"));
});
