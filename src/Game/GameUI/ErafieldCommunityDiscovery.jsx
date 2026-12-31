import {spotlight} from "../../runtime/erafieldFeatured.js";
import "./erafieldFeatured.css";
import {CommunityIndicators,PublicationActions,ScenarioCuration} from "./ErafieldCommunityAdministration.jsx";
import {useEffect,useRef,useState} from "react";
import {PublishedCover} from "./ErafieldPublishedCover.jsx";
import ErafieldWorkshopReviews from "./ErafieldWorkshopReviews.jsx";
import {WorkshopVersionActivity} from "./ErafieldWorkshopLifecycle.jsx";
import {WorkshopArchiveDownload,WorkshopFileFacts,hasNativeLibraryContent} from "./ErafieldConnectedContent.jsx";
import { shouldLoadCommunitySocial } from "../../runtime/erafieldCommunityRead.js";
import {formatGameDateReadable} from "../../runtime/gameDates.js";
import {communityLibraryStatus,communityMessage,formatCommunityBytes} from "../../runtime/erafieldCommunityWorkbench.js";

const sorts=[["new","Recently published"],["updated","Recently updated"],["top_rated","Highest rated"],["trending","Trending"],["most_downloaded","Most downloaded"]];
const categories=[["","All categories"],["historical","Historical"],["alternate-history","Alternate history"],["fictional","Fictional"],["modern-day","Modern day"]];
const categoryName=x=>categories.find(([key])=>key===x)?.[1]??x;
const visibleTag=t=>!["verified","featured"].includes(t);
const key=x=>x.scenarioId+"/"+x.versionId;

