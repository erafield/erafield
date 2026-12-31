import {createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState} from "react";
import {getNativeWorkshopPresentation, getWorkshopAccountScope} from "../../runtime/erafieldNativeWorkshopPresentation.js";
import "./erafieldCommunityAdministration.css";
import {BadgeStrip, CommunityBadge, Insignia, badgeNames, recognition} from "./ErafieldCommunityBadges.jsx";

const Access = createContext(null);
const staffRole = role => role === "administrator" || role === "moderator";
const day = value => value && Number.isFinite(Date.parse(value)) ? new Date(value).toLocaleString() : "";
const validId = value => /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value);
const message = code => ({
  SESSION_INVALID: "Your session changed. Sign in again.",
  RECOVERY_REAUTH_REQUIRED: "Sign in with a password or authenticator code and return within five minutes to check appeal eligibility.",
  COMMUNITY_NOT_ENABLED: "Community account tools are unavailable here.",
  COMMUNITY_FORBIDDEN: "You cannot perform this action. Check your account and permissions.",
  COMMUNITY_STALE: "This record changed. Refresh and check it again.",
  COMMUNITY_INVALID: "Check the details and try again.",
  COMMUNITY_CONFLICT: "This action conflicts with a previous decision or your involvement in the case.",
  COMMUNITY_REVALIDATION_REQUIRED: "Restoration requires a new validation. Keep the case open.",
  outcome_unknown: "Check the pending operation above before trying again.",
  session_changed: "Your session changed. Sign in again.",
  busy: "The Workshop is busy. Try again when it finishes."
}[code] || "Community could not confirm the result. Retry this request.");
const Button = props => <button type="button" className="ef-button" {...props}/>;
const Field = ({children, ...props}) => <label>{children}<input className="ef-community-input" {...props}/></label>;
const Detail = ({children}) => <p data-no-translate="" dir="auto">{children}</p>;
const Title = ({children}) => <h3 className="ef-section-title">{children}</h3>;
const actionNames = {
  appoint_moderator:"Appoint moderator", revoke_moderator:"Revoke moderator access",
  restrict_publishing:"Restrict publishing", lift_publishing:"Lift publishing restriction",
  ban:"Permanently ban account", award:"Award", revoke:"Revoke",
  remove:"Remove from Community", dismiss:"Dismiss report", restore:"Restore publication",
  uphold:"Uphold decision", reverse:"Reverse restriction", report:"Report", direct:"Direct removal",
  decide:"Report decision", reviewAppeal:"Appeal decision", sanctionReview:"Account appeal decision",
  feature:"Feature for 30 days", unfeature:"Remove from Featured", verify:"Verify this version", unverify:"Remove verification",
  badge:"Badge change", govern:"Account change", appeal:"Appeal", sanctionAppeal:"Account appeal"
};
const noticeNames = {
  appoint_moderator:"Moderator access granted", revoke_moderator:"Moderator access revoked",
  restrict_publishing:"Publishing restricted", lift_publishing:"Publishing restored", ban:"Account banned",
  award:"Badge awarded", revoke:"Badge revoked"
};
const categories = {rights:"Rights or attribution", metadata:"Misleading listing", content:"Inappropriate content",
  harassment:"Harassment", spam:"Spam", other:"Other"};
const names = {scenario:"World", flag:"Flag", pack:"Flag pack", review:"Review"};

function useRead(call, payload) {
  const {account} = useContext(Access);
  const [refresh, setRefresh] = useState(0);
  const [result, setResult] = useState(null);
  const key = JSON.stringify(payload);
  const current = result && result.key === key && result.call === call && result.refresh === refresh ? result : null;
  // Focus checks temporarily close admission without changing the identity
  // of call. Wait for access instead of caching a local busy response.
  // Keep completed reads and their drafts across same-account checks.
  const checking = account.busy;
  useEffect(() => {
    if (!call || !key || checking || current) return;
    let active = true, timer;
    const load = async retry => {
      const reply = await call(JSON.parse(key));
      if (!active) return;
      if (retry && reply.code === "busy") {
        timer = setTimeout(() => load(false), 350);
        return;
      }
      setResult({call, key, refresh, ...reply});
    };
    void load(true);
    return () => {active = false; clearTimeout(timer);};
  }, [call, key, refresh, checking, current]);
  const reload = useCallback(() => setRefresh(n => n + 1), []);
  return {value:current?.ok ? current.value : null, error:current?.code, reload, checking, busy:!!key && !current};
}

