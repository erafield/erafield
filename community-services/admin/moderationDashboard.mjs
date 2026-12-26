// Presentation only. All displayed counts and states come from the disposable
// inspector DB. No mutation, authentication, provider action or client script.
const esc=v=>String(v??'—').replace(/[&<>"']/g,x=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[x]));
const labels={open:'Needs review',unlist:'Unlisted',dismiss:'Dismissed',reinstated:'Reinstated','awaiting review':'Awaiting review',recommend_reinstatement:'Reinstatement recommended',uphold:'Upheld',reverse:'Reversed',superseded:'Superseded',pending:'Queued locally',leased:'Leased',delivered:'Delivered',uncertain:'Uncertain',dead_letter:'Dead letter',restrict_publishing:'Publishing restriction',ban:'Account ban',rights:'Rights / licensing',metadata:'Metadata',content:'Content',other:'Other',scenario:'Scenario',flag:'Flag',account:'Account',administrator:'Administrator',moderator:'Moderator',player:'Player',none:'No managed role'};
const label=v=>labels[v]??String(v??'—').replaceAll('_',' ').replaceAll('-',' ');
const tone=v=>['open','awaiting review','uncertain','recommend_reinstatement'].includes(v)?'attention':['unlist','dead_letter','ban'].includes(v)?'danger':['reinstated','reverse','dismiss','delivered'].includes(v)?'positive':'neutral';
const status=v=>'<span class="mod-state '+tone(v)+'"><i aria-hidden="true"></i>'+esc(label(v))+'</span>';
const date=v=>v==null?'—':new Intl.DateTimeFormat('en-GB',{day:'2-digit',month:'short',hour:'2-digit',minute:'2-digit',timeZone:'UTC',hourCycle:'h23'}).format(new Date(v))+' UTC';
const metric=(name,n,detail,cls='')=>'<article class="mod-metric '+cls+'"><span>'+esc(name)+'</span><strong>'+esc(n)+'</strong><small>'+esc(detail)+'</small></article>';
const identity=(kind,title,sub='')=>'<div class="mod-identity"><span class="mod-kind '+esc(kind)+'" aria-hidden="true">'+({flag:'F',scenario:'S',account:'A'}[kind]??'·')+'</span><div><strong>'+esc(title)+'</strong><small>'+esc(sub)+'</small></div></div>';
const idDetails=(id,title='Record ID')=>'<details class="mod-id"><summary>'+esc(title)+'</summary><code>'+esc(id)+'</code></details>';
const section=(title,desc,content,cls='')=>'<section class="mod-panel '+cls+'"><div class="mod-panel-heading"><h2>'+esc(title)+'</h2><p>'+esc(desc)+'</p></div>'+content+'</section>';
const table=(heads,rows)=>rows.length?'<div class="mod-table-wrap"><table class="mod-table"><thead><tr>'+heads.map(h=>'<th scope="col">'+esc(h)+'</th>').join('')+'</tr></thead><tbody>'+rows.map(r=>'<tr>'+r.map(c=>'<td>'+c+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>':'<p class="mod-empty">No records in this fixture.</p>';
export async function renderModerationDashboard(query,migrations){
 const reports=await query(`SELECT r.report_id, CASE WHEN r.flag_id IS NOT NULL THEN 'flag' ELSE 'scenario' END AS kind,
 coalesce(f.title,v.title) AS title,r.category,coalesce(d.outcome,'open') AS status,r.created_at,
 coalesce(owner_f.username,owner_s.username) AS creator,v.ordinal
 FROM erafield_private.content_reports r LEFT JOIN erafield_private.content_decisions d USING(report_id)
 LEFT JOIN erafield_private.community_flags f ON f.flag_id=r.flag_id
 LEFT JOIN erafield_private.accounts owner_f ON owner_f.account_id=f.owner_id
 LEFT JOIN erafield_private.scenario_versions v ON v.version_id=r.version_id
 LEFT JOIN erafield_private.scenarios s ON s.scenario_id=r.scenario_id
 LEFT JOIN erafield_private.accounts owner_s ON owner_s.account_id=s.owner_id
 ORDER BY (d.decision_id IS NULL) DESC,r.created_at DESC,r.report_id`);
 const appeals=await query(`SELECT a.appeal_id,CASE WHEN cr.flag_id IS NOT NULL THEN 'flag' ELSE 'scenario' END AS kind,
 coalesce(f.title,v.title) AS title,CASE WHEN x.event_id IS NOT NULL THEN 'reinstated' ELSE coalesce(r.outcome,'awaiting review') END AS status,a.created_at
 FROM erafield_private.content_appeals a JOIN erafield_private.content_decisions d USING(decision_id)
 JOIN erafield_private.content_reports cr USING(report_id)
 LEFT JOIN erafield_private.community_flags f ON f.flag_id=cr.flag_id
 LEFT JOIN erafield_private.scenario_versions v ON v.version_id=cr.version_id
 LEFT JOIN erafield_private.content_appeal_reviews r USING(appeal_id)
 LEFT JOIN erafield_private.content_reinstatements x USING(appeal_id)
 ORDER BY a.created_at DESC,a.appeal_id`);
 const sanctions=await query(`SELECT a.appeal_id,ac.username AS appellant,e.action,a.sanction_revision,
 CASE WHEN r.event_id IS NOT NULL THEN r.outcome WHEN erafield_private.sanction_matches_current(a.appellant_id,e.event_id) AND a.sanction_revision=ac.governance_revision THEN 'awaiting review' ELSE 'superseded' END AS status,a.created_at
 FROM erafield_private.account_sanction_appeals a JOIN erafield_private.accounts ac ON ac.account_id=a.appellant_id
 JOIN erafield_private.account_governance_events e ON e.event_id=a.sanction_event_id
 LEFT JOIN erafield_private.account_sanction_reviews r USING(appeal_id) ORDER BY a.created_at DESC,a.appeal_id`);
 const [gate]=await query("SELECT g.enabled,CASE WHEN g.paused_until='-infinity' THEN 'none' ELSE g.paused_until::text END AS paused_until,(SELECT count(*) FROM erafield_private.community_dispatch_holds) AS historical_holds FROM erafield_private.community_dispatch_gate g");
 const queue=await query(`SELECT p.event_id,p.event_kind,p.target_kind,p.action,p.channel_key,j.state,j.attempts,j.available_at,p.recorded_at,(h.event_id IS NOT NULL) AS historical_hold,
 coalesce(f.title,v.title,a.username) AS target
 FROM erafield_private.community_audit_projection p JOIN erafield_private.moderation_delivery_jobs j USING(event_id)
 LEFT JOIN erafield_private.community_dispatch_holds h USING(event_id)
 LEFT JOIN erafield_private.community_flags f ON p.target_kind='flag' AND f.flag_id=p.target_id
 LEFT JOIN erafield_private.scenario_versions v ON p.target_kind='scenario' AND v.version_id=p.version_id
 LEFT JOIN erafield_private.accounts a ON p.target_kind='account' AND a.account_id=p.target_id
 ORDER BY p.recorded_at DESC,p.event_id`);
 const staff=await query("SELECT a.username,a.role,erafield_private.staff_discord_current(a.account_id) AS membership_current,d.desired_role FROM erafield_private.discord_staff_desired_roles d JOIN erafield_private.accounts a USING(account_id) ORDER BY a.username");
 const open=reports.filter(r=>r.status==='open').length;
 const awaiting=[...appeals,...sanctions].filter(r=>r.status==='awaiting review').length;
 const queued=queue.filter(r=>r.state==='pending').length;
 const delivered=queue.filter(r=>r.state==='delivered').length;
 const reviewed=reports.length-open;
 const staffCount=staff.filter(r=>['moderator','administrator'].includes(r.role)).length;
 const reportRows=reports.map(r=>[identity(r.kind,r.title,[label(r.kind),r.ordinal!=null?'v'+r.ordinal:null,r.creator].filter(Boolean).join(' · '))+idDetails(r.report_id),esc(label(r.category)),status(r.status),esc(date(r.created_at))]);
 const appealRows=[...appeals.map(r=>[identity(r.kind,r.title,'Content appeal')+idDetails(r.appeal_id),status(r.status),esc(date(r.created_at))]),...sanctions.map(r=>[identity('account',r.appellant,label(r.action)+' · revision '+r.sanction_revision)+idDetails(r.appeal_id),status(r.status),esc(date(r.created_at))])];
 const channels=[...new Set(queue.map(r=>r.channel_key))].sort();
 const channelList=channels.map(c=>{const rows=queue.filter(r=>r.channel_key===c);return '<div class="mod-channel"><div><strong># '+esc(c)+'</strong><small>'+esc(rows.filter(r=>r.state==='pending').length)+' queued · '+esc(rows.filter(r=>r.state==='delivered').length)+' delivered</small></div><b>'+rows.length+'</b></div>';}).join('');
 return '<div class="moderation-dashboard"><div class="mod-intro"><div><span class="mod-kicker">COMMUNITY OPERATIONS / E001</span><h2>Trust, safety &amp; governance</h2><p>A unified view of content reports, appeals, staff governance and audit delivery.</p></div><div class="mod-env"><strong>Development preview</strong><small>'+esc(migrations.length)+' applied migrations · Synthetic records<br>Read-only · No live provider connection</small></div></div>'
 +'<div class="mod-metrics">'+metric('Open reports',open,reviewed+' decided · '+reports.length+' total','priority')+metric('Pending appeals',awaiting,appeals.length+' content · '+sanctions.length+' account','priority')+metric('Staff accounts',staffCount,staff.length+' linked fixture accounts')+metric('Audit intents',queue.length,queued+' queued · '+delivered+' delivered')+'</div>'
 +'<div class="mod-workspace"><div class="mod-main">'+section('Report queue','Content reports by exact scenario version or flag.',table(['Reported content','Category','Decision','Submitted'],reportRows))
 +section('Appeals & sanctions','Independent review and exact-content or account-sanction recovery.',table(['Case','Outcome','Submitted'],appealRows))+'</div>'
 +'<div class="mod-side">'+section('Discord delivery','Redacted audit messages. External sending is not connected.','<div class="mod-gate"><span class="mod-gate-dot"></span><div><strong>Dispatch '+(gate.enabled?'enabled':'disabled')+'</strong><small>Gate: '+esc(gate.enabled?'Enabled':'Disabled')+' · '+esc(gate.historical_holds)+' historical holds<br>Cooldown: '+esc(gate.paused_until)+'</small></div></div>'+channelList+'<p class="mod-note">Local delivery intents only. No actual Discord messages.</p>')+
 section('Staff governance','erafield is authoritative for staff roles.',table(['Account','Desired role'],staff.map(r=>[identity('account',r.username,(r.membership_current?'Membership current':'Membership not current')+' · '+label(r.role)),esc(label(r.desired_role))])))+'</div></div>'
 +section('Audit activity','Every row is a locally recorded audit intent. Expand a record to inspect its full identifier.',table(['Event / target','Route','Delivery','Attempts','Recorded'],queue.map(r=>[identity(r.target_kind,r.target??label(r.target_kind),label(r.event_kind)+' / '+label(r.action))+idDetails(r.event_id,'Event ID'),'<span class="mod-route"># '+esc(r.channel_key)+'</span>',status(r.state)+(r.historical_hold?'<small class="mod-hold">Historical hold</small>':''),esc(r.attempts),esc(date(r.recorded_at))])))
 +'<details class="mod-architecture"><summary>Architecture &amp; acceptance boundaries</summary><p>Native permission-gated moderation is planned. erafield is authoritative for staff roles; staff require linked Discord membership and MFA. SQL candidate workflows include reports, decisions, independent appeals, exact-content reinstatement, account sanctions, staff lifecycle and transactional audit intents. Actual provider authentication, Discord dispatch and role execution, media revalidation, durable storage and native integration remain outstanding.</p></details></div>';
}
