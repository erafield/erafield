// From repository root: node --test src/Game/AI/diplomacyBoundary.test.js
// Intercept caller bodies at their I/O edges. All state is in this test process.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

globalThis.fetch = async () => { throw Error("offline test"); };
const local = file => pathToFileURL(resolve("src",file));
const api = file => import(local("Game/AI/"+file+".js"));
const source = (name=>readFileSync(local("Game/AI/"+name),"utf8"));
const main=source("main.jsx"), play=source("gameplay.js");
const promptPack=JSON.parse(readFileSync(local("Game/AI/defaultPrompts.json"),"utf8"));
const {viewAsSeen,normalizeEvents,normalizeChats,normalizeWorldState}=await import(local("runtime/gameState.js"));
const {primeJson,JSON_URLS}=await import(local("runtime/assets.js"));
const {buildPromptContext,resolveHelperValues}=await api("promptContext");
const {renderTemplateCached}=await api("promptLayout");
const {buildIdleConversationBrief}=await import(local("runtime/idleConversationContext.js"));
const P="Baltic Union", S="Soviet Union", N="Neutral Observer";
const date="1942-10-04", earlier="1942-10-03";
const town={id:"town",name:"Leningrad",country:S};
const publicEvent={id:"public",date:earlier,kind:"world",title:"PUBLIC-POSTAL",description:"The post office opened."};
const secret={id:"secret",date:earlier,kind:"intel",audience:[P],title:"Restricted",description:"PLAYER-ONLY-INTEL"};
const mapSource={regionCatalog:[town],nationTags:{}};
const world=(held=true)=>normalizeWorldState({
  wars:[{id:"east",sideA:[P],sideB:[S],status:"active"}],
  regionOwnershipOverrides:held?{town:P}:{},regionSovereigntyOverrides:held?{town:S}:{},
  institutions:{byId:{council:{id:"council",name:"Council",status:"active",
    members:[P,S,N].map(polity=>({polity,status:"member"}))}}},
});
const fixture=()=>({game:{country:P,gameDate:date,startDate:earlier,round:2},
  world:world(),events:normalizeEvents([publicEvent,secret]),chats:[],actions:[],advisor:[]});
const blank=()=>"", noop=()=>{}, pass=x=>x;
const shared={
  ...await api("standingContext"),...await api("warStatsPrompt"),...await api("idleDiplomaticKnowledge"),
  ...await api("institutionIdleRouting"),...await api("idlePoliticalDiplomacyContext"),
  ...await api("chatVisibility"),...await api("audience"),
  buildIdleConversationBrief,loadRegionCatalog:async()=>[town],hasActorControl:()=>false,
  normalizeString:x=>String(x??"").trim(), normalizeArray:x=>Array.isArray(x)?x:[],
};
const AsyncFunction=Object.getPrototypeOf(async function(){}).constructor;
function execute(args,body){return new AsyncFunction(...Object.keys(args),body)(...Object.values(args));}
function slice(text,start,end){
  const i=text.indexOf(start), j=text.indexOf(end,i+start.length);
  assert.ok(i>=0 && j>i,"update intercepted caller anchors: "+start);
  return text.slice(i,j);
}
const leader=slice(main,"export async function buildDiplomaticSystemPrompt(","// Each recipient has an independent").replace(/^export /,"");
const variables=slice(main,"async function buildPromptVariables(","// What a conversation's prompt reads");
const participant=slice(main,"const participantName =",";")+";";
const idle=slice(play.slice(play.indexOf("export const maybeSendIdleDiplomacy =")),
  "const scopedBundle = buildIdleActorBundle(","// Folded into the chats");

async function direct(entry,b=fixture(),unseen=new Set()){
  const data=new Map(Object.entries({...b,chat:b.chats}).map(([k,v])=>[JSON_URLS[k],v]));
  const args={...shared,entry,JSON_URLS,promptPack,resolveHelperValues,
    ensurePromptsLoaded:noop,readJson:url=>data.get(url),viewAsSeen:x=>viewAsSeen(x,{unseen}),
    buildPromptContext:(bundle,opts)=>buildPromptContext(bundle,{...opts,mapSource}),
    chatPromptDemand:()=>["worldSummaryNoCity","recentEventsLong","recentRoundsWithDates","chatHistoryLong"],
    guardPromptTemplate:(_,text)=>text,renderConversationTemplate:(tpl,v)=>renderTemplateCached(tpl,v).text,
    collapseRepeatedWorldContext:pass,CONVERSATION_IN_TURNS:"",playerActionsFor:pass,advisorOfSeat:pass,
    playerChatsFor:pass,sortDiplomaticChatsByRecentActivity:pass,findPastTalks:()=>null,
    foreignAgentBrief:blank,buildDiplomaticPoliticalContext:()=>null,toCountryName:pass,
    isActiveFeatureEnabled:()=>false,describeTreatyTalk:blank,renderReminders:blank,formatDateReadable:pass,
    describeReportsForPrompt:blank,normalizeReports:()=>[],describePuppetBriefing:blank,
    puppetBriefingFor:noop,getPoliticalProfile:noop};
  return execute(args,[participant,variables,leader,'return buildDiplomaticSystemPrompt([entry], "Baltic Union");'].join("\n"));
}

