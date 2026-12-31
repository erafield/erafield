import {CommunityIndicators,PublicationActions} from "./ErafieldCommunityAdministration.jsx";
import {PublishedCover} from './ErafieldPublishedCover.jsx';
import {useEffect,useRef,useState,useSyncExternalStore} from 'react';
import {getNativeWorkshopPresentation,getWorkshopAccountScope} from '../../runtime/erafieldNativeWorkshopPresentation.js';
import {readCreatorListings,matchCreatorListing} from '../../runtime/erafieldCreatorListingDetails.js';

const emptyPublications=Object.freeze({revision:0,pages:Object.freeze([]),error:null}),noPublications=()=>emptyPublications;
const idle=Object.freeze({phase:'not_checked',assurance:null}),closed=Object.freeze({busy:false,pending:null,notice:null}),noSubscribe=()=>()=>{},noAccount=()=>idle,noState=()=>closed;
const scopeKeys=new WeakMap();let scopeSequence=0;
function scopeKey(account,revision){if(!scopeKeys.has(account))scopeKeys.set(account,++scopeSequence);return scopeKeys.get(account)+"/"+(revision??0);}
// Change the view identity synchronously on session invalidation. Do not retain a private queue or draft for even one render.
const hasAccount=s=>s.phase==='verified'&&s.assurance?.emailVerified===true&&s.assurance?.profileComplete===true;
const labels={busy:'An operation is already in progress.',sign_in_required:'Sign in to continue.',account_incomplete:'Complete your verified account first.',mfa_required:'A verified multi-factor session is required.',session_invalid:'Account session expired.',session_changed:'Account or view changed. Reload the current state.',invalid_input:'Check the entered details.',unavailable:'This operation is unavailable.',outcome_unknown:'Outcome unconfirmed. Do not repeat this operation with a new request ID.',accepted:'Operation acknowledged.'};
const rejected={SELF_RATING_DENIED:'Creators cannot rate their own worlds.',SELF_REVIEW_DENIED:'Creators cannot review their own worlds.',SELF_REPORT_DENIED:'You cannot report your own review.',REVIEW_MODERATION_HOLD:'This review is held for moderation.',SCENARIO_VERSION_NOT_PUBLIC:'This exact world version is no longer available.',SCENARIO_NOT_PUBLIC:'This world is no longer public.',REVIEW_VERSION_UNAVAILABLE:'The reviewed version is unavailable.',REVIEW_NOT_PUBLIC:'This review is no longer public.',STALE_PUBLICATION_POINTER:'The publication changed. Reload the current version and visibility revision.',STALE_REVIEW_HEAD:'The review changed. Reload your current review.',IDEMPOTENCY_CONFLICT:'The request identity conflicts with an existing operation.',REVIEW_ALREADY_REPORTED:'This review has already been reported.',REVIEW_RATE_LIMIT:'Review rate limit reached.',REPORT_RATE_LIMIT:'Report rate limit reached.',STAFF_REQUIRED:'This account is not authorized for staff moderation.',STAFF_MFA_REQUIRED:'Staff moderation requires a verified multi-factor session.',STAFF_DISCORD_REQUIRED:'Current staff governance verification is required.',MODERATION_CONFLICT_OF_INTEREST:'This report is excluded by conflict-of-interest policy.',REPORT_NOT_FOUND:'The report is no longer available.',REPORT_ALREADY_DECIDED:'The report has already been decided.',STALE_MODERATION_TARGET:'The moderation target changed. Reload the queue.'};
const message=r=>r?.phase==='rejected'?rejected[r.code]??'The service refused this operation.':labels[r?.phase]??labels.unavailable;
const Btn=({children,...props})=><button type="button" className="ef-button" {...props}>{children}</button>;
const target=row=>({scenarioId:row.scenarioId,versionId:row.versionId});
const reqId=()=>globalThis.crypto.randomUUID();
const displayDate=v=>{const d=new Date(v);return Number.isFinite(d.getTime())?d.toLocaleString():'';};
function useAccess(controller){
 const api=getNativeWorkshopPresentation(controller);
 const account=useSyncExternalStore(controller?.subscribe??noSubscribe,controller?()=>getWorkshopAccountScope(controller):noAccount,controller?()=>getWorkshopAccountScope(controller):noAccount);
 const activity=useSyncExternalStore(api?.subscribe??noSubscribe,api?.getSnapshot??noState,api?.getSnapshot??noState);
 return {api,account,activity,verified:hasAccount(account),canWrite:hasAccount(account)&&!activity.busy&&!activity.pending};
}
export function hasNativeWorkshop(controller){return !!getNativeWorkshopPresentation(controller);}
export function canPresentStaff(controller){return getNativeWorkshopPresentation(controller)?.staffEnabled===true&&hasAccount(getWorkshopAccountScope(controller))&&getWorkshopAccountScope(controller).assurance.mfaSatisfied===true;}
function useView(controller,account){
 const ref=useRef({active:false,epoch:0}),[feedback,setFeedback]=useState('');
 useEffect(()=>{ref.current.active=true;ref.current.epoch++;setFeedback('');return()=>{ref.current.active=false;ref.current.epoch++;};},[controller,account]);
 const run=async(fn,apply=()=>{},acceptedMessage='Operation acknowledged.')=>{
  const mine=ref.current.epoch;const before=getWorkshopAccountScope(controller);let r;
  try{r=await fn();}catch{r={phase:'unavailable'};}
  if(ref.current.active&&ref.current.epoch===mine&&getWorkshopAccountScope(controller)===before){
   setFeedback(r.phase==='accepted'?acceptedMessage:message(r));if(r.phase==='accepted')apply(r.value);
  }
  return r;
 };
 return {run,feedback};
}
function Notice({feedback}){return feedback?<p role="status" className="ef-caption">{feedback}</p>:null;}
export function WorkshopUncertainty({controller}){
 const {api,activity}=useAccess(controller);if(!api||!activity.pending&&!activity.notice)return null;
 return <section className="ef-panel ef-community-section" aria-label="Workshop operation status">
  <h3 className="ef-section-title">Operation status</h3><p role="status">{activity.notice}</p>
  {activity.pending&&<><p className="ef-caption">{activity.pending.requestId?'Original request: '+activity.pending.requestId:'The previous operation is not confirmed.'}</p><div className="ef-community-actions">
   {activity.pending.canCheck&&<Btn disabled={activity.busy} onClick={()=>void api.recheck()}>Check current state</Btn>}
   {activity.pending.canReplay&&<Btn disabled={activity.busy} onClick={()=>void api.replay()}>Replay exact original request</Btn>}
  </div></>}
 </section>;
}
// Only admitted, read-only operations are selected. Never auto-reconcile a pending write.
export function nextWorkshopInitialRead({attempted,verified,busy,pending}){
 if(busy||pending)return null;
 if(!attempted.has('reviews'))return 'reviews';
 if(verified&&!attempted.has('state'))return 'state';
 if(verified&&!attempted.has('ownReview'))return 'ownReview';
 return null;
}
export function WorkshopVersionActivity(props){const {account,activity}=useAccess(props.controller);return <WorkshopVersionView key={scopeKey(account,activity.revision)+"/"+props.row.scenarioId+"/"+props.row.versionId} {...props}/>;}
function WorkshopVersionView({row,controller}){
 const {api,account,activity,verified,canWrite}=useAccess(controller);
 const {run,feedback}=useView(controller,account);
 const [social,setSocial]=useState(null),[reviews,setReviews]=useState(null),[own,setOwn]=useState(null),[ownLoaded,setOwnLoaded]=useState(false),[body,setBody]=useState(''),[report,setReport]=useState(null),[category,setCategory]=useState('content'),[explanation,setExplanation]=useState(''),[confirmWithdraw,setConfirmWithdraw]=useState(false);
 const identity=target(row),attempted=useRef(new Set());
 useEffect(()=>{attempted.current.clear();setSocial(null);setReviews(null);setOwn(null);setOwnLoaded(false);setBody('');setReport(null);setExplanation('');setConfirmWithdraw(false);},[controller,account,row.scenarioId,row.versionId]);
 const loadState=(initial=false)=>{attempted.current.add('state');return run(()=>api.action({operation:'state',...identity},initial),setSocial,initial?'':'Current activity loaded.');};
 const loadReviews=(afterId=null,initial=false)=>{attempted.current.add('reviews');return run(()=>api.reviews({...identity,afterId,limit:24},initial),v=>{setReviews(v);setReport(null);},initial?'':'Reviews loaded.');};
 const loadOwn=(initial=false)=>{attempted.current.add('ownReview');return run(()=>api.action({operation:'ownReview',scenarioId:row.scenarioId},initial),v=>{setOwn(v.review);setOwnLoaded(true);setBody(v.review?.body??'');setConfirmWithdraw(false);},initial?'':'Current review loaded.');};
 useEffect(()=>{
  if(!api||!nextWorkshopInitialRead({attempted:attempted.current,verified,...activity}))return;
  // Defer until the committed view is mounted; cleanup cancels a stale or StrictMode probe.
  const timer=setTimeout(()=>{
   if(getWorkshopAccountScope(controller)!==account)return;
   const next=nextWorkshopInitialRead({attempted:attempted.current,verified,...api.getSnapshot()});
   if(next==='reviews')void loadReviews(null,true);
   else if(next==='state')void loadState(true);
   else if(next==='ownReview')void loadOwn(true);
  },0);
  return()=>clearTimeout(timer);
 });
 if(!api)return null;
 const write=withdraw=>run(()=>api.action({operation:'writeReview',requestId:reqId(),...identity,expectedRevisionId:own?.revisionId??null,body:withdraw?null:body.trim()}),()=>{setOwn(null);setOwnLoaded(false);setBody('');setReviews(null);setConfirmWithdraw(false);},'Review revision acknowledged. Reload your review and the public listing.');
 return <section className="ef-written-reviews ef-atlas-version-activity" aria-label="Version-specific Workshop activity">
  <header className="ef-discovery-shelf-heading"><div><span className="ef-caption ef-discovery-kicker">Published version {row.ordinal}</span><h2 className="ef-heading">Community perspectives</h2></div></header>
  <div className="ef-panel ef-community-section">
   <h3 className="ef-section-title">Your Workshop activity</h3>
   {!verified?<p className="ef-caption">Sign in to rate, save or write a review. Public reviews do not require an account.</p>:<><Btn disabled={activity.busy} onClick={()=>void loadState()}>{social?"Refresh activity":"Check activity"}</Btn>{!social&&<p role="status" className="ef-caption">{activity.pending?"Resolve the unconfirmed operation before automatic activity checks.":activity.busy?"Checking activity…":"Rating and saved status are not loaded."}</p>}
   {social&&<><p className="ef-caption">{social.metrics.ratingCount} ratings · <span>Downloads</span> <strong>{social.metrics.verifiedDownloadAccounts.toLocaleString("en-US")}</strong> · {social.canRate?'Your rating: '+(social.ownRating??'not rated'):'Creators cannot rate their own world.'}</p>
   <div className="ef-social-stars" role="group" aria-label="Rate this exact version">{[1,2,3,4,5].map(n=><Btn key={n} aria-label={'Rate '+n+' stars'} aria-pressed={social.ownRating===n} disabled={!canWrite||!social.canRate||social.ownRating===n} onClick={()=>void run(()=>api.action({operation:'rate',...identity,stars:n}),setSocial)}>{social.ownRating!==null&&n<=social.ownRating?'★':'☆'}</Btn>)}</div>
   <Btn disabled={!canWrite} aria-pressed={social.bookmarked} onClick={()=>void run(()=>api.action({operation:'bookmark',...identity,enabled:!social.bookmarked}),setSocial)}>{social.bookmarked?'Remove bookmark':'Save world'}</Btn></>}</>}
  </div>
  {verified&&<section className="ef-panel ef-community-section" aria-label="Your written review">
   <h3 className="ef-section-title">Your review</h3><Btn disabled={activity.busy} onClick={()=>void loadOwn()}>{ownLoaded?"Refresh your review":"Check your review"}</Btn>{!ownLoaded&&<p className="ef-caption">{activity.busy?"Checking your review…":"Your review has not been loaded."}</p>}
   {ownLoaded&&<>{own?.moderationHeld?<p role="status">This review is held for moderation. Editing is unavailable.</p>:<form onSubmit={e=>{e.preventDefault();if(canWrite&&body.trim())void write(false);}}>
    {own?.reviewedVersionId&&own.reviewedVersionId!==row.versionId&&<p className="ef-caption">Your existing review refers to an earlier version. Submitting will create a new revision for version {row.ordinal}.</p>}
    <label>Review<textarea className="ef-community-input" value={body} maxLength={2000} onChange={e=>setBody(e.target.value)} disabled={!canWrite} rows={5}/></label>
    <p className="ef-caption">{body.length}/2000 characters</p><button className="ef-button" data-variant="primary" type="submit" disabled={!canWrite||!body.trim()}>Submit review revision</button>
   </form>}
   {own?.body!==null&&own?.revisionId&&!own.moderationHeld&&<div className="ef-social-actions">{confirmWithdraw?<><p>Withdraw your public review? Previous revisions remain in moderation history.</p><Btn disabled={!canWrite} onClick={()=>void write(true)}>Confirm withdrawal</Btn><Btn onClick={()=>setConfirmWithdraw(false)}>Keep review</Btn></>:<Btn disabled={!canWrite} onClick={()=>setConfirmWithdraw(true)}>Withdraw review</Btn>}</div>}</>}
  </section>}
  <section className="ef-community-section" aria-label="Public reviews"><h3 className="ef-section-title">Public reviews</h3><div className="ef-social-actions"><Btn disabled={activity.busy} onClick={()=>void loadReviews()}>{reviews?"Refresh reviews":"Check reviews"}</Btn>{reviews?.next&&<Btn disabled={activity.busy} onClick={()=>void loadReviews(reviews.next)}>Next page</Btn>}</div>
   {!reviews&&<p role="status" className="ef-caption">{activity.busy?"Loading reviews…":"Public reviews have not been loaded."}</p>}
   {reviews&&<div className="ef-written-review-list">{reviews.items.length===0?<p>No public reviews on this page.</p>:reviews.items.map(item=><article className="ef-panel ef-written-review-card" key={item.revisionId}>
    <h3 className="ef-section-title" data-no-translate>{item.authorUsername}</h3><CommunityIndicators row={item}/><p className="ef-caption">Reviewed version {item.reviewedVersionOrdinal} · {displayDate(item.createdAt)}</p><p className="ef-written-review-body" data-no-translate>{item.body}</p>
    {verified&&own?.revisionId!==item.revisionId&&<PublicationActions row={row} revisionId={item.revisionId} onRemoved={()=>void loadReviews()} legacy={report===item.revisionId?<form onSubmit={e=>{e.preventDefault();if(canWrite&&explanation.trim())void run(()=>api.action({operation:'reportReview',requestId:reqId(),...identity,revisionId:item.revisionId,category,explanation:explanation.trim()}),()=>{setReport(null);setExplanation('');},'Report acknowledged.');}}>
     <label>Reason<select className="ef-community-input" value={category} onChange={e=>setCategory(e.target.value)} disabled={!canWrite}>{['harassment','spam','content','other'].map(c=><option key={c} value={c}>{c}</option>)}</select></label>
     <label>Explanation<textarea className="ef-community-input" maxLength={1000} value={explanation} onChange={e=>setExplanation(e.target.value)} disabled={!canWrite}/></label>
     <button className="ef-button" type="submit" disabled={!canWrite||!explanation.trim()}>Submit report</button><Btn onClick={()=>{setReport(null);setExplanation('');}}>Cancel</Btn>
    </form>:<Btn disabled={!canWrite} onClick={()=>{setReport(item.revisionId);setExplanation('');setCategory('content');}}>Report review</Btn>}/>}
   </article>)}</div>}
   <p className="ef-caption">Historical reviews retain their reviewed version. Ratings and reviews are separate.</p>
  </section>
  <Notice feedback={feedback}/>
 </section>;
}
export function CreatorPublicationManager(props){const {api,account,activity}=useAccess(props.controller);const publications=useSyncExternalStore(api?.subscribePublications??noSubscribe,api?.getPublicationSnapshot??noPublications,api?.getPublicationSnapshot??noPublications);return <CreatorPublicationView key={scopeKey(account,activity.revision)+"/"+publications.revision} publications={publications} {...props}/>;}
function CreatorPublicationView({controller,publications,onCreate,onUpdate,onEdit,creatorLocked=false}){
 const {api,account,activity,verified,canWrite}=useAccess(controller),{run,feedback}=useView(controller,account);
 const [cursor,setCursor]=useState(null),[selected,setSelected]=useState(null),[versions,setVersions]=useState(null),[confirm,setConfirm]=useState(false);
 const page=publications.pages.find(x=>x.afterId===cursor)?.page??null;
 const failed=publications.error;
 const loading=verified&&!page&&!failed&&!activity.pending;
 const attempted=useRef(false),[details,setDetails]=useState([]);
 useEffect(()=>{setDetails([]);const anchor=onUpdate&&page?.items.find(x=>x.visibility==="published");if(!anchor)return;const abort=new AbortController();void readCreatorListings(anchor,{signal:abort.signal}).then(rows=>{if(!abort.signal.aborted&&getWorkshopAccountScope(controller)===account)setDetails(rows);}).catch(()=>{});return()=>abort.abort();},[page,account,controller,!!onUpdate]);
 useEffect(()=>{attempted.current=false;setCursor(null);setSelected(null);setVersions(null);setConfirm(false);},[controller,account]);
 const load=(afterId=null,initial=false)=>{attempted.current=true;return run(()=>api.readOwnPublications(afterId,!initial&&afterId===null),v=>{setCursor(afterId);setSelected(null);setVersions(null);setConfirm(false);},initial?'':'Publication history loaded.');};
 useEffect(()=>{
  // A refresh replaces the view when it invalidates the page cache. A failed
  // request must wait for a player retry, even in the replacement view.
  if(!api||!loading||activity.busy||attempted.current)return;
  const timer=setTimeout(()=>{
   const current=api.getSnapshot(),list=api.getPublicationSnapshot();
   if(getWorkshopAccountScope(controller)===account&&!current.busy&&!current.pending&&
      !attempted.current&&!list.error&&!list.pages.some(x=>x.afterId===null))void load(null,true);
  },0);
  return()=>clearTimeout(timer);
 });
 if(!api)return null;
 const history=(row,beforeOrdinal=null)=>run(()=>api.action({operation:'ownVersions',scenarioId:row.scenarioId,beforeOrdinal,limit:25}),v=>{setSelected(row);setVersions(v);setConfirm(false);},'Version history loaded.');
 return <section className={onCreate?"ef-workshop-publications ef-workshop-library-manager":"ef-panel ef-community-section ef-workshop-publications"} aria-label="Manage your Workshop publications">
  <header className="ef-creator-library-heading"><div><h3 className="ef-heading">Your worlds</h3>{onCreate&&<p className="ef-caption">Manage your published worlds and their versions.</p>}</div>{onCreate&&<Btn data-variant="primary" disabled={!verified||creatorLocked||!!activity.pending} onClick={onCreate}>+ Share a world</Btn>}</header>
  {!verified?<p>Sign in with a complete account to manage your publications.</p>:<>
   <div className="ef-community-actions">
    {loading?<p role="status" className="ef-caption">Loading your worlds...</p>:
     <Btn disabled={activity.busy} onClick={()=>void load()}>{page?"Refresh publications":failed?"Try again":"Check publications"}</Btn>}
    {page?.next&&<Btn disabled={activity.busy} onClick={()=>void load(page.next)}>Next page</Btn>}
   </div>
   {failed&&!page&&<p role="status" className="ef-workshop-feedback">
    {failed==="busy"?"Community is busy. Try again in a moment.":failed==="unavailable"?"Could not load your published worlds.":message({phase:failed})}
   </p>}
   {page&&(onCreate?<><div className="ef-workshop-card-grid">{page.items.filter(x=>x.visibility!=="withdrawn").map(row=>{
    const d=matchCreatorListing(details,row);
    return <article className="ef-workshop-project" key={row.scenarioId}><div className="ef-workshop-project-cover"><PublishedCover row={row} className="ef-discovery-cover" revision={publications.revision}><svg viewBox="0 0 240 110" aria-hidden="true"><g fill="none" stroke="currentColor" opacity=".23"><circle cx="120" cy="55" r="44"/><ellipse cx="120" cy="55" rx="22" ry="44"/><path d="M76 55h88M120 11v88M90 24l60 62M90 86l60-62"/></g></svg></PublishedCover><span className="ef-workshop-version-badge">v{row.ordinal}</span><span className="ef-workshop-visibility">{row.visibility==="published"?"Published":"Unlisted"}</span></div><div className="ef-workshop-project-copy"><h4 className="ef-heading" data-no-translate>{row.title}</h4><p className="ef-caption">{d?.updatedAt?"Updated "+displayDate(d.updatedAt):"Version "+row.ordinal}</p>{d?.description&&<p className="ef-workshop-card-excerpt" data-no-translate>{d.description}</p>}<div className="ef-workshop-card-actions">{row.visibility==="published"&&<Btn data-variant="primary" disabled={!canWrite||creatorLocked} onClick={()=>onUpdate(row)}>Update</Btn>}{row.visibility==="published"&&onEdit&&<Btn disabled={!canWrite||creatorLocked} onClick={()=>onEdit(row)}>Edit listing</Btn>}<Btn disabled={activity.busy} onClick={()=>void history(row)}>Version history</Btn></div></div></article>;
   })}</div>{!page.items.some(x=>x.visibility!=="withdrawn")&&<div className="ef-atlas-empty"><h4 className="ef-heading">Your next world awaits</h4><p>Share a world from your library or an exported file.</p></div>}
   {page.items.some(x=>x.visibility==="withdrawn")&&<details className="ef-workshop-removed"><summary>Removed worlds ({page.items.filter(x=>x.visibility==="withdrawn").length})</summary>{page.items.filter(x=>x.visibility==="withdrawn").map(row=><div key={row.scenarioId} className="ef-workshop-removed-row"><span data-no-translate>{row.title}</span><Btn disabled={activity.busy} onClick={()=>void history(row)}>Version history</Btn></div>)}</details>}</>:<div className="ef-discovery-gallery">{page.items.length===0?<p>You haven’t published any worlds yet.</p>:page.items.map(row=><article className="ef-panel ef-community-section" key={row.scenarioId}><h4 className="ef-section-title">{row.title}</h4><p>Version {row.ordinal} · {row.visibility}</p><p className="ef-caption">{row.distributable?'Players can download this world.':'Not available to download'}</p><Btn disabled={activity.busy} onClick={()=>void history(row)}>Version history</Btn></article>)}</div>)}
   {selected&&versions&&<section className="ef-workshop-version-panel" aria-label="Publication versions"><h4 className="ef-section-title">{selected.title}</h4><p className="ef-caption">{selected.visibility==="published"?"Published":selected.visibility==="withdrawn"?"Withdrawn":selected.visibility} · Current version {selected.ordinal}</p>
    {versions.items.map(v=><div className="ef-workshop-history-row" key={v.versionId}><strong>Version {v.ordinal}{v.current?" · Current":""}</strong><span data-no-translate>{v.title}</span><span className="ef-caption">{displayDate(v.publishedAt)}</span></div>)}
    {versions.next&&<Btn disabled={activity.busy} onClick={()=>void history(selected,versions.next)}>Older versions</Btn>}
    {selected.visibility!=='withdrawn'&&(confirm?<div className="ef-community-section"><p>Remove this world from the Workshop? This cannot be undone. Players who already downloaded it can keep playing.</p><Btn disabled={!canWrite} onClick={()=>void run(()=>api.action({operation:'withdraw',requestId:reqId(),...target(selected),visibilityRevision:selected.visibilityRevision}),()=>{setCursor(null);setSelected(null);setVersions(null);setConfirm(false);},'World removed from the Workshop.')}>Confirm withdrawal</Btn><Btn onClick={()=>setConfirm(false)}>Cancel</Btn></div>:<Btn disabled={!canWrite} onClick={()=>setConfirm(true)}>Withdraw publication</Btn>)}
   </section>}
  </>}
  {(!failed||page)&&<Notice feedback={feedback}/>}
 </section>;
}
export function StaffModerationPanel(props){const {account,activity}=useAccess(props.controller);return <StaffModerationView key={scopeKey(account,activity.revision)} {...props}/>;}
function StaffModerationView({controller}){
 const {api,account,activity,verified,canWrite}=useAccess(controller),{run,feedback}=useView(controller,account);
 const [kind,setKind]=useState('content'),[page,setPage]=useState(null),[selected,setSelected]=useState(null),[outcome,setOutcome]=useState('dismiss'),[reason,setReason]=useState('');
 useEffect(()=>{setPage(null);setSelected(null);setReason('');setOutcome('dismiss');},[controller,account,kind]);
 if(!api?.staffEnabled||!verified||account.assurance.mfaSatisfied!==true)return null;
 const load=(afterId=null)=>run(()=>api.staff({operation:'page',kind,afterId,limit:25}),v=>{setPage(v);setSelected(null);setReason('');},'Moderation queue loaded.');
 return <section className="ef-panel ef-community-section" aria-label="Staff moderation">
  <h2 className="ef-heading">Moderation queue</h2><p className="ef-caption">Decisions require current staff authorization and verified multi-factor assurance. The service excludes conflicts of interest.</p>
  <div className="ef-community-actions">{['content','review'].map(k=><Btn key={k} aria-pressed={kind===k} disabled={activity.busy} onClick={()=>setKind(k)}>{k==='content'?'Content reports':'Review reports'}</Btn>)}<Btn disabled={activity.busy} onClick={()=>void load()}>Load queue</Btn>{page?.nextId&&<Btn disabled={activity.busy} onClick={()=>void load(page.nextId)}>Next page</Btn>}</div>
  {page&&<div className="ef-written-review-list">{page.items.length===0?<p>No eligible reports on this page.</p>:page.items.map(item=><article className="ef-panel ef-written-review-card" key={item.reportId}><h3 className="ef-section-title">{item.category}</h3><p className="ef-caption">{displayDate(item.createdAt)}</p><p className="ef-written-review-body" data-no-translate>{item.explanation}</p>{kind==='review'&&<p className="ef-written-review-body" data-no-translate>{item.reviewBody}</p>}
   <p className="ef-caption">Target: {item.scenarioId??item.flagId}{item.versionId?' / '+item.versionId:''}{item.revisionId?' / '+item.revisionId:''}</p>
   {selected===item.reportId?<form onSubmit={e=>{e.preventDefault();if(canWrite&&reason.trim())void run(()=>api.staff({operation:'decide',kind,requestId:reqId(),reportId:item.reportId,outcome,reason:reason.trim()}),()=>{setPage(null);setSelected(null);setReason('');},'Decision acknowledged. Reload the queue.');}}>
    <label>Decision<select className="ef-community-input" value={outcome} onChange={e=>setOutcome(e.target.value)} disabled={!canWrite}><option value="dismiss">Dismiss report</option><option value={kind==='content'?'unlist':'hide'}>{kind==='content'?'Unlist content':'Hide review'}</option></select></label>
    <label>Required reason<textarea className="ef-community-input" value={reason} maxLength={1000} onChange={e=>setReason(e.target.value)} disabled={!canWrite}/></label><p className="ef-caption">The decision is recorded against this exact report. No ban, sanction, reinstatement or appeal override is granted here.</p>
    <button className="ef-button" type="submit" disabled={!canWrite||!reason.trim()}>Confirm decision</button><Btn onClick={()=>{setSelected(null);setReason('');}}>Cancel</Btn>
   </form>:<Btn disabled={!canWrite} onClick={()=>{setSelected(item.reportId);setOutcome('dismiss');setReason('');}}>Review decision</Btn>}
  </article>)}</div>}
  <Notice feedback={feedback}/>
 </section>;
}


