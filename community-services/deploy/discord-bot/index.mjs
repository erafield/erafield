import {preflight,requireThat,rest,validateConfig} from "./discord.mjs";
import {registerCommands,gateway} from "./commands.mjs";
import {worker} from "./worker.mjs";
export {discover} from "./discord.mjs";

function safe(error){
  if(typeof error?.message==="string"&&/^DISCORD_[A-Z0-9_]{1,60}$/.test(error.message))return Error(error.message);
  return Error("DISCORD_WORKER_FAILED");
}
export function createDiscordBot(options){
  const {token,query,stateDir,WebSocketImpl}=options;
  const config=Object.freeze({...options.config});
  validateConfig(config);
  const api=rest(options);
  const run=worker({api,config,query,stateDir});
  let connection=null,starting=false,epoch=0;
  const status=()=>connection?.status()??{ready:false,stopped:!starting,commandErrors:0};
  return Object.freeze({
    async runOnce(input={}){
      try{return await run(input);}catch(e){throw safe(e);}
    },
    async start(){
      requireThat(!starting&&!connection,"DISCORD_ALREADY_STARTED");
      starting=true;
      const mine=++epoch;
      try{
        const g=await preflight(api,config);
        if(mine!==epoch)return;
        const info=await api("/gateway/bot");
        requireThat(typeof info?.url==="string"&&/^wss:\/\/gateway\.discord\.gg\/?$/.test(info.url)&&
          Number.isSafeInteger(info.session_start_limit?.remaining)&&info.session_start_limit.remaining>0,
          "DISCORD_GATEWAY_UNAVAILABLE");
        if(mine!==epoch)return;
        const handle=await registerCommands({api,query,run},g.botId);
        if(mine===epoch)connection=gateway({token,WebSocketImpl,info},g.botId,handle);
      }catch(e){throw safe(e);}finally{starting=false;}
    },
    stop(){epoch++;connection?.stop();connection=null;},
    status
  });
}