// Preserve an uncertain request across view changes in this account scope only.
// The server owns authorization, validation and the idempotency ledger.
const pending = new WeakMap();
function useWrite(onDone) {
  const {call, authority, account} = useContext(Access);
  const lock = useRef(false);
  const [error,setError] = useState("");
  const [busy,setBusy] = useState(false);
  async function send(payload) {
    if (lock.current || account.busy) return;
    lock.current = true;
    setBusy(true);
    setError("");
    if (!pending.has(authority)) pending.set(authority, new Map());
    const requests = pending.get(authority), key = JSON.stringify(payload);
    const requestId = requests.get(key) ?? crypto.randomUUID();
    requests.set(key,requestId);
    const reply = await call({...payload,requestId});
    lock.current = false;
    setBusy(false);
    if (reply.ok) {
      requests.delete(key);
      onDone(reply.value);
    } else {
      if (!["outcome_unknown","COMMUNITY_UNAVAILABLE","unavailable"].includes(reply.code)) requests.delete(key);
      setError(message(reply.code));
    }
  }
  return {send, busy, checking:account.busy, feedback:busy ? <p role="status">Saving…</p> : error && <p role="alert">{error}</p>};
}

function ReadState({read}) {
  if (read.busy) return <p role="status">{read.checking ? "Checking account access…" : "Loading…"}</p>;
  return read.error ? <p role="alert">{message(read.error)} <Button onClick={read.reload}>Retry</Button></p> : null;
}

export function CommunityAccess({controller, children}) {
  const authority = getWorkshopAccountScope(controller);
  const api = getNativeWorkshopPresentation(controller);
  const available = authority?.phase === "verified" && authority.assurance?.emailVerified === true &&
    authority.assurance.profileComplete === true && typeof api?.community === "function";
  const epoch = controller?.getPresentationEpoch?.();
  const quiet = authority?.phase === "checking" && !!epoch;
  const assured = authority?.assurance?.mfaSatisfied === true;
  // A quiet browser check carries an opaque presentation epoch, never authority.
  // Unbound snapshots cannot preserve a view across credential changes.
  const presentation = epoch ?? authority;
  const session = useMemo(() => ({controller,api,presentation}), [controller,api,presentation]);
  const request = useCallback(async payload => {
    const changed = {ok:false,code:"SESSION_INVALID"};
    if (!available || getWorkshopAccountScope(controller) !== authority) return changed;
    try {
      const result = await api.community(payload);
      if (getWorkshopAccountScope(controller) !== authority) return changed;
      return result?.ok || result?.code ? result : {ok:false,code:"COMMUNITY_UNAVAILABLE"};
    } catch {return {ok:false,code:"COMMUNITY_UNAVAILABLE"};}
  }, [authority, controller, available, api]);

  const [record,setRecord] = useState(null);
  const [revision,setRevision] = useState(0);
  const serial = useRef(0);
  const admitted = useRef(null);
  const reload = useCallback(() => {
    admitted.current = null;
    setRevision(++serial.current);
  }, []);
  useEffect(() => {
    if (!available) return;
    let active = true, timer;
    const check = async retry => {
      const reply = await request({operation:"self"});
      if (!active || serial.current !== revision) return;
      // Only a transient, read-only failure gets one delayed retry. Do not
      // grant access while waiting or retry a refusal or a mutation.
      if (retry && ["busy","unavailable","COMMUNITY_UNAVAILABLE"].includes(reply.code)) {
        timer = setTimeout(() => check(false), 600 + Math.random() * 300);
        return;
      }
      setRecord({session,request,revision,assured,reply});
    };
    void check(true);
    return () => {active = false; clearTimeout(timer);};
  }, [available,session,request,revision,assured]);

  // Keep the mounted draft during an identity check. A new owner, revoked
  // role, loss of MFA or failed lookup discards it. Never authorize from it.
  const prior = record?.session === session && (quiet || available && record.assured === assured) ? record : null;
  const current = available && prior && prior.request === request && prior.revision === revision;
  const self = prior?.reply.ok ? prior.reply.value : null;
  const account = {reload,busy:!current,error:current ? prior.reply.code : null};
  const concealed = quiet || !!prior && prior.request !== request;
  const staff = staffRole(self?.role) && prior.assured;
  const identity = self && JSON.stringify([self.accountId,self.role,staff]);
  const scope = useMemo(() => ({session,identity}), [session,identity]);
  useLayoutEffect(() => {
    if (current && self && serial.current === revision) admitted.current = {scope,request};
    return () => {admitted.current = null;};
  }, [current,self,revision,scope,request]);

  // Preserve read callbacks for the same actor so a focus check does not
  // refetch every record, clear unsubmitted text or retry any write.
  const call = useCallback(async payload => {
    const live = admitted.current;
    if (live?.scope !== scope) return {ok:false,code:"busy"};
    const reply = await live.request(payload);
    if (live === admitted.current && ["SESSION_INVALID","session_changed","sign_in_required","COMMUNITY_FORBIDDEN"].includes(reply.code)) reload();
    return reply;
  }, [scope,reload]);
  useEffect(() => {
    if (!available) return;
    // A single return to the window can emit both signals in separate tasks.
    let last, at;
    const reset = () => {last = null;};
    const visible = event => {
      if (document.hidden) return reset();
      const now = performance.now();
      if (last && last !== event.type && now - at < 500) return reset();
      last = event.type;
      at = now;
      reload();
    };
    document.addEventListener("visibilitychange", visible);
    window.addEventListener("focus", visible);
    window.addEventListener("blur", reset);
    return () => {
      window.removeEventListener("blur", reset);
      document.removeEventListener("visibilitychange", visible);
      window.removeEventListener("focus", visible);
    };
  }, [available,reload]);
  // Marker presentation is public. Reuse it across same-actor focus checks
  // and remounted cards, never for a permission decision.
  const batch = useMemo(() => makeBatch(call), [call, self?.badgeRevision, self?.displayed?.join(",")]);
  return <Access.Provider value={available || quiet ? {scope,authority,self,staff,account,call,batch,concealed} : null}>
    {children}
  </Access.Provider>;
}

