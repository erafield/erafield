// Trusted server-side adapter for a node-postgres-compatible Pool.
// No credentials, pool creation, network configuration or public SQL surface.
// Each callback owns one checkout; uncertain commits are never retried.
export function createPostgresPoolAdapter(pool,mode='default'){
 // Only fixed statements go over the simple-query protocol. Bind the
 // role guard and the actual operation separately, on this same checkout.
 if(!['default','reader','bridge','dependency'].includes(mode))throw Error('INVALID_TRANSACTION_MODE');
 const begin=mode==='dependency'?'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY':
  'BEGIN ISOLATION LEVEL READ COMMITTED'+(mode==='reader'?' READ ONLY':'');
 const setup=begin+"; SET LOCAL statement_timeout = '15s'; SET LOCAL lock_timeout = '5s'; SET LOCAL idle_in_transaction_session_timeout = '20s'"+
  (mode==='default'?'':'; SET LOCAL search_path = pg_catalog, pg_temp');
 if(!pool||typeof pool.connect!=='function')throw Error('INVALID_POSTGRES_POOL');
 async function transaction(run){
  if(typeof run!=='function')throw Error('INVALID_TRANSACTION_CALLBACK');
  const client=await pool.connect();
  let began=false, committing=false, destroy=false, active=false, failure=null, pending=null;
  try{
   // A partial setup failure discards the connection before any callback.
   await client.query(setup);
   began=true;
   active=true;
   const tx=Object.freeze({
    query(sql,args=[]){
     const operation=(async()=>{
     if(!active)throw Error('TRANSACTION_CLOSED');
     if(failure)throw failure;
     if(pending){failure=Error('CONCURRENT_TRANSACTION_QUERY');throw failure;}
     if(typeof sql!=='string'||!sql.trim()||!Array.isArray(args)){failure=Error('INVALID_TRUSTED_QUERY');throw failure;}
     const task=Promise.resolve().then(()=>client.query(sql,args));
     pending=task;
     try{
      const result=await task;
      if(!result||!Array.isArray(result.rows)){failure=Error('INVALID_QUERY_RESULT');throw failure;}
      return result;
     }catch(e){failure??=e;throw e;}
     finally{pending=null;}
     })();
     // A caller may abandon an in-flight query; retain the transaction failure
     // and drain it without an unhandled rejection. Awaiters still see the error.
     operation.catch(()=>{});
     return operation;
    }
   });
   const value=await run(tx);
   active=false;
   if(pending){failure??=Error('UNAWAITED_TRANSACTION_QUERY');await pending.catch(()=>{});}
   if(failure)throw failure;
   committing=true;
   const result=await client.query('COMMIT');
   if(result?.command!=='COMMIT')throw Error('TRANSACTION_NOT_COMMITTED');
   began=false;
   return value;
  }catch(e){
   active=false;
   if(pending)await pending.catch(()=>{});
   if(!began||committing)destroy=true;
   if(began){try{await client.query('ROLLBACK');}catch{destroy=true;}}
   throw e;
  }finally{active=false;client.release(destroy);}
 }
 return Object.freeze({transaction,query:(sql,args=[])=>transaction(tx=>tx.query(sql,args))});
}
