import {useState} from "react";
import {communityMessage} from "../../runtime/erafieldCommunityWorkbench.js";

const categories=[["content","Inappropriate content"],["harassment","Harassment"],["spam","Spam"],["other","Other"]];
const displayDate=value=>new Intl.DateTimeFormat("en-GB",{dateStyle:"medium",timeZone:"UTC"}).format(new Date(value));
function ReportForm({row,review,controller,disabled,onClose}){
 const [category,setCategory]=useState("content"),[explanation,setExplanation]=useState("");
 const valid=explanation.trim().length>0&&[...explanation].length<=1000;
 return <form className="ef-written-review-form ef-written-report" onSubmit={e=>{e.preventDefault();if(!disabled&&valid){controller.submitReviewReport(row.scenarioId,row.versionId,review.revisionId,category,explanation.trim());onClose();}}}>
  <h4 className="ef-section-title">Report this review</h4>
  <p className="ef-caption">Your report is private and concerns this exact review. It does not automatically remove anything.</p>
  <label>Reason<select className="ef-community-input" value={category} onChange={e=>setCategory(e.target.value)} disabled={disabled}>{categories.map(([v,t])=><option key={v} value={v}>{t}</option>)}</select></label>
  <label>What should moderators know?<input className="ef-community-input" value={explanation} maxLength={1000} onChange={e=>setExplanation(e.target.value)} disabled={disabled} required/></label>
  <div className="ef-social-actions"><button type="submit" className="ef-button" data-variant="primary" disabled={disabled||!valid}>Send report</button><button type="button" className="ef-button" onClick={onClose}>Cancel report</button></div>
 </form>;
}
function OwnReview({row,own,controller,disabled}){
 const head=own.head,initial=head?.body??"";
 const [body,setBody]=useState(initial),[confirmWithdraw,setConfirmWithdraw]=useState(false),[editing,setEditing]=useState(!head?.body);
 const changed=body!==initial||head?.reviewedVersionId!==row.versionId;
 const valid=body.trim().length>0&&[...body].length<=2000;
 return <section className="ef-panel ef-written-review-form" aria-label="Your written review">
  <h3 className="ef-section-title">Your review</h3>
  {head?.body!==null&&head&&<p className="ef-caption">Your last review was for version {head.reviewedVersionOrdinal}.</p>}
  {own.held?<p role="status">A moderation hold prevents new review revisions. You can still withdraw an existing review.</p>:own.canWrite&&editing?<form className="ef-written-review-form" onSubmit={e=>{e.preventDefault();if(!disabled&&valid&&changed)controller.submitWrittenReview(row.scenarioId,row.versionId,body);}}>
   <label>What was your experience?<textarea className="ef-community-input ef-written-review-input" value={body} maxLength={2000} rows={5} onChange={e=>setBody(e.target.value)} placeholder="Share what worked, what could improve, or what other players should know." disabled={disabled} required/></label>
   <div className="ef-written-review-caption"><span className="ef-caption">Published under your Workshop username, for version {row.ordinal}.</span><span className="ef-caption">{[...body].length} / 2000</span></div>
   <div className="ef-social-actions"><button type="submit" className="ef-button" data-variant="primary" disabled={disabled||!valid||!changed}>{head?.body?"Publish revised review":"Publish review"}</button>{head?.body&&<button type="button" className="ef-button" disabled={disabled} onClick={()=>{setBody(initial);setEditing(false);}}>Cancel edit</button>}</div>
  </form>:own.canWrite?<div className="ef-social-actions"><button className="ef-button" type="button" disabled={disabled} onClick={()=>setEditing(true)}>{head?.reviewedVersionId===row.versionId?"Edit review":"Update review for version "+row.ordinal}</button></div>:<p className="ef-caption">Writing a review is not available for this scenario.</p>}
  {head&&head.body!==null&&<div className="ef-written-withdraw">
   {confirmWithdraw?<><p>Remove your review from the public listing? Previous revisions remain in the private moderation history.</p><div className="ef-social-actions"><button className="ef-button" type="button" disabled={disabled} onClick={()=>{setConfirmWithdraw(false);controller.withdrawWrittenReview(row.scenarioId,row.versionId);}}>Confirm withdrawal</button><button className="ef-button" type="button" onClick={()=>setConfirmWithdraw(false)}>Keep review</button></div></>:<button className="ef-button" type="button" disabled={disabled} onClick={()=>setConfirmWithdraw(true)}>Withdraw review</button>}
  </div>}
 </section>;
}
export default function ErafieldWorkshopReviews({row,state,controller}){
 const list=state.writtenReviews?.scenarioId===row.scenarioId&&state.writtenReviews.versionId===row.versionId?state.writtenReviews:null;
 const own=!state.privateBlocked&&state.ownReview?.scenarioId===row.scenarioId?state.ownReview:null;
 const [report,setReport]=useState(null);
 const disabled=!!state.busy||!!state.intent||!!state.reviewPending;
 return <section className="ef-written-reviews" aria-label="Player reviews">
  <header className="ef-discovery-shelf-heading"><div><span className="ef-caption ef-discovery-kicker">Community perspectives</span><h2 className="ef-heading">Player reviews</h2></div>{list&&<span className="ef-caption">{list.total} {list.total===1?"review":"reviews"} · {list.items.length} shown</span>}</header>
  <div className="ef-social-actions"><button className="ef-button" type="button" disabled={!!state.busy||!!state.intent} onClick={()=>{setReport(null);controller.listWrittenReviews(row.scenarioId,row.versionId);}}>{list?"Refresh reviews":"Read reviews"}</button><button className="ef-button" type="button" disabled={disabled} onClick={()=>controller.loadOwnReview(row.scenarioId,row.versionId)}>{own?"Refresh your review":"Write or edit your review"}</button></div>
  {state.busy==="written-reviews"&&<p role="status">Loading reviews...</p>}
  {state.busy==="own-review"&&<p role="status">Loading your review...</p>}
  {state.busy==="review-mutation"&&<p role="status">Submitting your operation...</p>}
  {state.reviewNotice?.scenarioId===row.scenarioId&&<p role="status">{state.reviewNotice.text}</p>}
  {state.writtenReviewError&&<p role="alert">{communityMessage(state.writtenReviewError)}</p>}
  {own&&<OwnReview key={own.head?.revisionId??"new"} row={row} own={own} controller={controller} disabled={disabled}/>}
  {list&&(list.items.length===0?<div className="ef-panel ef-community-section"><p>No written reviews yet.</p><p className="ef-caption">Share your experience to help other players discover their next campaign.</p></div>:<div className="ef-written-review-list">{list.items.map(item=><article className="ef-panel ef-written-review-card" key={item.revisionId}>
   <header className="ef-written-review-author"><span className="ef-written-avatar" aria-hidden="true">{item.authorUsername.slice(0,2).toUpperCase()}</span><div><h3 className="ef-section-title" data-no-translate>{item.authorUsername}</h3><span className="ef-caption">Reviewed version {item.reviewedVersionOrdinal} · {displayDate(item.createdAt)}</span></div></header>
   <p className="ef-written-review-body" data-no-translate>{item.body}</p>
   {!state.privateBlocked&&own?.head?.revisionId!==item.revisionId&&(report===item.revisionId?<ReportForm row={row} review={item} controller={controller} disabled={disabled} onClose={()=>setReport(null)}/>:<button type="button" className="ef-button ef-written-review-report-button" disabled={disabled} onClick={()=>setReport(item.revisionId)}>Report review</button>)}
  </article>)}</div>)}
  <p className="ef-caption">Written reviews are separate from ratings. Reviews of earlier versions keep their original version label.</p>
 </section>;
}
