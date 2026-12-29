import {badgeTitles} from "./worker.mjs";
import {guildId,requireThat,validId} from "./discord.mjs";

const descriptions={
  verify:"Check your erafield account link",
  profile:"Show your linked erafield profile privately",
  badges:"Show your displayed erafield badges privately",
  status:"Check erafield bot availability",
  reports:"Show open case counts to linked erafield staff",
  sync:"Refresh your managed erafield roles"
};
const unlinked="No active link found. Sign in with Discord in erafield, then try again.";
const unavailable="This request is unavailable. Try again later.";

async function register(api,application){
  const route="/applications/"+application+"/guilds/"+guildId+"/commands";
  const list=await api(route);
  requireThat(Array.isArray(list),"DISCORD_COMMANDS_UNAVAILABLE");
  const commands=new Map();
  for(const item of list){
    if(item.type!==1||!Object.hasOwn(descriptions,item.name))continue;
    // POST with a matching name would overwrite an unrelated command.
    requireThat(validId(item.id)&&item.description===descriptions[item.name]&&!item.options?.length,
      "DISCORD_COMMAND_COLLISION");
    commands.set(item.id,item.name);
  }
  for(const [name,description] of Object.entries(descriptions)){
    if([...commands.values()].includes(name))continue;
    const created=await api(route,{method:"POST",data:{name,description,type:1}});
    requireThat(validId(created?.id)&&created.name===name&&created.guild_id===guildId,"DISCORD_COMMAND_UNCONFIRMED");
    commands.set(created.id,name);
  }
  return commands;
}
async function answer({query,run},name,discordId){
  if(name==="status")return "The erafield bot is connected.";
  if(name==="reports"){
    const counts=await query({operation:"summary",discordId});
    if(!counts)return "This command requires active erafield staff access.";
    requireThat([counts.reports,counts.appeals].every(n=>Number.isSafeInteger(n)&&n>=0));
    return "Open reports: "+counts.reports+". Open appeals: "+counts.appeals+".";
  }
  if(name==="sync"){
    const result=await run({},discordId);
    return result.changed||result.absent?"Membership changed. Please retry.":"Checked your managed roles against erafield.";
  }
  const profile=await query({operation:"profile",discordId});
  if(!profile)return unlinked;
  if(name==="verify")return "Your Discord account is linked to erafield.";
  if(name==="badges"){
    const labels=Object.keys(badgeTitles).filter(k=>Array.isArray(profile.displayed)&&profile.displayed.includes(k)).map(k=>badgeTitles[k]);
    if(profile.staffRole==="administrator")labels.unshift("Administrator");
    else if(profile.staffRole==="moderator")labels.unshift("Moderator");
    return labels.length?"Displayed badges: "+labels.join(", ")+".":"No badges displayed.";
  }
  requireThat(name==="profile"&&typeof profile.username==="string"&&/^[a-zA-Z0-9_]{3,24}$/.test(profile.username));
  return "Your erafield profile: "+profile.username+".";
}
export async function registerCommands(ctx,application){
  const commands=await register(ctx.api,application);
  const recent=new Set();
  let active=0;
  return async function handle(event){
    const user=event?.member?.user,name=event?.data?.name;
    if(event?.guild_id!==guildId||event.application_id!==application||event.type!==2||
      !validId(event.id)||!validId(user?.id)||user.bot||!name||commands.get(event.data.id)!==name||
      typeof event.token!=="string"||!/^[\w.-]{5,512}$/.test(event.token)||recent.has(event.id)||active>=12)return;
    recent.add(event.id);
    if(recent.size>512)recent.delete(recent.values().next().value);
    active++;
    try{
      await ctx.api("/interactions/"+event.id+"/"+event.token+"/callback",
        {interaction:true,method:"POST",data:{type:5,data:{flags:64}}});
      let content;
      try{content=await answer(ctx,name,user.id);}catch{content=unavailable;}
      await ctx.api("/webhooks/"+application+"/"+event.token+"/messages/@original",
        {interaction:true,method:"PATCH",data:{content,allowed_mentions:{parse:[]}}});
    }finally{active--;}
  };
}

