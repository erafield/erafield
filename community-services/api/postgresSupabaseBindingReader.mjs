// Trusted server-only lookup. Use a separate bounded pool with ONLY the
// session bridge execution capability, never the write pool or admin role.
const uuid=v=>typeof v==='string'&&v.length===36&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v)&&v!=='00000000-0000-0000-0000-000000000000';
const issuer='https://dojiwnpjggufhpimpzmz.supabase.co/auth/v1';
const keys=['issuer','subject','sessionId','accountId','governanceRevision','sessionCurrent','emailVerified','profileComplete','mfaCurrent'];
export function createPostgresSupabaseBindingReader(db){
 if(typeof db?.query!=='function')throw Error('INVALID_BINDING_READER');
 return async function readCurrentBinding(key){
  if(!key||key.issuer!==issuer||!uuid(key.subject)||!uuid(key.sessionId))return null;
  const result=await db.query('SELECT * FROM erafield_session_bridge.read_current_binding($1::text,$2::uuid,$3::uuid)',[key.issuer,key.subject,key.sessionId]);
  if(!Array.isArray(result?.rows)||result.rows.length>1)throw Error('INVALID_BINDING_RESULT');
  if(!result.rows.length)return null;
  const row=result.rows[0];
  if(!row||Object.keys(row).length!==keys.length||!keys.every(k=>Object.hasOwn(row,k))||row.issuer!==key.issuer||row.subject!==key.subject||row.sessionId!==key.sessionId)throw Error('INVALID_BINDING_RESULT');
  return Object.freeze(Object.fromEntries(keys.map(k=>[k,row[k]])));
 };
}