// Resolve only native public IDs. A publisher cannot supply their own marker,
// and a review lookup never needs to disclose the author's account ID.
function makeBatch(call) {
  const groups = new Map(), recent = new Map();
  return (key,id,show) => {
    const hit = recent.get(key+"/"+id);
    if (hit && performance.now() < hit.until) {show(hit.item); return;}
    if (!groups.has(key)) {
      const group = new Map();
      groups.set(key,group);
      queueMicrotask(async () => {
        groups.delete(key);
        const ids = [...group.keys()].filter(id => group.get(id).size);
        while (ids.length) {
          const result = await call({operation:"indicators",[key+"s"]:ids.splice(0,100)});
          if (!result.ok) break;
          for (const item of result.value.items) {
            if (!group.has(item[key])) continue;
            recent.set(key+"/"+item[key], {item,until:performance.now()+60000});
            while (recent.size > 128) recent.delete(recent.keys().next().value);
            group.get(item[key]).forEach(fn => fn(item));
          }
        }
      });
    }
    const group = groups.get(key);
    if (!group.has(id)) group.set(id,new Set());
    const recipients = group.get(id);
    recipients.add(show);
    return () => recipients.delete(show);
  };
}

export function CommunityIndicators({row}) {
  const access = useContext(Access);
  const batch = access?.self && access.batch;
  const field = ["revisionId","flagId","packId","scenarioId"].find(key => validId(row?.[key]));
  const id = row?.[field];
  const [value,setValue] = useState(null);
  useEffect(() => {
    if (batch && id) return batch(field,id,item => setValue({batch,item}));
  }, [batch,field,id]);
  if (!batch || value?.batch !== batch || value.item[field] !== id) return null;
  const {staffRole:role,displayed} = value.item;
  return <BadgeStrip role={role} displayed={displayed}/>;
}

