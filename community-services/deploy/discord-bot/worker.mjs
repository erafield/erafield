import {mkdir,open,readFile,rename,unlink} from "node:fs/promises";
import {join,isAbsolute,resolve} from "node:path";
import {randomUUID} from "node:crypto";
import {attachFiles,checkChannel,checkGuild,fields,guildAccess,guildId,preflight,readHistory,requireThat,validId} from "./discord.mjs";
import {badgePng,illustratedMessage} from "./badgeArtwork.mjs";

const editorialTitles={
  feature:"Scenario featured",unfeature:"Scenario removed from Featured",
  verify:"Scenario version verified",unverify:"Scenario verification removed"
};
const titles={
  ...editorialTitles,
  report:"New report",appeal:"New appeal",remove:"Publication removed",dismiss:"Report dismissed",
  direct_remove:"Direct removal",uphold:"Decision upheld",restore:"Publication restored",reverse:"Restriction reversed",
  appoint_moderator:"Moderator appointed",revoke_moderator:"Moderator access revoked",
  appoint_administrator:"Administrator appointed",revoke_administrator:"Administrator access revoked",
  restrict_publishing:"Publishing restricted",lift_publishing:"Publishing restored",ban:"Account banned",
  badge_award:"Closed Beta Tester awarded",badge_revoke:"Closed Beta Tester revoked",
  badge_create:"Badge created",badge_edit:"Badge edited",badge_retire:"Badge retired",
  badge_restore:"Badge restored",badge_delete:"Badge deleted"
};
export const badgeTitles=Object.freeze({
  developer:"Developer",verified_designer:"Verified Designer",closed_beta_tester:"Closed Beta Tester"
});
const categories={scenario:"World",flag:"Flag",pack:"Flag pack",review:"Review",account:"Account"};
const reportCategories={
  rights:"Rights or attribution",metadata:"Misleading listing",content:"Inappropriate content",
  harassment:"Harassment",spam:"Spam",other:"Other"
};
const safeName=v=>typeof v==="string"&&/^[A-Za-z0-9][A-Za-z0-9_]{1,22}[A-Za-z0-9]$/.test(v);
const decimal=v=>typeof v==="string"&&/^[1-9]\d{0,18}$/.test(v);
const uuid=v=>typeof v==="string"&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(v);
const flagShape=row=>row&&fields.every(key=>typeof row[key]==="boolean");
const binding=(c,botId)=>[guildId,botId,...fields.map(k=>c[k+"RoleId"]),c.trusteeRoleId,c.logChannelId,c.reportsChannelId].join(":");