// Gateway is used only for guild command interactions. No privileged intents,
// message subscriptions, public HTTP listener or changes to member nicknames.
export function gateway({token,WebSocketImpl=WebSocket,info},application,handle){
  const gatewayUrl=info.url.replace(/\/$/,"");
  let remaining=info.session_start_limit.remaining;
  let socket,reconnect,heartbeat,deadline,session,seq=null,resumeUrl;
  let closed=false,ack=true,attempt=0,ready=false,errors=0;
  const clear=()=>{clearTimeout(heartbeat);clearTimeout(deadline);};
  function retry(invalidate=false){
    if(closed)return;
    clear();ready=false;
    const old=socket;socket=null;
    try{old?.close(4000);}catch{/* Already disconnected. */}
    if(invalidate){session=resumeUrl=null;seq=null;}
    clearTimeout(reconnect);
    const backoff=Math.min(300000,6000*2**Math.min(6,attempt++));
    reconnect=setTimeout(connect,backoff+Math.random()*2000);
  }
  function stop(){
    closed=true;ready=false;
    clear();clearTimeout(reconnect);
    const old=socket;socket=null;
    try{old?.close(1000);}catch{/* Already disconnected. */}
  }
  function connect(){
    if(closed)return;
    try{socket=new WebSocketImpl((resumeUrl||gatewayUrl)+"/?v=10&encoding=json");}
    catch{retry();return;}
    const current=socket;
    const send=(op,d)=>current.send(JSON.stringify({op,d}));
    let hello=false;
    deadline=setTimeout(()=>retry(),30000);
    current.onmessage=({data})=>{
      if(closed||current!==socket)return;
      try{
        const {op,d,s,t}=JSON.parse(data);
        if(Number.isSafeInteger(s))seq=s;
        if(op===10&&!hello){
          hello=true;ack=true;
          const interval=d.heartbeat_interval;
          requireThat(Number.isFinite(interval)&&interval>=1000&&interval<=120000);
          const beat=()=>{
            if(!ack)return retry();
            try{ack=false;send(1,seq);heartbeat=setTimeout(beat,interval);}catch{retry();}
          };
          heartbeat=setTimeout(beat,interval*Math.random());
          if(session&&resumeUrl&&seq!==null)send(6,{token,session_id:session,seq});
          else if(remaining--<=0)stop();
          else send(2,{token,intents:0,presence:{since:null,afk:false,status:"online",activities:[{name:"over erafield",type:3}]},properties:{os:process.platform,browser:"erafield",device:"erafield"}});
        }else if(op===11)ack=true;
        else if(op===1)send(1,seq);
        else if(op===7)retry();
        else if(op===9)retry(d!==true);
        else if(op===0&&(t==="READY"||t==="RESUMED")){
          if(t==="READY"){
            if(d.application?.id!==application||d.user?.id!==application){stop();return;}
            requireThat(/^wss:\/\/gateway(?:-[a-z0-9-]+)?\.discord\.gg\/?$/.test(d.resume_gateway_url));
            session=d.session_id;resumeUrl=d.resume_gateway_url.replace(/\/$/,"");
          }
          clearTimeout(deadline);ready=true;attempt=0;
        }else if(op===0&&t==="INTERACTION_CREATE"&&ready){
          void handle(d).catch(()=>{errors++;});
        }
      }catch{retry(true);}
    };
    current.onerror=()=>{if(current===socket)retry();};
    current.onclose=({code})=>{
      if(current!==socket)return;
      if([4004,4010,4011,4012,4013,4014].includes(code))stop();
      else retry([4007,4009].includes(code));
    };
  }
  connect();
  return {stop,status:()=>({ready,stopped:closed,commandErrors:errors})};
}