test("direct retains dated public facts and authorized intelligence",async()=>{
  const b=fixture();
  const text=await direct(S,b);
  assert.match(text,/1942-10-03: PUBLIC-POSTAL/);
  assert.match(text,/Leningrad: sovereign Soviet Union; controller Baltic Union/);
  assert.match(text,/Control as recorded on 1942-10-04/);
  b.events=normalizeEvents([publicEvent,{...secret,audience:[N]}]);
  assert.ok((await direct(N,b)).includes("PLAYER-ONLY-INTEL"),"authorized event was lost");
});

test("direct withholds the player's private event from another government",async()=>{
  const text=await direct(N);
  assert.ok(text.includes("PUBLIC-POSTAL"),"public control missing");
  assert.equal(text.includes("PLAYER-ONLY-INTEL"),false,"private event reached neutral leader");
});

test("missing restore cannot backdate hidden control, including map template",async()=>{
  const b=fixture();
  b.world.simulationHistory=[{fromDate:earlier,toDate:date,date,round:2,eventIds:["capture"]}];
  b.events=normalizeEvents([publicEvent,{id:"capture",date,title:"Capture",kind:"world",description:"HIDDEN-CAPTURE"}]);
  const read=()=>direct(S,b,new Set(["capture"]));
  primeJson(JSON_URLS.snapshots,[{fromDate:earlier,toDate:date,round:1,state:{world:world(false)}}],{cache:true});
  const prior=await read();
  assert.ok(prior.includes("PUBLIC-POSTAL") && !prior.includes("controller Baltic Union"));
  primeJson(JSON_URLS.snapshots,[],{cache:true});
  const limited=await read();
  if (limited==null || limited==="") return; // caller deferred
  const future=/HIDDEN-CAPTURE|controller Baltic Union|Leningrad .*-> Baltic Union|Baltic Union \[1 region\]: Leningrad|enemy holds 1 of its own/;
  assert.equal(future.test(limited),false,"finished occupation reached an earlier reveal date");
});

test("object and string speakers retain the same territorial, war and peace sections",async()=>{
  const plain=await direct(S), object=await direct({name:S,code:"SOV"});
  const markers=["Leningrad: sovereign Soviet Union; controller Baltic Union","[Your Country's Wars]","[Peace]"];
  assert.ok(markers.every(m=>plain.includes(m)),"incomplete string control");
  assert.deepEqual(markers.filter(m=>!object.includes(m)),[],"object speaker lost sections");
});

test("an idle private request cannot relay its completion into Council",async()=>{
  const bundle=fixture(), writes=[], prompts=[];
  bundle.chats=normalizeChats([{id:"pair",countries:[{name:S,code:S}],status:"open",
    messages:[{role:"user",speaker:P,code:P,id:"letter",time:earlier,text:"PRIVATE-CABLE"}]}]);
  assert.ok(shared.resolveIdleInstitutionRoute(bundle.world,{institutionId:"council",playerCountry:P,speaker:S}));
  const args={...shared,bundle,idleActor:S,openChats:bundle.chats,nextTask:noop,
    frontsOn:()=>true, FORMATION_RULE:"Use only authorized formation orders.",
    idleMessageAllowed:(await api("idlePulse")).idleMessageAllowed,round:bundle.game.round,messageLimit:()=>1,
    buildTemplateVariables:(b,opts)=>buildPromptContext(b,{...opts,mapSource,requiredKeys:["worldSummary","recentEvents","chatSummary"]}),
    buildTaskLookups:()=>null,pulseCurrent:()=>true,BACKGROUND_REQUEST:"test",noteVoiceText:blank,
    runJsonTask:async(_,opts)=>{
      const input=opts.userMessage;
      prompts.push(input);
      const openingMessage=input.includes("PRIVATE-CABLE")?"PRIVATE-CABLE":"PUBLIC-POSTAL";
      return {payload:{chat:{speaker:S,openingMessage},chatInstitutionId:"council"}};
    },
    idlePulseUnitOps:()=>[],humanCountriesOf:()=>[P],idlePulseBackoff:{note:noop},fingerprint:"test",
    buildGeneratedChat:async c=>({messages:[{speaker:c.speaker,text:c.openingMessage}]}),
    campaign:"test",expectedIdleActor:S,logDebugEvent:noop,
    commitInstitutionalDiplomaticReply:async args=>{writes.push(args.reply);return null;}};
  assert.equal(await execute(args,idle),null,"do not fall through to Contacts");
  assert.deepEqual(writes,[]);
  assert.ok(prompts.length && prompts[0].includes("1942-10-04"),"dated idle control missing");
  assert.equal(writes.includes("PRIVATE-CABLE"),false,
    "private idle completion sent to Council sink");
});