// Only use dedicated display fields from the bridge. Never fall back to raw
// explanations, review bodies, evidence or actor information.
function plainText(value){
  if(typeof value!=="string")return "";
  return value.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu," ")
    .replace(/[`<>]/g," ").trim().split(/\s+/u)
    .map(word=>/@|https?:\/\/|www\.|discord\.gg\/|[0-9]{17,}|[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}|[0-9a-f]{64}/i.test(word)?"[redacted]":word)
    .join(" ");
}

function inertText(value){
  const plain=plainText(value);
  if(!plain)return "";
  // A single code span keeps user markup inert. Bound the complete field
  // to 1024 UTF-16 units without cutting a supplementary character in half.
  const text=plain.length<=1022?plain:plain.slice(0,1021).replace(/[\uD800-\uDBFF]$/,"")+"\u2026";
  return "`"+text+"`";
}

// Up to 2,000 Unicode characters can take 4,000 UTF-16 units. Leave room
// for the other fields and never split a surrogate pair or a code span.
function commentFields(value){
  const plain=plainText(value);
  const parts=[];
  for(let offset=0;offset<plain.length&&parts.length<4;){
    const last=parts.length===3&&plain.length-offset>1022;
    const part=plain.slice(offset,offset+(last?1021:1022)).replace(/[\uD800-\uDBFF]$/,"");
    if(!part)break;
    parts.push({name:parts.length?"Comment (continued)":"Reporter's comment",
      value:"`"+part+(last?"\u2026":"")+"`"});
    offset+=part.length;
  }
  return parts;
}

function reportFields(kind,details){
  if(!details||typeof details.category!=="string"||!Object.hasOwn(reportCategories,details.category))return [];
  const fields=[];
  const label=inertText(details.title);
  if(label)fields.push({name:kind==="review"?"Review of":categories[kind],value:label});
  if((kind==="scenario"||kind==="review")&&Number.isSafeInteger(details.version)&&details.version>0)
    fields.push({name:"Version",value:String(details.version),inline:true});
  if(safeName(details.creator))
    fields.push({name:kind==="review"?"Author":"Creator",value:"`"+details.creator+"`",inline:true});
  fields.push({name:"Category",value:reportCategories[details.category],inline:true});
  fields.push(...commentFields(details.comment));
  return fields;
}

const customBadge=key=>typeof key==="string"&&/^custom_[0-9a-f]{32}$/.test(key);
function badgeLabel(name){
  return typeof name==="string"&&Array.from(name).length<=40?inertText(name):"";
}

export function displayedBadgeLabels(profile){
  const displayed=Array.isArray(profile.displayed)?profile.displayed:[];
  if(!profile.badgeNames)return Object.keys(badgeTitles).filter(k=>displayed.includes(k)).map(k=>badgeTitles[k]);
  const labels=[];
  let length=0;
  for(const key of new Set(displayed)){
    if(typeof key!=="string"||(!customBadge(key)&&!Object.hasOwn(badgeTitles,key)))continue;
    const label=badgeLabel(profile.badgeNames[key])||badgeTitles[key];
    if(!label)continue;
    if((length+=label.length+2)>1920){labels.push("…");break;}
    labels.push(label);
  }
  return labels;
}

export function renderEvent(event){
  const {type,channel,category,createdAt,caseId,id}=event;
  const report=type==="report"||type==="appeal";
  requireThat(typeof type==="string"&&Object.hasOwn(titles,type)&&decimal(id)&&
    typeof category==="string"&&Object.hasOwn(categories,category)&&channel===(report?"reports":"log")&&
    typeof createdAt==="string"&&Number.isFinite(Date.parse(createdAt))&&
    (caseId==null||uuid(caseId)),"DISCORD_BAD_EVENT");
  const editorial=Object.hasOwn(editorialTitles,type);
  if(editorial)requireThat(category==="scenario"&&uuid(caseId),"DISCORD_BAD_EVENT");
  let title=titles[type];
  const assignment=type==="badge_award"||type==="badge_revoke";
  const catalog=type.startsWith("badge_")&&!assignment;
  let badge="";
  if(catalog||(assignment&&event.badge!=null)){
    requireThat(typeof event.badge==="string"&&(customBadge(event.badge)||Object.hasOwn(badgeTitles,event.badge)),"DISCORD_BAD_EVENT");
    if(catalog||event.badgeName!=null||customBadge(event.badge)){
      requireThat(category==="account","DISCORD_BAD_EVENT");
      badge=badgeLabel(event.badgeName)||badgeTitles[event.badge]||"Custom badge";
    }
    if(assignment)title=(badge?"Badge":badgeTitles[event.badge])+(type==="badge_award"?" awarded":" revoked");
  }
  const manual=type==="appoint_administrator"||type==="revoke_administrator";
  const fields=type==="report"&&category!=="account"&&caseId?reportFields(category,event.reportDetails):[];
  const target=!report&&!catalog&&safeName(event.targetUsername);
  // Public, user-supplied names are inert text, never markdown or mentions.
  const scenario=editorial&&typeof event.scenarioTitle==="string"&&
    Number.isSafeInteger(event.scenarioOrdinal)&&event.scenarioOrdinal>0
    ?Array.from(event.scenarioTitle.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu," ").replace(/[`@<>]/g," ").replace(/\s+/g," ").trim()).slice(0,160).join(""):"";
  if(fields.length)title="New "+categories[category].toLowerCase()+" report";
  else if(badge)fields.push({name:"Badge",value:badge,inline:true});
  else if(scenario)fields.push({name:"Scenario",value:"`"+scenario+"`",inline:true});
  else if(!target||category!=="account")fields.push({name:"Subject",value:categories[category],inline:true});
  if(target)fields.push({name:category==="account"?"Account":category==="review"?"Author":"Creator",
    value:"`"+event.targetUsername+"`",inline:true});
  if(manual)fields.push({name:"Changed via",value:"Supabase",inline:true});
  else if(!report&&safeName(event.actorUsername))fields.push({name:"Staff",value:"`"+event.actorUsername+"`",inline:true});
  if(scenario)fields.push({name:"Version",value:String(event.scenarioOrdinal),inline:true});
  else if(caseId)fields.push({name:editorial?"Version":"Case",value:caseId});
  if(!report)fields.push({name:"Reason",value:inertText(event.decisionReason)||"No reason recorded"});
  return {nonce:"ef-"+id,enforce_nonce:true,allowed_mentions:{parse:[]},embeds:[{
    title,color:report?0xd4b46a:0x477f80,timestamp:new Date(createdAt).toISOString(),
    fields,footer:{text:"erafield · event "+id}
  }]};
}