export function CommunityLinks({section,select}) {
  const access = useContext(Access);
  if (!access) return null;
  if (access.account.error) return <button type="button" onClick={access.account.reload}>Retry Community access</button>;
  if (!access.self || access.concealed) return <span role="status" className="ef-caption">Checking account access…</span>;
  return <>
    <button type="button" aria-pressed={section==="profile"} onClick={() => select("profile")}>Notices &amp; badges</button>
    {access.staff && <button type="button" aria-pressed={section==="staff"} onClick={() => select("staff")}>Staff</button>}
  </>;
}

function ActionForm({operation,base,options,confirm,onCancel,onDone,badgeAccount}) {
  const [badge,pickBadge] = useState(recognition[0]);
  const [selected,choose] = useState(options?.[0]);
  const choice = badgeAccount ? (badgeAccount.badges.includes(badge) ? "revoke" : "award") : selected;
  const [rule,setRule] = useState("");
  const [text,setText] = useState("");
  const [days,setDays] = useState("7");
  const [review,setReview] = useState(false);
  const {busy,checking,send,feedback} = useWrite(onDone);
  const report = operation === "report";
  const requireRule = operation === "decide" || operation === "direct";
  const appeal = operation === "appeal" || operation === "sanctionAppeal";
  const restrict = choice === "restrict_publishing";
  const valid = text.trim() && (!requireRule || rule.trim()) && (!restrict || /^(?:[1-9]|[12]\d|30)$/.test(days));
  const label = actionNames[choice] || confirm;
  // Review only previews the draft. Every submission still requires
  // current access and an explicit confirmation after the check.
  const preview = !review && !report && !appeal;
  const disabled = !valid || busy || (!preview && checking);
  function submit(e) {
    e.preventDefault();
    if (disabled) return;
    if (preview) return setReview(true);
    const payload = {operation,...base,[report || operation==="appeal" ? "explanation" : "reason"]:text.trim()};
    if (badgeAccount) {payload.badge=badge; payload.action=choice;}
    if (requireRule) payload.rule = rule.trim();
    if (options) payload[report ? "category" : operation === "govern" || operation === "badge" ? "action" : "outcome"] = choice;
    if (restrict) payload.days = Number(days);
    void send(payload);
  }
  return <form className="ef-com-form" onSubmit={submit}>
    {report && <p>Your report is private. Staff will review this exact publication.</p>}
    {operation==="direct" && <p>Remove this publication without a report. A separate reviewer can assess the decision.</p>}
    {badgeAccount && <>
      <Title>Manage badges</Title>
      <div className="ef-badge-options">
        {recognition.map(kind=><button type="button" className="ef-badge-choice" key={kind}
          data-badge={kind} aria-pressed={kind===badge} disabled={busy || review}
          onClick={()=>{if (kind!==badge) {pickBadge(kind); setText("");}}}>
          <Insignia kind={kind}/><span>{badgeNames[kind]}<small>
            {badgeAccount.badges.includes(kind) ? "Revoke badge" : "Award badge"}
          </small></span>
        </button>)}
      </div>
      <p>{label} <CommunityBadge kind={badge}/> · <strong data-no-translate="">{badgeAccount.username}</strong></p>
    </>}
    {options && <label>{report ? "Category" : "Action"}
      <select className="ef-community-input" value={choice} disabled={busy || review} onChange={e => choose(e.target.value)}>
        {options.map(x => <option key={x} value={x}>{(report ? categories : actionNames)[x]}</option>)}
      </select>
    </label>}
    {restrict && <Field type="number" min="1" max="30" value={days} disabled={busy || review} onChange={e => setDays(e.target.value)}>Days (1–30)</Field>}
    {requireRule && <Field required maxLength={80} value={rule} disabled={busy || review} onChange={e => setRule(e.target.value)}>Community rule</Field>}
    <label>{report ? "What should staff check?" : appeal ? "Why should this decision change?" : "Reason for the decision"}
      <textarea className="ef-community-input" required rows={3} maxLength={1000} value={text} disabled={busy || review}
        onChange={e => setText(e.target.value.replace(/[\p{Cc}]+/gu," "))}/>
    </label>
    {review && <p role="status">Confirm this action? <strong>{label}{badgeAccount && " "+badgeNames[badge]}</strong></p>}
    {operation==="feature"&&<p>A placement needs a free slot for the full 30 days. Remove an existing pick first if all five slots are in use.</p>}
    {feedback}
    <div className="ef-community-actions">
      <Button type="submit" data-variant="primary" disabled={disabled}>{review ? "Confirm" : report || appeal ? confirm : "Review action"}</Button>
      {review && <Button disabled={busy} onClick={() => setReview(false)}>Edit</Button>}
      <Button disabled={busy} onClick={onCancel}>Cancel</Button>
    </div>
    {checking && !busy && <p role="status">Checking account access…</p>}
  </form>;
}