export function SavedScenarioCollection({controller,onDiscover}){
 const {api,account,activity,verified}=useAccess(controller);
 if(!verified||api?.savedScenariosEnabled!==true)return <section className="ef-atlas-empty" aria-label="Saved worlds"><span className="ef-landing-kicker">Your collection</span><h2 className="ef-heading">Saved worlds</h2><p>{api?.savedScenariosEnabled!==true?'Saved world collections are not enabled in this build.':account.phase==='verified'?'Complete your verified account to access private collections.':account.phase==='signed_out'?'Sign in to access your private collection.':account.phase==='checking'||account.phase==='not_checked'?'Check account access before loading your collection.':'Account verification is unavailable. Your saved collection has not been loaded.'}</p><Btn onClick={onDiscover}>Explore Workshop</Btn></section>;
 return <SavedCollectionView key={scopeKey(account,activity.revision)} controller={controller} onDiscover={onDiscover}/>;
}
function SavedCollectionView({controller,onDiscover}){
 const {api,account,activity,canWrite}=useAccess(controller),{run,feedback}=useView(controller,account);
 const [page,setPage]=useState(null),[failed,setFailed]=useState(false),[confirm,setConfirm]=useState(null),attempted=useRef(false);
 const load=async(afterId=null)=>{
  attempted.current=true;setPage(null);setFailed(false);setConfirm(null);
  const result=await run(()=>api.action({operation:'savedScenarios',afterId,limit:25}),setPage,'');
  if(getWorkshopAccountScope(controller)===account&&result.phase!=='accepted')setFailed(true);
 };
 useEffect(()=>{
  if(!api||attempted.current||activity.busy||activity.pending)return;
  const timer=setTimeout(()=>{if(getWorkshopAccountScope(controller)===account&&!api.getSnapshot().busy&&!api.getSnapshot().pending&&!attempted.current)void load();},0);
  return()=>clearTimeout(timer);
 });
 const remove=async row=>{
  setConfirm(null);
  await run(()=>api.action({operation:'removeBookmark',scenarioId:row.scenarioId}),()=>{setPage(null);setFailed(false);attempted.current=false;},'World removed from your collection.');
 };
 return <section className="ef-atlas-workshop" aria-label="Saved worlds">
  <header className="ef-discovery-shelf-heading"><div><span className="ef-landing-kicker">Your collection</span><h2 className="ef-heading">Saved worlds</h2><p>Saved worlds follow the current distributable version.</p></div><Btn disabled={activity.busy||!!activity.pending?.canCheck} onClick={()=>void load()}>Refresh collection</Btn></header>
  {activity.pending&&<p role="status">{activity.pending.canCheck?"Check the unconfirmed operation before changing your collection.":"Refresh this account’s collection before changing it. The previous session’s operation remains unconfirmed."}</p>}
  {failed?<p role="alert">The collection could not be loaded. This is not an empty collection.</p>:!page?<p role="status">{activity.busy?'Loading saved worlds…':'Collection not loaded.'}</p>:page.items.length===0?<div className="ef-atlas-empty"><h3>No saved worlds on this page</h3><Btn onClick={onDiscover}>Explore Workshop</Btn></div>:<div className="ef-discovery-gallery">{page.items.map(row=><article className="ef-panel ef-community-section" key={row.scenarioId}><h3 className="ef-heading">{row.availability==='available'?row.title:'Unavailable world'}</h3>{row.availability==='available'?<p className="ef-caption">By <bdi data-no-translate>{row.creatorUsername}</bdi><CommunityIndicators row={row}/> · Version {row.ordinal}</p>:<p className="ef-caption">This saved world is no longer available.</p>}{confirm===row.scenarioId?<div className="ef-community-actions"><Btn disabled={!canWrite} onClick={()=>void remove(row)}>Confirm removal</Btn><Btn onClick={()=>setConfirm(null)}>Cancel</Btn></div>:<Btn disabled={!canWrite} onClick={()=>setConfirm(row.scenarioId)}>Remove from saved</Btn>}</article>)}</div>}
  {page?.next&&<Btn disabled={activity.busy||!!activity.pending} onClick={()=>void load(page.next)}>Next page</Btn>}<Notice feedback={feedback}/>
 </section>;
}