async function load(path,key){
  let state;
  try{state=JSON.parse(await readFile(path,"utf8"));}
  catch(e){
    if(e.code==="ENOENT")return {version:1,key,owned:{},cursor:null,pending:null};
    throw Error("DISCORD_STATE_UNREADABLE");
  }
  requireThat(state?.version===1&&state.key===key&&(state.cursor===null||decimal(state.cursor))&&
    (state.pending===null||decimal(state.pending?.id)&&Number.isFinite(state.pending.since))&&
    state.owned&&typeof state.owned==="object"&&!Array.isArray(state.owned)&&
    Object.entries(state.owned).every(([id,names])=>validId(id)&&Array.isArray(names)&&names.every(k=>fields.includes(k))),
    "DISCORD_INVALID_STATE");
  return state;
}
async function save(dir,path,state){
  const temp=path+"."+randomUUID();
  await mkdir(dir,{recursive:true,mode:0o700});
  const file=await open(temp,"wx",0o600);
  try{
    try{await file.writeFile(JSON.stringify(state));await file.sync();}finally{await file.close();}
    await rename(temp,path);
    if(process.platform!=="win32"){
      const parent=await open(dir,"r");
      try{await parent.sync();}finally{await parent.close();}
    }
  }finally{await unlink(temp).catch(()=>{});}
}

// Fetch and validate the entire desired set before interpreting absence as unlinking.
async function snapshot(query){
  const desired=new Map();
  let after=null;
  do{
    const page=await query({operation:"roles",after,limit:100});
    requireThat(Array.isArray(page?.items)&&page.items.length<=100,"DISCORD_BAD_SNAPSHOT");
    for(const row of page.items){
      requireThat(validId(row?.discordId)&&flagShape(row)&&(!after||BigInt(row.discordId)>BigInt(after)),"DISCORD_BAD_SNAPSHOT");
      desired.set(row.discordId,row);after=row.discordId;
    }
    requireThat(page.next===null||page.items.length>0&&page.next===after,"DISCORD_BAD_CURSOR");
    if(page.next===null)return desired;
  }while(desired.size<100000);
  throw Error("DISCORD_SNAPSHOT_LIMIT");
}
async function membership(api,id){
  const member=await api("/guilds/"+guildId+"/members/"+id,{member:true});
  if(member===null)return null;
  requireThat(member?.user?.id===id&&!member.user.bot&&Array.isArray(member.roles)&&member.roles.every(validId),
    "DISCORD_MEMBER_MISMATCH");
  return new Set(member.roles);
}
async function reconcile(ctx,id,row){
  const {api,config:c,query,state,commit,stats,botId,dryRun}=ctx;
  requireThat(validId(id)&&id!==botId,"DISCORD_MEMBER_MISMATCH");
  const owned=new Set(state.owned[id]??[]);
  async function remember(){
    if(owned.size)state.owned[id]=[...owned];else delete state.owned[id];
    await commit();
  }
  const current=await membership(api,id);
  if(!current){
    if(owned.size){owned.clear();await remember();}
    stats.absent++;return;
  }
  for(const name of owned)if(!current.has(c[name+"RoleId"]))owned.delete(name);
  if(owned.size!==(state.owned[id]?.length??0))await remember();
  for(const adding of [false,true])for(const name of fields){
    const role=c[name+"RoleId"],wanted=row?.[name]===true;
    if(wanted!==adding||current.has(role)===wanted||!adding&&!owned.has(name))continue;
    const g=await guildAccess(api,botId);
    checkGuild(g,c);
    const fresh=await query({operation:"profile",discordId:id});
    requireThat(fresh===null||flagShape(fresh),"DISCORD_BAD_PROFILE");
    const observed=await membership(api,id);
    if(!observed||observed.has(role)===wanted||(fresh?.[name]===true)!==wanted){
      stats.changed++;continue;
    }
    if(!dryRun){
      // A single role endpoint never overwrites unrelated, manual or Trustee assignments.
      await api("/guilds/"+guildId+"/members/"+id+"/roles/"+role,{method:adding?"PUT":"DELETE"});
      if(adding)owned.add(name);else owned.delete(name);
      await remember();
      const confirmed=await membership(api,id);
      requireThat(confirmed&&confirmed.has(role)===wanted,"DISCORD_ROLE_UNCONFIRMED");
    }
    if(adding)stats.added++;else stats.removed++;
  }
}