export function ScenarioCuration({row,onChanged}) {
  const access = useContext(Access);
  if (!access?.staff || !validId(row.creatorId)) return null;
  if (row.creatorId===access.self.accountId && access.self.role!=="administrator") return null;
  return <EditorialActions key={access.scope.identity} row={row} onChanged={onChanged} access={access}/>;
}
function EditorialActions({row,access,onChanged}) {
  const {scenarioId,versionId}=row;
  const target={kind:"scenario",scenarioId,versionId};
  const [open,setOpen]=useState(false);
  const [draft,setDraft]=useState(null);
  const read=useRead(access.call,open ? {operation:"editorial",target} : undefined);
  const current=read.value;
  const action=draft?.scope===access.scope && draft.record===current ? draft.action : null;
  return <section hidden={access.concealed} aria-busy={access.account.busy} className="ef-com-actions ef-editorial-actions" aria-label="Scenario curation">
    {!open ? <Button onClick={()=>setOpen(true)}>Manage scenario tags</Button> : <>
      <Title>Scenario tags</Title>
      <ReadState read={read}/>
      {current&&<>
        <p>{current.featuredId ? "Featured until "+day(current.featuredUntil)+"." : "Up to five scenarios can be featured at once."}
          {" "}Verification applies only to version {row.ordinal}.</p>
        {action ? <ActionForm key={action} operation={action} confirm={actionNames[action]}
          base={{target,expectedId:action==="unfeature"?current.featuredId:action==="unverify"?current.verifiedId:null}}
          onCancel={()=>{setDraft(null);read.reload();}} onDone={()=>{setDraft(null);read.reload();onChanged?.();}}/>
          : <div className="ef-community-actions">
            {[current.featuredId?"unfeature":"feature",current.verifiedId?"unverify":"verify"].map(a=>
              <Button key={a} onClick={()=>setDraft({action:a,scope:access.scope,record:current})}>{actionNames[a]}</Button>)}
          </div>}
      </>}
      {!action&&<Button onClick={()=>{setOpen(false);read.reload();}}>Close</Button>}
    </>}
  </section>;
}
export function PublicationActions({row,revisionId,own=false,onRemoved,legacy=null}) {
  const access = useContext(Access);
  const [state,setState] = useState(null);
  if (!access?.self) return legacy;
  const mode = state?.scope === access.scope ? state.mode : null;
  const setMode = next => setState({mode:next,scope:access.scope});
  if (own || !revisionId && row.creatorId === access.self.accountId) return null;
  const {scenarioId,versionId,flagId,packId} = row;
  const target = revisionId ? {kind:"review",scenarioId,versionId,revisionId}
    : flagId ? {kind:"flag",flagId} : packId ? {kind:"pack",packId} : {kind:"scenario",scenarioId,versionId};
  const options = revisionId ? ["content","harassment","spam","other"] : ["content","metadata","rights","other"];
  if (mode === "sent") return <p role="status">Report submitted.</p>;
  if (mode === "removed") return <p role="status">Removed from Community.</p>;
  return <div hidden={access.concealed} aria-busy={access.account.busy} className="ef-com-actions">
    {access.staff && !revisionId && validId(row.creatorId) &&
      <details><summary>Creator account ID</summary><Detail>{row.creatorId}</Detail></details>}
    {mode === "report" || mode === "direct" && access.staff
      ? <ActionForm key={mode} operation={mode} base={{target}} options={mode==="report" ? options : null}
          confirm={mode==="report" ? "Submit report" : "Remove from Community"}
          onCancel={() => setMode(null)} onDone={() => {
            if (mode === "direct") {setMode("removed");onRemoved?.();}
            else setMode("sent");
          }}/>
      : <div className="ef-community-actions">
          <Button onClick={() => setMode("report")}>{revisionId ? "Report review" : flagId ? "Report flag" : packId ? "Report pack" : "Report this version"}</Button>
          {access.staff && <Button onClick={() => setMode("direct")}>Remove from Community</Button>}
        </div>}
  </div>;
}

