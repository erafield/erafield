// Discord API v10. Both routing IDs and current permissions are checked before mutations.
import {setTimeout as delay} from "node:timers/promises";

export const guildId="1577866901466386482";
export const fields=["moderator","qaTester","verified"];
const labels={moderator:"moderator",qaTester:"qatester",verified:"verified",trustee:"trustee"};
const suffixes={log:"erafield-log",reports:"erafield-reports"};
const admin=8n, view=1024n, send=2048n, embed=16384n, manage=1n<<28n;
export const readHistory=65536n;
export const attachFiles=1n<<15n;
export const validId=id=>typeof id==="string"&&/^[1-9]\d{16,19}$/.test(id)&&BigInt(id)<=18446744073709551615n;
export function requireThat(ok,code="DISCORD_INVALID_RESPONSE"){if(!ok)throw Error(code);}
const bits=value=>{
  requireThat(typeof value==="string"&&/^(0|[1-9]\d{0,19})$/.test(value));
  return BigInt(value);
};
export function rest({token,fetchImpl=fetch,sleep=delay}){
  requireThat(typeof token==="string"&&token.length>0&&!/\s/.test(token),"DISCORD_CONFIGURATION");
  let blockedUntil=0;
  return async function request(path,{method="GET",data,member=false,interaction=false}={}){
    const headers={"User-Agent":"DiscordBot (https://erafield.net, 1.0)"};
    if(!interaction)headers.Authorization="Bot "+token;
    const form=data instanceof FormData;
    if(data&&!form)headers["Content-Type"]="application/json";
    for(let i=0;i<3;i++){
      if(!interaction&&blockedUntil>Date.now())await sleep(blockedUntil-Date.now());
      let response,body;
      try{
        response=await fetchImpl("https://discord.com/api/v10"+path,{
          method,headers,body:form?data:data?JSON.stringify(data):undefined,redirect:"error",cache:"no-store",
          signal:AbortSignal.timeout(interaction?2500:12000)
        });
        if(response.status!==204)body=await response.json().catch(()=>null);
      }catch{throw Error("DISCORD_NETWORK");}
      const cooldown=response.status===429?body?.retry_after??response.headers?.get("retry-after")??5:
        response.headers?.get("x-ratelimit-remaining")==="0"?response.headers.get("x-ratelimit-reset-after"):0;
      if(!interaction&&Number(cooldown)>0){
        blockedUntil=Math.max(blockedUntil,Date.now()+Math.ceil(Math.min(86400,Number(cooldown))*1000)+100);
      }
      if(response.status===429&&!interaction&&Number(cooldown)<=30)continue;
      if(member&&response.status===404&&body?.code===10007)return null;
      if(form&&((response.status===403&&body?.code===50013)||(response.status===400&&body?.code===50035))){
        throw Error("DISCORD_ATTACHMENT_REJECTED");
      }
      requireThat(response.ok,"DISCORD_HTTP_"+response.status);
      if(response.status===204)return undefined;
      requireThat(body);
      return body;
    }
    throw Error("DISCORD_RATE_LIMITED");
  };
}

export function validateConfig(c){
  requireThat(c?.guildId===guildId,"DISCORD_WRONG_GUILD");
  const ids=[c.guildId,c.trusteeRoleId,...fields.map(k=>c[k+"RoleId"]),c.logChannelId,c.reportsChannelId];
  requireThat(ids.every(validId)&&new Set(ids).size===ids.length,"DISCORD_INVALID_IDS");
}
const roleName=(name,expected)=>typeof name==="string"&&name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu,"")===expected;
const channelName=(name,expected)=>typeof name==="string"&&
  name.toLowerCase().replace(/^[^\p{L}\p{N}]+/u,"")===expected;

