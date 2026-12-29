// Private Linux host for one Discord worker. Authentication is independent of Discord.
import {readFile,lstat,realpath} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import pg from 'pg';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {exactCredentialAcl,credentialCustodyKind} from './productionCredentialCustody.mjs';
import {createDiscordBot,discover} from './discord-bot/index.mjs';
import {identity,rest} from './discord-bot/discord.mjs';

const check=v=>{if(!v)throw Error('DISCORD_HOST_INVALID');};
const safe=e=>/^DISCORD_[A-Z0-9_]{1,60}$/.test(e?.message)?e.message:'DISCORD_HOST_FAILURE';
const mode=process.argv[2],dry=mode==='check';
const config=Object.freeze({
 guildId:'1577866901466386482',trusteeRoleId:'1577869265711661242',
 moderatorRoleId:'1578845299080831157',qaTesterRoleId:'1578845605957214369',
 verifiedRoleId:'1587267169756913814',logChannelId:'1587267815336059061',reportsChannelId:'1587267785149649006'
});
const stateDir=await realpath('/var/lib/erafield-discord');
const abort=new AbortController();
for(const sig of ['SIGINT','SIGTERM'])process.once(sig,()=>abort.abort());
let bot,pool;
const creds=process.env.CREDENTIALS_DIRECTORY;
async function protectedEntry(file,stat,directory){
 const uid=process.getuid(),kind=credentialCustodyKind(stat,uid,directory);
 check(kind&&await realpath(file)===file);
 if(kind==='named-user-acl'){
  const {stdout,stderr}=await promisify(execFile)('/usr/bin/getfacl',['-c','-n','-p','-E','--',file],
   {encoding:'utf8',timeout:3000,maxBuffer:8192,env:{PATH:'/usr/bin:/bin',LC_ALL:'C'}});
  check(!stderr&&exactCredentialAcl(stdout,uid,directory));
 }
 return kind;
}
async function credential(name){
 const file=creds+'/'+name,stat=await lstat(file);
 check(stat.isFile()&&stat.nlink===1&&stat.size>0&&stat.size<512);
 check(await protectedEntry(creds,await lstat(creds),true)===await protectedEntry(file,stat,false));
 const value=(await readFile(file,'utf8')).trimEnd();
 check(value.length>=32&&value.length<=240&&/^[!-~]+$/.test(value));
 return value;
}
async function query(payload){
 const client=await pool.connect();let healthy=false;
 try{
  await client.query('BEGIN READ ONLY');
  await client.query("SET LOCAL search_path=pg_catalog,pg_temp");
  await client.query("SET LOCAL statement_timeout='5s'");
  const grant=await client.query("SELECT current_user='erafield_discord_login' AND session_user=current_user AND current_database()='postgres' AND NOT (r.rolsuper OR r.rolcreatedb OR r.rolcreaterole OR r.rolinherit OR r.rolreplication OR r.rolbypassrls) AND r.rolconnlimit=2 AND (SELECT count(*) FROM pg_auth_members WHERE member=r.oid)=1 AND pg_has_role(r.oid,'erafield_discord_reader','USAGE') AND NOT pg_has_role(r.oid,'erafield_discord_reader','SET') AND NOT has_schema_privilege(r.oid,'erafield_private','USAGE,CREATE') AND NOT has_schema_privilege(r.oid,'auth','USAGE,CREATE') AND NOT has_schema_privilege(r.oid,'erafield_discord_bridge','CREATE') AND has_function_privilege(r.oid,'erafield_discord_bridge.perform_action(jsonb)','EXECUTE') AS ok FROM pg_roles r WHERE rolname=current_user");
  check(grant.rows[0]?.ok);
  const {rows}=await client.query('SELECT erafield_discord_bridge.perform_action($1::jsonb) AS result',[JSON.stringify(payload)]);
  await client.query('COMMIT');healthy=true;
  return rows[0].result;
 }finally{client.release(!healthy);}
}
async function main(){
 check(process.platform==='linux'&&process.getuid()>0&&process.argv.length===3&&(dry||mode==='serve'));
 check(creds==='/run/credentials/erafield-discord'+(dry?'-check':'')+'.service');
 check(['/var/lib/erafield-discord','/var/lib/private/erafield-discord'].includes(stateDir));
 const state=await lstat(stateDir);
 check(state.isDirectory()&&state.uid===process.getuid()&&!(state.mode&0o077)&&await realpath(stateDir)===stateDir);
 const mounts=(await readFile('/proc/self/mountinfo','utf8')).split('\n').map(l=>l.split(' ')).filter(a=>a[4]===creds);
 check(mounts.length>0&&mounts.every(a=>['ro','noexec','nosuid','nodev'].every(p=>a[5].split(',').includes(p))));
 const token=await credential('bot-token'),password=await credential('db-discord');
 const ca=await readFile(new URL('../qa-fixtures/alpha-postgres-ca.pem',import.meta.url),'utf8');
 check(createHash('sha256').update(ca).digest('hex')==='700723581420dd1ac98fd7e9ac529f0ef210eadcaf87fc868a3ad7d114c2f3b7');
 const host='aws-1-eu-west-1.pooler.supabase.com';
 pool=new pg.Pool({host,port:5432,database:'postgres',user:'erafield_discord_login.dojiwnpjggufhpimpzmz',password,ssl:{ca,rejectUnauthorized:true,servername:host},max:1,connectionTimeoutMillis:10000,idleTimeoutMillis:15000,query_timeout:10000,application_name:'erafield_discord'});
 pool.on('error',()=>console.error('DISCORD_DB_DISCONNECTED'));
 check(await identity(rest({token}))==='1581976095941722296');
 if(dry){
  const meta=await discover({token,guildId:config.guildId});
  if(!meta.ready)throw Error(meta.issue||'DISCORD_NOT_READY');
  check(Object.keys(config).every(k=>meta.config[k]===config[k]));
  console.log('DISCORD_GUILD_AND_CHANNELS_VERIFIED');
 }
 bot=createDiscordBot({token,config,query,stateDir});
 if(dry){console.log('DRY_RUN',JSON.stringify(await bot.runOnce({dryRun:true})));return;}
 await bot.start();
 let ready=false,failures=0,last=0;
 while(!abort.signal.aborted){
  let status=bot.status();
  if(status.stopped)throw Error('DISCORD_GATEWAY_STOPPED');
  if(ready!==status.ready){ready=status.ready;console.log(ready?'GATEWAY_READY':'GATEWAY_RECONNECTING');}
  if(status.commandErrors>last){last=status.commandErrors;console.warn('DISCORD_COMMAND_ERRORS',last);}
  let wait=60000;
  try{
   const counts=await bot.runOnce();
   if(counts.added||counts.removed||counts.events||!lastSuccessful||failures||Date.now()-lastSuccessful>=900000){
    console.log('DISCORD_SYNC',JSON.stringify(counts));lastSuccessful=Date.now();
   }
   if(counts.more)wait=3000;
   failures=0;
  }catch(e){failures++;console.warn(safe(e));wait=Math.min(300000,5000*2**Math.min(failures,6));}
  const end=Date.now()+wait;
  while(Date.now()<end&&!abort.signal.aborted){
   const current=bot.status();
   if(current.stopped)throw Error('DISCORD_GATEWAY_STOPPED');
   if(ready!==current.ready){ready=current.ready;console.log(ready?'GATEWAY_READY':'GATEWAY_RECONNECTING');}
   await delay(1000);
  }
 }
}
let lastSuccessful=0;
try{await main();}
catch(e){console.error(safe(e));process.exitCode=1;}
finally{bot?.stop();await pool?.end();}