function Case({item,operation,done}) {
  const [open,setOpen] = useState(false);
  const target = item.target;
  const notice = operation === "notices";
  const sanction = operation === "sanctions";
  const report = operation === "queue";
  const appeal = operation === "appeals";
  const canAppeal = !item.appealId && (!sanction || item.current && ["restrict_publishing","ban"].includes(item.action));
  const form = report ? {operation:"decide",base:{reportId:item.reportId},options:["dismiss","remove"]}
    : notice ? {operation:"appeal",base:{decisionId:item.decisionId}}
    : sanction ? {operation:"sanctionAppeal",base:{eventId:item.eventId,revision:item.revision}}
    : {operation:appeal ? "reviewAppeal" : "sanctionReview",base:{appealId:item.appealId},
       options:appeal ? ["uphold","restore"] : item.action === "ban" ? ["uphold"] : ["uphold","reverse"]};
  return <article className="ef-panel ef-com-case">
    <div className="ef-community-heading">
      <Title>{target ? names[target.kind] : noticeNames[item.action] || "Account decision"}</Title>
      <span className="ef-caption">{day(item.createdAt || item.recordedAt)}</span>
    </div>
    {target && <>
      <h4 className="ef-heading" data-no-translate="">{target.title}</h4>
      {target.version != null && <span className="ef-caption">Version {target.version}</span>}
      {target.preview && <blockquote data-no-translate="" dir="auto">{target.preview}</blockquote>}
      <details><summary>Publication ID</summary><Detail>{target.revisionId || target.versionId || target.flagId || target.packId}</Detail></details>
    </>}
    {item.direct && <p>Direct removal</p>}
    {item.accountId && <Detail>{item.accountId}</Detail>}
    {item.until && <p>Until {day(item.until)}</p>}
    {item.rule && <><Title>Community rule</Title><Detail>{item.rule}</Detail></>}
    {item.reason && <><Title>Reason</Title><Detail>{item.reason}</Detail></>}
    {item.explanation && <><Title>{report ? categories[item.category] || "Report" : "Appeal"}</Title><Detail>{item.explanation}</Detail></>}
    {(notice || sanction) && item.appealId && <>
      <p>{item.outcome ? actionNames[item.outcome] || "Appeal reviewed" : "Appeal pending"}</p>
      {item.reviewReason && <Detail>{item.reviewReason}</Detail>}
    </>}
    {(!(sanction || notice) || canAppeal) && (open
      ? <ActionForm {...form} confirm="Submit appeal" onCancel={() => setOpen(false)} onDone={() => {setOpen(false);done();}}/>
      : <Button onClick={() => setOpen(true)}>{report ? "Review report" : notice || sanction ? "Appeal decision" : "Review appeal"}</Button>)}
  </article>;
}

function AuditEntry({item}) {
  return <article className="ef-panel ef-com-case">
    <div className="ef-community-heading"><Title>{actionNames[item.operation] || item.operation}</Title>
      <span className="ef-caption">{day(item.createdAt)}</span></div>
    {item.reason && <Detail>{item.reason}</Detail>}
    <dl><dt>Staff account</dt><dd data-no-translate="">{item.actorId}</dd>
      <dt>Record</dt><dd data-no-translate="">{item.targetId}</dd>
      <dt>Request</dt><dd data-no-translate="">{item.requestId}</dd></dl>
  </article>;
}