export async function identity(api){
  const me=await api("/users/@me");
  requireThat(validId(me?.id)&&me.bot===true,"DISCORD_BOT_REQUIRED");
  return me.id;
}
export async function guildAccess(api,botId){
  const guild=await api("/guilds/"+guildId);
  requireThat(guild?.id===guildId&&validId(guild.owner_id)&&Array.isArray(guild.roles),"DISCORD_WRONG_GUILD");
  const roles=new Map(guild.roles.map(r=>[r.id,r]));
  requireThat(roles.has(guildId)&&roles.size===guild.roles.length&&guild.roles.every(r=>
    validId(r.id)&&Number.isSafeInteger(r.position)&&typeof r.name==="string"&&typeof r.managed==="boolean"));
  const member=await api("/guilds/"+guildId+"/members/"+botId);
  requireThat(member?.user?.id===botId&&Array.isArray(member.roles)&&member.roles.every(id=>roles.has(id)));
  let permissions=bits(roles.get(guildId).permissions),position=0;
  for(const id of member.roles){
    permissions|=bits(roles.get(id).permissions);
    position=Math.max(position,roles.get(id).position);
  }
  return {botId,owner:guild.owner_id,permissions,position,roles,member};
}
export function checkGuild(g,c){
  requireThat(g.owner!==g.botId&&!(g.permissions&admin),"DISCORD_BOT_ADMIN");
  requireThat(g.permissions&manage,"DISCORD_MANAGE_ROLES_REQUIRED");
  for(const [key,name] of Object.entries(labels)){
    const role=g.roles.get(c[key+"RoleId"]);
    requireThat(role&&roleName(role.name,name),"DISCORD_ROLE_MISMATCH");
    if(key==="trustee")continue;
    requireThat(!role.managed&&role.position>0&&role.position<g.position&&
      !(bits(role.permissions)&(admin|manage)),"DISCORD_ROLE_UNSAFE");
  }
}

export function checkChannel(g,c,key,channel){
  requireThat(channel?.id===c[key+"ChannelId"]&&channel.guild_id===guildId&&channel.type===0&&
    channelName(channel.name,suffixes[key])&&Array.isArray(channel.permission_overwrites),"DISCORD_CHANNEL_MISMATCH");
  // Discord manages the audience. Only evaluate overrides that affect our bot.
  let everyone={yes:0n,no:0n},allow=0n,deny=0n,personal=null;
  const seen=new Set();
  for(const o of channel.permission_overwrites){
    if(o.type===1&&o.id!==g.botId)continue;
    if(o.type===0&&o.id!==guildId&&!g.member.roles.includes(o.id))continue;
    requireThat(validId(o.id)&&!seen.has(o.id)&&[0,1].includes(o.type),"DISCORD_OVERWRITE");
    seen.add(o.id);
    const yes=bits(o.allow),no=bits(o.deny);
    if(o.type===0&&o.id===guildId){everyone={yes,no};continue;}
    if(o.type===1)personal={yes,no};
    else {allow|=yes;deny|=no;}
  }
  let permissions=(((g.permissions&~everyone.no)|everyone.yes)&~deny)|allow;
  if(personal)permissions=(permissions&~personal.no)|personal.yes;
  requireThat((permissions&(view|send|embed))===(view|send|embed),"DISCORD_CHANNEL_PERMISSIONS");
  return permissions;
}
export async function preflight(api,c){
  validateConfig(c);
  const g=await guildAccess(api,await identity(api));
  checkGuild(g,c);
  let canAttachBadges=false;
  for(const key of Object.keys(suffixes)){
    const permissions=checkChannel(g,c,key,await api("/channels/"+c[key+"ChannelId"]));
    if(key==="log")canAttachBadges=!!(permissions&attachFiles);
  }
  return {...g,canAttachBadges};
}

export async function discover(options){
  requireThat(options?.guildId===guildId,"DISCORD_WRONG_GUILD");
  const api=rest(options);
  const botId=await identity(api),g=await guildAccess(api,botId);
  const rows=await api("/guilds/"+guildId+"/channels");
  requireThat(Array.isArray(rows)&&rows.every(r=>validId(r.id)&&r.guild_id===guildId));
  const channels=rows.map(({id,name,type})=>({id,name,type}));
  const roles=[...g.roles.values()].map(({id,name,permissions,position,managed})=>({id,name,permissions,position,managed}));
  const metadata={guildId,botId,botPosition:g.position,botPermissions:String(g.permissions),roles,channels};
  const unique=list=>list.length===1?list[0].id:null;
  const c={guildId};
  for(const [key,name] of Object.entries(labels))c[key+"RoleId"]=unique(roles.filter(r=>roleName(r.name,name)));
  for(const [key,name] of Object.entries(suffixes))c[key+"ChannelId"]=unique(rows.filter(r=>r.type===0&&channelName(r.name,name)));
  let config=null;
  try{
    validateConfig(c);config=c;checkGuild(g,c);
    for(const key of Object.keys(suffixes))checkChannel(g,c,key,rows.find(r=>r.id===c[key+"ChannelId"]));
    return {...metadata,config,ready:true,issue:null};
  }catch(error){return {...metadata,config,ready:false,issue:error.message};}
}