// Discord nonce checking has a short window. For older ambiguous posts require
// a verified match in private history or a complete lookback before retry.
async function findPrior(ctx,channel,permissions,body){
  const {api,botId,state}=ctx;
  if(!(permissions&readHistory)){
    requireThat(Date.now()-state.pending.since<60000,"DISCORD_HISTORY_REQUIRED");
    return false;
  }
  const messages=await api("/channels/"+channel+"/messages?limit=100");
  requireThat(Array.isArray(messages)&&messages.length<=100,"DISCORD_HISTORY_REQUIRED");
  const marker=body.embeds[0].footer.text;
  if(messages.some(m=>m.channel_id===channel&&m.author?.id===botId&&m.embeds?.[0]?.footer?.text===marker))return true;
  requireThat(messages.length<100||Date.parse(messages.at(-1)?.timestamp)<state.pending.since-60000,
    "DISCORD_HISTORY_GAP");
  return false;
}
async function postEvent(api,channel,event,body,permissions){
  const post=data=>api("/channels/"+channel+"/messages",{method:"POST",data});
  const png=permissions&attachFiles?badgePng(event):null;
  if(png){
    try{return await post(illustratedMessage(body,png));}
    catch(error){
      // Only a definitive rejection can retry as text. Ambiguous failures
      // must use the existing pending-message recovery and the same nonce.
      if(error.message!=="DISCORD_ATTACHMENT_REJECTED")throw error;
    }
  }
  return post(body);
}
async function events(ctx){
  const {api,botId,state,config:c,query,commit,stats,dryRun}=ctx;
  const page=await query({operation:"events",after:state.cursor,limit:25,badgeArt:true});
  requireThat(Array.isArray(page?.items)&&page.items.length<=25&&
    (page.next===null||page.items.length>0&&page.next===page.items.at(-1).id),"DISCORD_BAD_EVENTS");
  requireThat(!state.pending||state.pending.id===page.items[0]?.id,"DISCORD_OUTBOX_CHANGED");
  for(const event of page.items){
    const body=renderEvent(event);
    requireThat(!state.cursor||BigInt(event.id)>BigInt(state.cursor),"DISCORD_EVENT_ORDER");
    const channel=c[event.channel+"ChannelId"];
    const g=await guildAccess(api,botId);
    checkGuild(g,c);
    const permissions=checkChannel(g,c,event.channel,await api("/channels/"+channel));
    if(!dryRun){
      if(state.pending&&await findPrior(ctx,channel,permissions,body))stats.recovered++;
      else{
        if(!state.pending){state.pending={id:event.id,since:Date.now()};await commit();}
        const receipt=await postEvent(api,channel,event,body,permissions);
        requireThat(validId(receipt?.id)&&receipt.channel_id===channel&&receipt.author?.id===botId,
          "DISCORD_UNCONFIRMED_MESSAGE");
      }
    }
    state.pending=null;state.cursor=event.id;await commit();stats.events++;
  }
  stats.more=page.next!==null;
}

const active=new Set();
export function worker({api,config,query,stateDir}){
  requireThat(typeof query==="function"&&typeof stateDir==="string"&&isAbsolute(stateDir),"DISCORD_CONFIGURATION");
  const path=join(stateDir,"discord-worker.json");
  const lock=resolve(stateDir);
  return async function run({dryRun=false}={},subject=null){
    requireThat(!active.has(lock)&&typeof dryRun==="boolean","DISCORD_WORKER_BUSY");
    active.add(lock);
    try{
      const {botId,canAttachBadges}=await preflight(api,config);
      const state=await load(path,binding(config,botId));
      const stats={dryRun,canAttachBadges,added:0,removed:0,absent:0,changed:0,events:0,recovered:0,more:false,failures:0};
      const commit=async()=>{if(!dryRun)await save(stateDir,path,state);};
      const ctx={api,config,query,state,commit,stats,botId,dryRun};
      if(subject){
        const row=await query({operation:"profile",discordId:subject});
        requireThat(row===null||flagShape(row),"DISCORD_BAD_PROFILE");
        await reconcile(ctx,subject,row);
        return stats;
      }
      let eventFailure,roleFailure;
      try{await events(ctx);}catch(e){eventFailure=e;}
      try{
        const desired=await snapshot(query);
        // Ownership first so unlinks and revocations are not starved by additions.
        for(const id of new Set([...Object.keys(state.owned),...desired.keys()])){
          try{await reconcile(ctx,id,desired.get(id));}
          catch(e){stats.failures++;roleFailure=e;if(stats.failures>=3)break;}
        }
      }catch(e){roleFailure=e;}
      if(eventFailure||roleFailure)throw eventFailure||roleFailure;
      return stats;
    }finally{active.delete(lock);}
  };
}