function CaseList({operation}) {
  const {call} = useContext(Access);
  const [afterId,page] = useState(null);
  const [saved,setSaved] = useState(false);
  const read = useRead(call, afterId ? {operation,afterId} : {operation});
  const done = () => {setSaved(true);read.reload();};
  const items = read.value?.items;
  return <section className="ef-com-list">
    <div className="ef-community-actions">
      <Button disabled={read.busy} onClick={() => {setSaved(false);page(null);read.reload();}}>Refresh list</Button>
      {read.value?.nextId && <Button onClick={() => {setSaved(false);page(read.value.nextId);}}>Next page</Button>}
    </div>
    {saved && <p role="status">{operation === "notices" ? "Appeal submitted." : "Decision recorded."}</p>}
    <ReadState read={read}/>
    {items?.length === 0 && <p>No entries on this page.</p>}
    {items?.map(item => operation === "audit"
      ? <AuditEntry key={item.actorId+"/"+item.requestId} item={item}/>
      : <Case key={item.reportId || item.decisionId || item.appealId} item={item} operation={operation} done={done}/>)}
  </section>;
}

function AccountRecord({accountId}) {
  const {call,self} = useContext(Access);
  const result = useRead(call,{operation:"account",accountId});
  const [mode,setMode] = useState(null);
  const account = result.value;
  const [now] = useState(() => Date.now());
  const admin = self.role === "administrator";
  const actions = [];
  if (account?.status === "active" && account.role === "player") {
    const restricted = account.until && Date.parse(account.until) > now;
    actions.push(restricted ? "lift_publishing" : "restrict_publishing");
    if (admin) {
      if (!restricted) actions.push("appoint_moderator");
      actions.push("ban");
    }
  }
  if (admin && account?.role === "moderator") actions.push("revoke_moderator");
  const awards = mode === "badge";
  const done = () => {setMode("saved");result.reload();};
  return <section className="ef-panel ef-com-case">
    <ReadState read={result}/>
    {mode === "saved" && <p role="status">Account updated.</p>}
    {account && <>
      <h3 className="ef-heading" data-no-translate="">{account.username}</h3>
      <Detail>{account.accountId}</Detail>
      <p>{account.role==="moderator" ? "Moderator" : account.role==="administrator" ? "Administrator" : "Player"} · {account.status}</p>
      {account.until && <p>Publishing restricted until {day(account.until)}</p>}
      <BadgeStrip role={account.role} displayed={account.badges}/>
      {account.accountId === self.accountId ? <p>You cannot manage your own account here.</p>
        : (awards || mode === "govern") ? <ActionForm operation={mode}
            base={awards ? {accountId,revision:account.badgeRevision} : {accountId,revision:account.revision}}
            badgeAccount={awards ? account : undefined} options={awards ? undefined : actions}
            onCancel={() => setMode(null)} onDone={done}/>
        : <div className="ef-community-actions">
            {!!actions.length && <Button onClick={() => setMode("govern")}>Manage access</Button>}
            {admin && account.status === "active" && <Button onClick={() => setMode("badge")}>Manage badges</Button>}
          </div>}
    </>}
  </section>;
}

function Accounts() {
  const [id,setId] = useState("");
  // An explicit lookup discards any stale decision draft and reads the
  // current account revision, including when the ID did not change.
  const [lookup,setLookup] = useState(0);
  return <div className="ef-com-list">
    <form className="ef-com-form" onSubmit={e => {e.preventDefault();if (validId(id)) setLookup(n => n + 1);}}>
      <Field value={id} onChange={e => {setLookup(0);setId(e.target.value.trim().toLowerCase());}} maxLength={36} required>Account ID</Field>
      <Button type="submit" disabled={!validId(id)}>Look up account</Button>
    </form>
    {lookup > 0 && <AccountRecord key={lookup} accountId={id}/>}
  </div>;
}

function Staff() {
  const [tab,select] = useState("queue");
  return <>
    <h2 className="ef-heading">Community moderation</h2>
    <nav className="ef-community-actions ef-community-nav" aria-label="Staff tools">
      {[["queue","Reports"],["appeals","Content appeals"],["sanctionQueue","Account appeals"],["account","Accounts"],["audit","Activity log"]]
        .map(([key,title]) => <Button key={key} aria-pressed={tab===key} onClick={() => select(key)}>{title}</Button>)}
    </nav>
    {tab === "account" ? <Accounts/> : <CaseList key={tab} operation={tab}/>}
  </>;
}