function Cover({row}){
 const cover=row.presentation?.cover;
 if(cover)return <div className="ef-discovery-cover" data-artwork="true"><img src={"data:image/png;base64,"+cover.base64} alt={"Cover for "+row.title} width={cover.width} height={cover.height}/></div>;
 // Neutral local fallback: display only the actual scenario date, when known.
 return <PublishedCover row={row} className="ef-discovery-cover">
  <svg aria-hidden="true" viewBox="0 0 320 140" preserveAspectRatio="xMidYMid slice">
   <g fill="none" stroke="currentColor" opacity=".22" strokeWidth="1">
    <circle cx="160" cy="70" r="52"/><circle cx="160" cy="70" r="39"/>
    <ellipse cx="160" cy="70" rx="22" ry="52"/><path d="M108 70H212M160 18V122M122 34L198 106M122 106L198 34M114 49H206M114 91H206"/>
   </g>
  </svg>
  <span>{row.presentation?.startDate?formatGameDateReadable(row.presentation.startDate,"YYYY"):row.categories.map(categoryName).join(" / ")||"World"}</span>
 </PublishedCover>;
}
function Rating({row}){
 return <span className="ef-discovery-rating">{row.ratingCount>0&&row.averageRating!==null?<><span aria-hidden="true">★ </span>{row.averageRating.toFixed(1)} <span className="ef-caption">({row.ratingCount.toLocaleString("en-US")} {row.ratingCount===1?"rating":"ratings"})</span></>:"Not yet rated"}</span>;
}
function Meta({row}){
 return <div className="ef-discovery-meta"><span>by <bdi data-no-translate>{row.creatorUsername}</bdi><CommunityIndicators row={row}/></span><Rating row={row}/></div>;
}
const libraryCopy={linked:"In your library","different-version":"Another version in your library","not-linked":"Not in your library"};
function LibraryStatus({state,row}){
 const value=communityLibraryStatus(state,row);
 return value&&value!=="not-linked"?<p className="ef-caption ef-discovery-library-status">{libraryCopy[value]}</p>:null;
}
function ScenarioLabels({row,featured=row.isFeatured??Number.isInteger(row.featuredSlot)}){
 if(!featured&&!row.isVerified)return null;
 return <span className="ef-scenario-labels">
  {featured&&<span className="ef-curated-tag"><span aria-hidden="true">★</span> Featured</span>}
  {row.isVerified&&<span className="ef-verified-tag" title="This version was reviewed by erafield staff">
   <svg viewBox="0 0 16 16" aria-hidden="true" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.6">
    <path d="M8 1 14 3.5V8Q13.7 12.6 8 15 2.3 12.6 2 8V3.5Z"/><path d="m5 7.6 2.1 2.1 4-4.1"/>
   </svg> Verified</span>}
 </span>;
}
function FeaturedWorlds({items,select,state}){
 const worlds=spotlight(items);
 return <section className="ef-showcase" aria-label="Featured scenarios">
  <header><div><span className="ef-caption ef-discovery-kicker">Featured scenarios</span>
   <h2 className="ef-heading">Explore a different history</h2></div>
   <span className="ef-caption">Curated by the erafield team</span></header>
  <div className="ef-showcase-grid" data-count={worlds.length}>
   {worlds.map((row,i)=>{
    const date=row.presentation?.startDate;
    const description=row.description||row.presentation?.description;
    return <article key={key(row)} className={["ef-panel","ef-pick",i===0&&"ef-lead-pick"].filter(Boolean).join(" ")}>
     <div className="ef-pick-art"><Cover row={row}/></div>
     <div className="ef-pick-copy">
      <div className="ef-pick-top"><ScenarioLabels row={row} featured/><span className="ef-caption">{date?formatGameDateReadable(date):"Version "+row.ordinal}</span></div>
      <h3 className="ef-heading" dir="auto" data-no-translate="">{row.title}</h3>
      <div className="ef-pick-byline"><bdi data-no-translate="">{row.creatorUsername}</bdi>
       <CommunityIndicators row={row}/>
       {row.verifiedDownloadAccounts!=null&&<span><span aria-hidden="true">↓ </span>{row.verifiedDownloadAccounts.toLocaleString("en-US")} {row.verifiedDownloadAccounts===1?"download":"downloads"}</span>}
       <LibraryStatus row={row} state={state}/></div>
      {i===0&&description&&<p data-no-translate="" dir="auto">{description}</p>}
      {i===0&&<span className="ef-button ef-pick-cta" aria-hidden="true">View scenario <span>→</span></span>}
      <button type="button" className="ef-pick-open" aria-label={"View scenario "+row.title} onClick={()=>select(row)}/>
     </div>
    </article>;
   })}
  </div>
 </section>;
}
function Card({row,onSelect,state,shellHosted=false,editorial=false}){
 return <article className="ef-panel ef-discovery-card">
  <button type="button" className="ef-discovery-cover-button" aria-label={"View "+row.title} onClick={()=>onSelect(row)}><Cover row={row}/></button>
  <div className="ef-discovery-card-copy"><ScenarioLabels row={row}/>{editorial&&<span className="ef-caption ef-discovery-kicker">{row.categories.map(categoryName).join(" / ")||"World"}</span>}
   <h3 className="ef-heading">{shellHosted?<button type="button" className="ef-discovery-title" onClick={()=>onSelect(row)}>{row.title}</button>:row.title}</h3>
   <Meta row={row}/><WorkshopFileFacts row={row}/><LibraryStatus state={state} row={row}/>{row.presentation?.startDate&&<p className="ef-caption ef-discovery-date">{formatGameDateReadable(row.presentation.startDate)}</p>}
   {(!shellHosted||editorial)&&<button className="ef-button ef-discovery-card-action" type="button" onClick={()=>onSelect(row)}>View world <span aria-hidden="true">→</span></button>}
  </div>
 </article>;
}
function ScenarioSocial({row,state,controller,shellHosted=false}){
 const s=!state.privateBlocked&&state.social&&key(state.social)===key(row)?state.social:null;
 const disabled=!!state.busy||!!state.intent;
 const [chosen,setChosen]=useState(null);
 const stars=chosen??s?.ownRating??null;
 const attempted=useRef(false);
 useEffect(()=>{
  if(!shellHosted||!shouldLoadCommunitySocial(controller.getSnapshot(),row,attempted.current))return;
  attempted.current=true;
  void controller.loadSocial(row.scenarioId,row.versionId);
 },[shellHosted,controller,row,state]);
 if(shellHosted)return <section className="ef-social-section" aria-label="Rate this world">
  <h3 className="ef-section-title">Rate this world</h3>
  <div className="ef-social-stars" role="group" aria-label="Choose your rating">{[1,2,3,4,5].map(n=><button type="button" className="ef-button" key={n} aria-label={"Rate "+n+" star"+(n===1?"":"s")} aria-pressed={s?.ownRating===n} data-filled={s?.ownRating!=null&&n<=s.ownRating?"true":"false"} disabled={disabled||!s?.canRate} onClick={()=>{if(n!==s.ownRating)void controller.rateScenario(row.scenarioId,row.versionId,n);}}><span aria-hidden="true">{s?.ownRating!=null&&n<=s.ownRating?"\u2605":"\u2606"}</span></button>)}</div>
  {s?<><p className="ef-caption" role="status">{!s.canRate?"Creators cannot rate their own worlds.":s.ownRating===null?"Select a star to leave a rating.":"Your rating: "+s.ownRating+" / 5"}</p><button className="ef-button" type="button" aria-pressed={s.bookmarked} disabled={disabled} onClick={()=>void controller.bookmarkScenario(row.scenarioId,row.versionId,!s.bookmarked)}>{s.bookmarked?"Remove bookmark":"Save world"}</button></>:<>
   <p role="status" className="ef-caption">{state.privateBlocked?"Account access is required to rate or save worlds.":state.socialError?communityMessage(state.socialError):"Checking your rating and saved status..."}</p>
   {(state.socialError||state.privateBlocked)&&<button type="button" className="ef-button" disabled={disabled} onClick={()=>void controller.loadSocial(row.scenarioId,row.versionId)}>{state.privateBlocked?"Check account access":"Retry activity"}</button>}
  </>}
 </section>;
 return <section className="ef-social-section" aria-label="Your Workshop activity">
  <h3 className="ef-section-title">{shellHosted?"Rate this world":"Your Workshop activity"}</h3>
  {!s?<><p className="ef-caption">{shellHosted?(state.privateBlocked?"Account access is required to rate or save worlds.":state.socialError?"Your rating could not be loaded.":"Checking your rating and saved status…"):"Load your rating and saved status."}</p><button className="ef-button" type="button" disabled={disabled} onClick={()=>{setChosen(null);void controller.loadSocial(row.scenarioId,row.versionId);}}>{shellHosted?(state.privateBlocked?"Check account access":"Retry activity"):"Load your activity"}</button></>:<>
   <div className="ef-social-actions"><button className="ef-button" type="button" aria-pressed={s.bookmarked} disabled={disabled} onClick={()=>void controller.bookmarkScenario(row.scenarioId,row.versionId,!s.bookmarked)}>{s.bookmarked?"Remove bookmark":"Save to bookmarks"}</button><button className="ef-button" type="button" disabled={disabled} onClick={()=>{setChosen(null);void controller.loadSocial(row.scenarioId,row.versionId);}}>Refresh</button></div>
   {s.bookmarked&&<p className="ef-caption">Saved to your collection.</p>}
   {s.canRate?<><p className="ef-caption">{s.ownRating===null?"You haven't rated this world.":"Your rating: "+s.ownRating+" / 5"}</p><div className="ef-social-stars" role="group" aria-label="Choose your rating">{[1,2,3,4,5].map(n=><button type="button" className="ef-button" key={n} aria-label={"Rate "+n+" star"+(n===1?"":"s")} aria-pressed={stars===n} data-filled={stars!==null&&n<=stars?"true":"false"} disabled={disabled} onClick={()=>shellHosted?void controller.rateScenario(row.scenarioId,row.versionId,n):setChosen(n)}><span aria-hidden="true">{stars!==null&&n<=stars?"★":"☆"}</span></button>)}</div>{!shellHosted&&<button className="ef-button" type="button" data-variant="primary" disabled={disabled||chosen===null||chosen===s.ownRating} onClick={()=>{const n=chosen;setChosen(null);void controller.rateScenario(row.scenarioId,row.versionId,n);}}>Submit rating</button>}{!shellHosted&&<p className="ef-caption">One rating per world, carried across published versions.</p>}</>:<p className="ef-caption">Creators cannot rate their own worlds.</p>}
  </>}
  {state.busy==="social"&&<p role="status" className="ef-caption">Checking Workshop activity...</p>}
  {state.socialError&&<p role="alert" className="ef-caption">{communityMessage(state.socialError)}</p>}
 </section>;
}
function Detail({row,locked,controller,onBack,onRefresh,onCreator,backLabel,state,shellHosted=false,onOpenScenarios,catalogueOnly=false,accountController=null}){
 const heading=useRef(null),delivered=useRef(false);
 const library=communityLibraryStatus(state,row);
 useEffect(()=>heading.current?.focus({preventScroll:true}),[]);
 return <section className="ef-discovery-detail" aria-label="World details">
  <button type="button" className="ef-button ef-detail-back" onClick={()=>onBack(delivered.current)}>← {backLabel}</button>
  <header><ScenarioLabels row={row}/><h2 className="ef-heading" tabIndex={-1} ref={heading}>{row.title}</h2><p className="ef-caption">by <bdi data-no-translate>{row.creatorUsername}</bdi><CommunityIndicators row={row}/> · {row.categories.map(categoryName).join(" / ")||"World"}</p></header>
  <div className="ef-discovery-detail-grid">
   <div className="ef-panel ef-discovery-detail-cover"><Cover row={row}/></div>
   <aside className="ef-panel ef-discovery-overview">
    <WorkshopFileFacts row={row} detail/>
    {catalogueOnly?<><span className="ef-caption ef-discovery-kicker">World details</span><div className="ef-hub-scenario-facts"><p><span>Published version</span><strong>{row.ordinal}</strong></p><p><span>Rating</span><Rating row={row}/></p><p><span>Package size</span><strong>{formatCommunityBytes(row.packageBytes)}</strong></p></div><WorkshopArchiveDownload key={key(row)+"/"+row.sha256} row={row} accountController={accountController} onRefresh={onRefresh} onDelivered={()=>{delivered.current=true;}} onOpenScenarios={onOpenScenarios}/>{!hasNativeLibraryContent()&&<p className="ef-caption">World installation isn't available.</p>}</>:shellHosted?<><span className="ef-caption ef-discovery-kicker">Your library</span><strong className="ef-hub-library-state">{library?libraryCopy[library]:state.privateBlocked?"Account access unavailable":state.cloudError?"Library status unavailable":"Checking library..."}</strong>{library==="linked"&&<><p className="ef-caption">Your linked local copy may contain edits.</p>{onOpenScenarios&&<button type="button" className="ef-button" data-variant="primary" onClick={onOpenScenarios}>Open Worlds</button>}</>}<button type="button" className="ef-button" data-variant={library==="linked"?undefined:"primary"} disabled={locked} onClick={()=>controller.proposeInstall(row.scenarioId,row.versionId)}>{library==="linked"?"Install another copy":"Install world"}</button><p className="ef-caption">{formatCommunityBytes(row.packageBytes)} · Existing worlds and campaigns remain unchanged.</p>{state.cloudError&&<><p role="status" className="ef-caption">{communityMessage(state.cloudError)}</p><button type="button" className="ef-button" disabled={!!state.busy||!!state.intent} onClick={()=>void controller.refreshCloud()}>Retry library check</button></>}{state.socialEnabled&&<ScenarioSocial key={key(row)} row={row} state={state} controller={controller} shellHosted/>}<div className="ef-hub-scenario-facts"><h3 className="ef-section-title">World details</h3>{row.presentation?.startDate&&<p><span>Starting date</span><strong>{formatGameDateReadable(row.presentation.startDate)}</strong></p>}<p><span>Published version</span><strong>{row.ordinal}</strong></p><p><span>Rating</span><Rating row={row}/></p></div></>:<><span className="ef-caption ef-discovery-kicker">World overview</span>{row.presentation?.startDate&&<div className="ef-discovery-start"><strong>{formatGameDateReadable(row.presentation.startDate)}</strong><span className="ef-caption">Starting date</span></div>}
    <div className="ef-discovery-stats"><div><Rating row={row}/></div><div><strong>Version {row.ordinal}</strong><span className="ef-caption">Published version</span></div></div>
    <h3 className="ef-section-title">Your library</h3>
    {communityLibraryStatus(state,row)&&<p>{libraryCopy[communityLibraryStatus(state,row)]}</p>}
    {(!shellHosted||state.cloudError)&&<button type="button" className="ef-button ef-discovery-library-check" disabled={!!state.busy||!!state.intent} onClick={()=>void controller.refreshCloud()}>{state.cloud?.libraryLinks?"Refresh library":shellHosted?"Retry library check":"Check your library"}</button>}
    {state.cloudError&&<p role="status" className="ef-caption">{communityMessage(state.cloudError)}</p>}
    {communityLibraryStatus(state,row)==="linked"&&<p className="ef-caption">The linked copy may contain local edits.</p>}
    <p className="ef-caption">{formatCommunityBytes(row.packageBytes)} · Install a separate local copy.</p>
    <button type="button" className="ef-button" data-variant="primary" disabled={locked} onClick={()=>controller.proposeInstall(row.scenarioId,row.versionId)}>{communityLibraryStatus(state,row)==="linked"?"Install another copy":shellHosted?"Install world":"Install this version"}</button>
    <p className="ef-caption">Existing worlds and campaigns remain unchanged.</p>
    {state.socialEnabled&&<ScenarioSocial key={key(row)} row={row} state={state} controller={controller}/>}</>}
   </aside>
  </div>
  <div className="ef-discovery-about"><section><h3 className="ef-section-title">About this world</h3><p>{row.categories.map(categoryName).join(" / ")||"World"}</p>{row.tags.some(visibleTag)&&<p className="ef-caption">{row.tags.filter(visibleTag).join(" · ")}</p>}{(row.description||row.presentation?.description)?<p className="ef-discovery-description">{row.description||row.presentation.description}</p>:<p className="ef-caption">No description provided.</p>}</section><section><h3 className="ef-section-title">Creator</h3><p data-no-translate>{row.creatorUsername}</p><CommunityIndicators row={row}/>{(catalogueOnly||state.socialEnabled)&&<button type="button" className="ef-button" disabled={!!state.busy||!!state.intent} onClick={()=>onCreator(row)}>View creator profile</button>}{row.presentation?.cover&&<div className="ef-discovery-credits"><h3 className="ef-section-title">Cover credits</h3><p>{row.presentation.cover.attribution}</p><p className="ef-caption">{row.presentation.cover.source}</p><p className="ef-caption">{row.presentation.cover.license}</p></div>}</section></div>
  {catalogueOnly&&<ScenarioCuration key={"curate/"+key(row)} row={row} onChanged={onRefresh}/>}
  {catalogueOnly&&<PublicationActions key={"report/"+key(row)} row={row} onRemoved={onRefresh}/>}
  {catalogueOnly&&<WorkshopVersionActivity key={key(row)} row={row} controller={accountController}/>}
  {!catalogueOnly&&state.writtenReviewsEnabled&&<ErafieldWorkshopReviews key={key(row)} row={row} state={state} controller={controller}/>}
 </section>;
}
export default function ErafieldCommunityDiscovery({state,controller,shellHosted=false,initialMode="browse",showFeatured=true,onDiscover,onOpenScenarios,catalogueOnly=false,accountController=null}){
 const [q,setQ]=useState(state.workshopQuery?.q??""),[sort,setSort]=useState(state.workshopQuery?.sort??"new"),[category,setCategory]=useState(state.workshopQuery?.category??""),[selected,setSelected]=useState(null),[mode,setMode]=useState(initialMode);
 const rows=state.workshop??[],featured=state.workshop===null?[]:state.featured??[];
 const row=[...featured,...rows,...(state.creatorProfile?.items??[]),...(state.privateBlocked?[]:state.bookmarks??[])].find(x=>key(x)===selected);
 const locked=!!state.busy||!!state.intent||state.privateBlocked;
 const select=x=>setSelected(key(x));
 // Profile navigation cancels pending catalogue requests. Resume an interrupted
 // shelf on return, without reloading successful or intentionally empty results.
 const resumeShelf=useRef(false);
 const back=()=>{
  setSelected(null);setMode("browse");
  if(initialMode==="bookmarks")onDiscover?.();
  else if(resumeShelf.current)void controller.search(state.workshopQuery);
  resumeShelf.current=false;
 };
 const openCreator=x=>{
  if(catalogueOnly&&state.featuredPending)resumeShelf.current=true;
  setSelected(null);setMode("creator");void controller.loadCreator(x.scenarioId,x.versionId);
 };
 const openBookmarks=()=>{setSelected(null);setMode("bookmarks");void controller.loadBookmarks();};
 const refreshWorkshop=()=>{
  setSelected(null);setMode("browse");
  void controller.search({q,sort,category});
 };
 const leaveDetail=delivered=>{
  if(!catalogueOnly||!delivered){setSelected(null);return;}
  if(mode==="creator")openCreator(row);
  else refreshWorkshop();
 };
 if(row)return <Detail row={row} state={state} locked={locked} controller={controller} shellHosted={shellHosted} catalogueOnly={catalogueOnly} accountController={accountController} onOpenScenarios={onOpenScenarios} onBack={leaveDetail} onRefresh={refreshWorkshop} onCreator={openCreator} backLabel={mode==="bookmarks"?"Back to saved worlds":mode==="creator"?"Back to creator profile":"Back to Community"}/>;
 if(mode==="creator"&&(catalogueOnly||state.socialEnabled)){
  const profile=state.creatorProfile;
  return <section className="ef-social-profile" aria-label="Creator profile">
   <div className="ef-social-actions"><button className="ef-button" type="button" onClick={back}>Back to Community</button>{profile?.items.length>0&&<button className="ef-button" type="button" disabled={!!state.busy||!!state.intent} onClick={()=>void controller.loadCreator(profile.items[0].scenarioId,profile.items[0].versionId)}>Refresh creator</button>}</div>
   {state.busy==="creator-profile"?<p role="status">Loading creator profile...</p>:profile?<><header className="ef-panel ef-social-profile-header"><div className="ef-social-profile-icon" aria-hidden="true">{profile.creatorUsername.slice(0,2).toUpperCase()}</div><div><span className="ef-caption ef-discovery-kicker">Workshop creator</span><h2 className="ef-heading" data-no-translate>{profile.creatorUsername}</h2><CommunityIndicators row={profile.items[0]}/><p className="ef-caption">Public world collection</p></div></header>
   {profile.stale?<p role="status">Engagement totals have changed. Refresh the creator profile for current figures.</p>:<div className="ef-panel ef-social-profile-metrics"><div><strong>{profile.scenarioCount.toLocaleString("en-US")}</strong><span className="ef-caption">Published worlds</span></div><div><strong>{profile.ratingCount.toLocaleString("en-US")}</strong><span className="ef-caption">Ratings received</span></div><div><strong>{profile.scenarioDownloadSignals.toLocaleString("en-US")}</strong><span className="ef-caption">Downloads</span></div></div>}
   <div className="ef-discovery-shelf-heading"><h3 className="ef-heading">Worlds</h3><span className="ef-caption">{profile.items.length} of {profile.scenarioCount} shown</span></div><div className="ef-discovery-gallery">{profile.items.map(x=><Card shellHosted={shellHosted} editorial={catalogueOnly} key={key(x)} row={x} state={state} onSelect={select}/>)}</div></>:<p>No current creator profile is available.</p>}
   {state.socialError&&<p role="alert">{communityMessage(state.socialError)}</p>}
  </section>;
 }
 if(mode==="bookmarks"&&state.socialEnabled)return <section className="ef-social-profile" aria-label="Saved worlds">
  <div className="ef-social-actions"><button className="ef-button" type="button" onClick={back}>Back to Community</button><button className="ef-button" type="button" disabled={!!state.busy||!!state.intent} onClick={openBookmarks}>Refresh bookmarks</button></div>
  <header><span className="ef-caption ef-discovery-kicker">Your collection</span><h2 className="ef-heading">Saved worlds</h2><p>Keep the worlds you want to explore close at hand.</p></header>
  {state.busy==="bookmarks"?<p role="status">Loading saved worlds...</p>:state.privateBlocked||state.bookmarks===null?<p className="ef-caption">Load your saved worlds to view your private collection.</p>:state.bookmarks.length===0?<div className="ef-panel ef-community-section"><p>You haven't saved any available worlds yet.</p><button className="ef-button" type="button" onClick={back}>Explore Workshop</button></div>:<><p className="ef-caption">Showing {state.bookmarks.length} saved {state.bookmarks.length===1?"world":"worlds"} (up to 24).</p><div className="ef-discovery-gallery">{state.bookmarks.map(x=><Card shellHosted={shellHosted} editorial={catalogueOnly} key={key(x)} row={x} state={state} onSelect={select}/>)}</div></>}
  {state.socialError&&<p role="alert">{communityMessage(state.socialError)}</p>}
 </section>;
 const showShelf=showFeatured&&!state.workshopQuery?.q&&!state.workshopQuery?.category;
 const featuredShelf=showShelf&&(featured.length
  ? <FeaturedWorlds items={featured} state={state} select={select}/>
  : state.featuredPending?<p className="ef-caption ef-picks-pending" role="status">Loading featured scenarios…</p>
  : state.featuredError?<p role="status">Featured scenarios are unavailable. <button className="ef-button" type="button" onClick={refreshWorkshop}>Retry</button></p>
  : catalogueOnly&&state.workshop!==null&&state.busy!=="workshop"?<p className="ef-caption">No featured scenarios right now. Browse all published worlds below.</p>:null);
 return <section aria-label="Workshop worlds" className="ef-discovery">
  {!shellHosted&&!catalogueOnly&&<header className="ef-discovery-heading"><div><h2 className="ef-heading">Explore a different history</h2><p>Discover worlds created by the erafield community.</p></div>{state.socialEnabled&&<button className="ef-button" type="button" disabled={!!state.busy||!!state.intent} onClick={openBookmarks}>Saved worlds</button>}<button type="button" className="ef-button" disabled={!!state.busy||!!state.intent} onClick={()=>void controller.refreshCloud()}>{state.cloud?.libraryLinks?"Refresh library":"Check your library"}</button></header>}
  {featuredShelf}
  <div className={catalogueOnly?"ef-atlas-browse-heading":undefined}>
  <div className="ef-discovery-shelf-heading"><div><h3 className="ef-heading">{catalogueOnly?"Browse Workshop":"Browse Community"}</h3>{catalogueOnly&&<p className="ef-caption">Find a world, a creator or a new point in history.</p>}</div>{state.workshop!==null&&<span className="ef-caption">{rows.length} {rows.length===1?"result":"results"} shown</span>}</div>
  <form className="ef-community-filters" onSubmit={e=>{e.preventDefault();if(!controller.getSnapshot().busy){setSelected(null);void controller.search({q,sort,category});}}}>
   <label>Search worlds<input className="ef-community-input" placeholder="Search worlds..." value={q} maxLength={128} onChange={e=>setQ(e.target.value)} disabled={!!state.busy}/></label>
   <label>Category<select className="ef-community-input" value={category} onChange={e=>setCategory(e.target.value)} disabled={!!state.busy}>{categories.map(([v,t])=><option key={v} value={v}>{t}</option>)}</select></label>
   <label>Sort<select className="ef-community-input" value={sort} onChange={e=>{
    const value=e.target.value;setSort(value);
    if(catalogueOnly&&!controller.getSnapshot().busy)void controller.search({q,sort:value,category});
   }} disabled={!!state.busy}>{sorts.map(([v,t])=><option key={v} value={v}>{t}</option>)}</select></label>
   <button type="submit" className="ef-button" data-variant="primary" disabled={!!state.busy}>Search</button>
  </form>
  </div>
  {catalogueOnly&&state.workshopQuery?.sort==="most_downloaded"&&<p className="ef-caption">Only worlds with downloads are shown.</p>}
  {state.workshopError&&<p role="alert">{communityMessage(state.workshopError)}</p>}
  {state.cloudError&&!state.privateBlocked&&<p role="status">{communityMessage(state.cloudError)}</p>}
  {state.busy==="workshop"?<p role="status">Finding worlds...</p>:state.workshop===null?<div className="ef-panel ef-community-section"><p>Find your next campaign.</p>{(!shellHosted||state.workshopError)&&<button type="button" className="ef-button" onClick={()=>void controller.search({q:"",sort:"new",category:""})}>{shellHosted?"Retry discovery":"Browse worlds"}</button>}</div>:rows.length===0?(catalogueOnly?<div className="ef-atlas-empty"><span className="ef-landing-kicker">Workshop discovery</span><h3 className="ef-heading">{state.workshopQuery?.q||state.workshopQuery?.category?"No matching worlds":"No published worlds yet"}</h3><p>{state.workshopQuery?.q||state.workshopQuery?.category?"Try another search or category.":"Check back later for new worlds."}</p><p className="ef-caption">Your local worlds remain available.</p></div>:<p className="ef-caption">No worlds match these filters.</p>):<div className="ef-discovery-gallery">{rows.map(x=><Card shellHosted={shellHosted} editorial={catalogueOnly} key={key(x)} state={state} row={x} onSelect={select}/>)}</div>}
  {state.privateBlocked&&<p role="status">Sign-in access is required to install. <button type="button" className="ef-button" disabled={!!state.busy} onClick={()=>void controller.refreshCloud()}>Check account access</button></p>}
 </section>;
}