function BadgeChoice() {
  const {self,account} = useContext(Access);
  const earned = recognition.filter(kind=>self.badges.includes(kind));
  const [selected,select] = useState(self.displayed);
  const visible = earned.filter(kind=>selected.includes(kind));
  const dirty = earned.some(kind=>selected.includes(kind)!==self.displayed.includes(kind));
  const {busy,checking,send,feedback} = useWrite(account.reload);
  return <article className="ef-panel ef-com-case">
    <Title>Profile badges</Title>
    {staffRole(self.role) && <div className="ef-badge-options">
      <div className="ef-badge-choice ef-badge-office" data-badge={self.role}>
        <Insignia kind={self.role}/><span>{badgeNames[self.role]}<small>Shown with your staff role</small></span>
      </div>
    </div>}
    {earned.length ? <>
      <p>Choose which badges appear beside your name on your profile, worlds, flags, packs and reviews.</p>
      <div className="ef-badge-options">
        {earned.map(kind=><label className="ef-badge-choice" key={kind} data-badge={kind}>
          <Insignia kind={kind}/><span>{badgeNames[kind]}</span>
          <input type="checkbox" checked={selected.includes(kind)} disabled={busy}
            onChange={e=>select(e.target.checked ? [...selected,kind] : selected.filter(item=>item!==kind))}/>
        </label>)}
      </div>
      {(visible.length>0 || staffRole(self.role)) && <>
        <span className="ef-caption">Beside your name</span><BadgeStrip role={self.role} displayed={visible}/>
      </>}
      <Button disabled={busy || checking || !dirty} onClick={() => send({operation:"selectBadges",
        revision:self.badgeRevision,badges:visible})}>Save display choice</Button>
      {feedback}
    </> : !staffRole(self.role) && <p>You have no badges to display.</p>}
  </article>;
}

function Profile() {
  const {self,account,staff} = useContext(Access);
  return <>
    <div className="ef-community-heading"><h2 className="ef-heading">Notices &amp; badges</h2>
      <Button onClick={account.reload}>Refresh account</Button></div>
    {staffRole(self.role) && !staff && <p className="ef-panel ef-com-case">To open Staff, sign out of erafield. If you haven't paired an authenticator, choose Set up authenticator in the desktop sign-in window. Then sign in with your email, password and a fresh code.</p>}
    <div className="ef-com-columns">
      <div className="ef-com-list">
        <Title>Your account ID</Title><Detail>{self.accountId}</Detail>
        <BadgeChoice key={self.accountId+"-"+self.badgeRevision}/>
        {self.sanctions.length === 0 && self.notices.some(entry => ["restrict_publishing","ban"].includes(entry.action)) &&
          <p>To check for an eligible account appeal, sign in with a password or authenticator code and return within five minutes.</p>}
        {self.notices.filter(entry => !self.sanctions.some(item => item.eventId === entry.eventId)).map(entry => <article key={entry.eventId} className="ef-panel ef-com-case">
          <Title>{noticeNames[entry.action] || "Account notice"}</Title>
          <span className="ef-caption">{day(entry.recordedAt)}</span><Detail>{entry.reason}</Detail>
          {entry.until && <p>Until {day(entry.until)}</p>}
        </article>)}
        {self.sanctions.filter(item => item.current || item.appealId || !self.sanctions.some(other =>
          other.eventId === item.eventId && (other.current || other.appealId))).map(item => <Case key={item.eventId+"/"+item.revision}
          item={{...item, recordedAt:self.notices.find(entry => entry.eventId === item.eventId)?.recordedAt}} operation="sanctions" done={account.reload}/>)}
      </div>
      <section><Title>Publication decisions</Title><CaseList operation="notices"/></section>
    </div>
  </>;
}

export function CommunityDesk({section,onBack}) {
  const access = useContext(Access);
  return <section key={access?.scope.identity} hidden={access?.concealed} aria-busy={access?.account.busy} className="ef-com-desk">
    {access?.self && (section==="profile" || access.staff)
      ? section === "profile" ? <Profile/> : <Staff/>
      : <><ReadState read={access?.account || {}}/>
          {!access?.account.busy && <p>Account access is unavailable.</p>}
          <Button onClick={onBack}>Back to Community</Button></>}
  </section>;
}
