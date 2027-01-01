import {useEffect, useLayoutEffect, useRef, useState} from "react";
import {CommunityBadge, Insignia} from "./ErafieldCommunityBadges.jsx";
import {badgeCrop, openBadgeImage, renderBadgeImage} from "./erafieldBadgeArtwork.js";
import "./erafieldBadgeManager.css";

const Button = props => <button type="button" className="ef-button" {...props}/>;
const Text = ({children}) => <bdi data-no-translate="">{children}</bdi>;
const emptyCrop = {x:.5, y:.5, zoom:1};
const singleLine = text => !/[\p{Cc}\p{Cs}\ufffd\u202a-\u202e\u2066-\u2069]/u.test(text);
const labels = {
  create:"Create badge", edit:"Save changes", retire:"Retire badge", restore:"Restore badge",
  delete:"Delete badge", award:"Award badge", revoke:"Revoke badge"
};
const past = {
  create:"Badge created", edit:"Badge updated", retire:"Badge retired", restore:"Badge restored",
  delete:"Badge deleted", award:"Badge awarded", revoke:"Badge revoked"
};
const badgeAction = (item, action) => ({
  operation:"badgeManage", action, badge:item?.key ?? null, revision:item?.revision ?? "0"
});

function Header({title, subtitle, children}) {
  return <div className="ef-bm-line">
    <div><h4 className="ef-section-title">{title}</h4>
      {subtitle && <p className="ef-bm-hint">{subtitle}</p>}
    </div>
    {children && <div className="ef-bm-actions">{children}</div>}
  </div>;
}

function BadgePreview({item, image, username, live}) {
  return <div className="ef-bm-preview">
    <div className="ef-bm-emblem">{(image || !item.fresh)
      ? <Insignia kind={item.key} definition={item} image={image}/> : <span aria-hidden="true">+</span>}</div>
    <div className="ef-bm-stack">
      <strong className="ef-caption">{live ? "Live preview" : "Preview"}</strong>
      <div className="ef-bm-actions"><strong><Text>{username || "Player"}</Text></strong>
        {(image || !item.fresh) && <CommunityBadge kind={item.key} definition={item} image={image}/>}</div>
      {item.description && <p className="ef-bm-hint"><Text>{item.description}</Text></p>}
    </div>
  </div>;
}

// All mutations use the Staff desk's account-scoped retry ledger. Display the
// exact target(s), then collect a reason before submitting a single write.
function Review({payload, useWrite, onDone, back, children}) {
  const [reason, setReason] = useState("");
  const write = useWrite(() => onDone(payload.action));
  const blocked = write.busy || write.checking || !reason.trim() || !singleLine(reason);
  const review = useRef(null);
  useEffect(() => {review.current?.focus();}, []);
  return <section className="ef-bm-card ef-bm-review" aria-label="Review badge change" tabIndex={-1} ref={review}>
    <Header title={labels[payload.action]}/>
    {children}
    <label>Reason for the change
      <textarea className="ef-community-input" rows={3} value={reason} maxLength={500}
        disabled={write.busy} required onChange={e => setReason(e.target.value)}/>
      {!singleLine(reason) && <span role="alert">Use one line of plain text.</span>}
    </label>
    {write.feedback}
    <div className="ef-bm-actions">
      <Button data-variant={["delete","revoke"].includes(payload.action) ? "danger" : "primary"}
        disabled={blocked} onClick={() => write.send({...payload, reason:reason.trim()})}>
        Confirm
      </Button>
      <Button disabled={write.busy} onClick={back}>Back</Button>
    </div>
  </section>;
}

function Artwork({source, crop, setCrop, choose, processing, keepOriginal}) {
  const drag = useRef(null);
  const input = useRef(null);
  const frame = source && badgeCrop(source, crop);
  const clamp = value => Math.max(0, Math.min(1, value));
  function start(e) {
    if (e.button !== 0 || !e.isPrimary) return;
    drag.current = {id:e.pointerId, x:e.clientX, y:e.clientY, crop};
    e.currentTarget.setPointerCapture(e.pointerId);
  }
  function pan(e) {
    const from = drag.current;
    if (e.pointerId !== from?.id) return;
    const scale = frame.size / e.currentTarget.getBoundingClientRect().width;
    setCrop({...from.crop,
      x:frame.dx ? clamp(from.crop.x - (e.clientX - from.x) * scale / frame.dx) : .5,
      y:frame.dy ? clamp(from.crop.y - (e.clientY - from.y) * scale / frame.dy) : .5});
  }
  // Draw the same square as the final PNG. Drag is optional, all adjustments
  // are available through keyboard-operable range inputs.
  return <div className="ef-bm-stack">
    <div className="ef-bm-line">
      <div><strong>Artwork</strong><p className="ef-bm-hint">PNG, JPEG or WebP up to 5 MB. Saved at 64 × 64 pixels.</p></div>
      <input type="file" accept="image/png,image/jpeg,image/webp" hidden ref={input}
        onChange={e => {const file = e.target.files[0]; e.target.value = ""; if (file) choose(file);}}/>
      <Button onClick={() => input.current.click()} disabled={processing}>{source ? "Replace image" : "Choose image"}</Button>
    </div>
    {processing && <p role="status">Reading image…</p>}
    {source && <div className="ef-bm-crop">
      <canvas width={240} height={240} aria-label="Drag to reposition the image or use the controls"
        onPointerDown={start} onPointerMove={pan} onLostPointerCapture={() => {drag.current = null;}}
        ref={canvas => {
          if (!canvas) return;
          const ctx = canvas.getContext("2d");
          ctx.clearRect(0, 0, canvas.width, canvas.height);
          ctx.drawImage(source, frame.sx, frame.sy, frame.size, frame.size, 0, 0, canvas.width, canvas.height);
        }}/>
      <div className="ef-bm-stack">
        <label>Zoom
          <input type="range" min="1" max="5" step=".01" value={crop.zoom}
            onChange={e => setCrop({...crop, zoom:Number(e.target.value)})}/>
        </label>
        <label>Horizontal position
          <input type="range" min="0" max="1" step=".001" value={crop.x} disabled={!frame.dx}
            onChange={e => setCrop({...crop, x:Number(e.target.value)})}/>
        </label>
        <label>Vertical position
          <input type="range" min="0" max="1" step=".001" value={crop.y} disabled={!frame.dy}
            onChange={e => setCrop({...crop, y:Number(e.target.value)})}/>
        </label>
        <div className="ef-bm-actions">
          <Button onClick={() => setCrop(emptyCrop)}>Reset crop</Button>
          <Button onClick={() => choose(null)}>{keepOriginal ? "Keep original" : "Clear image"}</Button>
        </div>
      </div>
    </div>}
  </div>;
}

function Editor({item, items, self, useWrite, onDone, back}) {
  const [name, setName] = useState(item?.name ?? "");
  const [description, setDescription] = useState(item?.description ?? "");
  const [color, setColor] = useState(item?.color ?? "#e6bb6d");
  const [priority, setPriority] = useState(item?.priority ?? 0);
  const [source, setSource] = useState(null);
  const [crop, setCrop] = useState(emptyCrop);
  const [image, setImage] = useState(null);
  const [error, setError] = useState("");
  const [processing, setProcessing] = useState(false);
  const [review, setReview] = useState(false);
  const request = useRef(0);
  useEffect(() => () => {request.current++;}, []);
  useEffect(() => () => source?.close(), [source]);
  useLayoutEffect(() => {
    if (!source) return;
    try {
      setImage(renderBadgeImage(source, crop));
      setError("");
    } catch (e) {
      setImage(null);
      setError(e.message === "transparent" ? "The crop is transparent. Choose a visible area."
        : "This crop is too detailed. Try another image or zoom in.");
    }
  }, [source, crop]);
  async function choose(file) {
    const id = ++request.current;
    setProcessing(Boolean(file));
    setError("");
    setSource(null);
    setImage(null);
    setCrop(emptyCrop);
    if (!file) return;
    try {
      const bitmap = await openBadgeImage(file);
      if (request.current !== id) bitmap.close();
      else setSource(bitmap);
    } catch (e) {
      if (request.current === id) setError(e.message === "dimensions"
        ? "Choose an image up to 16 megapixels." : "Choose a valid PNG, JPEG or WebP up to 5 MB.");
    } finally {
      if (request.current === id) setProcessing(false);
    }
  }
  const fields = {name:name.trim(), description:description.trim(), color, priority:Number(priority), image};
  const duplicate = items.some(b => b.key !== item?.key && b.name.toLowerCase() === fields.name.toLowerCase());
  const reserved = /^(moderator|administrator)$/i.test(fields.name.normalize("NFKC").replace(/\s/g, ""));
  const valid = !duplicate && !reserved && singleLine(name) && singleLine(description)
    && [...fields.name].length >= 3 && priority !== "" && Number.isInteger(fields.priority)
    && fields.priority >= 0 && fields.priority <= 999 && !processing && !error && (item || image);
  const preview = <BadgePreview item={{...(item ?? {key:"custom_" + "0".repeat(32), fresh:true}),
    ...fields, name:fields.name || "Badge name"}} username={self.username} image={image} live={!review}/>;
  if (review) return <Review payload={{...badgeAction(item, item ? "edit" : "create"), ...fields}}
    useWrite={useWrite} onDone={onDone} back={() => setReview(false)}>
    {preview}
    <p>Priority <Text>{fields.priority}</Text> · <Text>{color}</Text></p>
    {item && <p>Changes apply to everyone who holds this badge.</p>}
  </Review>;
  return <div className="ef-bm-stack">
    <Header title={item ? "Edit badge" : "Create badge"} subtitle="Badges recognise players. They grant no staff permissions."/>
    <div className="ef-bm-editor">
      <div className="ef-bm-card">
        <label>Badge name
          <input className="ef-community-input" value={name} maxLength={40} minLength={3}
            required placeholder="3–40 characters" onChange={e => setName(e.target.value)}/>
          {duplicate && <span role="alert">This badge name is already in use.</span>}
          {reserved && <span role="alert">This name is reserved for a staff role.</span>}
          {!singleLine(name) && <span role="alert">Use one line of plain text.</span>}
        </label>
        <label>Description
          <textarea className="ef-community-input" rows={3} value={description} maxLength={240}
            placeholder="What does this badge recognise?" onChange={e => setDescription(e.target.value)}/>
          {!singleLine(description) && <span role="alert">Use one line of plain text.</span>}
        </label>
        <div className="ef-bm-actions">
          <label>Colour
            <input type="color" value={color} onChange={e => setColor(e.target.value)}/>
          </label>
          <label>Priority
            <input className="ef-community-input" type="number" min={0} max={999} step={1} value={priority}
              onChange={e => setPriority(e.target.value)}/>
          </label>
        </div>
        <p className="ef-bm-hint">Higher numbers appear first. Use a value from 0 to 999.</p>
      </div>
      <div className="ef-bm-card">
        {preview}
        <Artwork {...{source, crop, setCrop, choose, processing}} keepOriginal={!!item}/>
        {error && <div className="ef-bm-actions">
          <p role="alert">{error}</p>
          {!!item && !source && <Button onClick={() => choose(null)}>Keep original</Button>}
        </div>}
      </div>
    </div>
    <div className="ef-bm-actions">
      <Button data-variant="primary" disabled={!valid} onClick={() => setReview(true)}>Review changes</Button>
      <Button onClick={back}>Cancel</Button>
    </div>
  </div>;
}

function PageButtons({pages, next, turn, busy}) {
  if (!pages.length && !next) return null;
  return <nav className="ef-bm-actions" aria-label="Badge pages">
    <Button disabled={!pages.length || busy} onClick={() => turn(pages.slice(0, -1))}>Previous</Button>
    <span>Page {pages.length + 1}</span>
    <Button disabled={!next || busy} onClick={() => turn([...pages, next])}>Next</Button>
  </nav>;
}

function History({call, item, useRead, ReadState}) {
  const [pages, turn] = useState([]);
  const read = useRead(call, {operation:"badgeHistory", badge:item.key, afterId:pages.at(-1) ?? null});
  return <div className="ef-bm-stack">
    <Header title="Badge history">
      <Button disabled={read.busy} onClick={read.reload}>Refresh history</Button>
    </Header>
    <ReadState read={read}/>
    {read.value && (!read.value.items.length ? <p>No changes recorded.</p>
      : <ol className="ef-bm-list">
        {read.value.items.map(row => <li key={row.eventId} className="ef-bm-record">
          <div className="ef-bm-line">
            <strong>{past[row.action]} {row.accountId && <>· <Text>{row.username || row.accountId}</Text></>}</strong>
            <time dateTime={row.createdAt}>{new Date(row.createdAt).toLocaleString()}</time>
          </div>
          <p className="ef-bm-hint">By <Text>{row.actorUsername || row.actorId || "System"}</Text></p>
          {row.reason && <p><Text>{row.reason}</Text></p>}
        </li>)}
      </ol>)}
    <PageButtons pages={pages} next={read.value?.next} busy={read.busy} turn={turn}/>
  </div>;
}

function Accounts({call, self, item, award, useRead, ReadState, review}) {
  const [draft, setDraft] = useState("");
  const [query, setQuery] = useState("");
  const [pages, turn] = useState([]);
  const [selected, setSelected] = useState([]);
  const value = draft.trim().toLowerCase();
  const valid = /^[a-z0-9_]{0,24}$/.test(value) ||
    (/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(value) && /[1-9a-f]/.test(value));
  const read = useRead(call, {
    ...(award ? {operation:"directory", badgeCatalog:true} : {operation:"badgeHolders", badge:item.key}),
    query, after:pages.at(-1) ?? null
  });
  const action = award ? "award" : "revoke";
  const chosen = row => selected.some(other => other.accountId === row.accountId);
  const restriction = row => {
    if (row.accountId === self.accountId) return "Your account";
    if (award && row.badges.includes(item.key)) return "Already holds badge";
    if (row.status !== "active") return row.status === "banned" ? "Banned" : "Unavailable";
    return "";
  };
  const rows = read.value?.items;
  const eligible = rows?.filter(row => !restriction(row)) ?? [];
  const all = eligible.length > 0 && eligible.every(chosen);
  const without = row => selected.filter(other => other.accountId !== row.accountId);
  function search(next) {
    if (query === next && !pages.length) read.reload();
    setQuery(next);
    turn([]);
  }
  return <div className="ef-bm-stack">
    <form className="ef-bm-line" role="search" onSubmit={e => {e.preventDefault(); if (valid) search(value);}}>
      <div className="ef-bm-actions">
        <input type="search" className="ef-community-input" value={draft} maxLength={36}
          aria-label="Username or account ID" placeholder="Username or account ID" autoComplete="off" spellCheck={false}
          onChange={e => {setDraft(e.target.value); if (!e.target.value && query) search("");}}/>
        <Button type="submit" disabled={!valid || read.busy}>{award ? "Find players" : "Find holders"}</Button>
        <Button disabled={read.busy} onClick={read.reload}>Refresh list</Button>
      </div>
      <span className="ef-bm-hint">Select up to 25 accounts.</span>
    </form>
    {!valid && <p role="alert">Enter a username, part of a username or a complete account ID.</p>}
    {!!selected.length && <div className="ef-bm-card">
      <div className="ef-bm-line">
        <strong>{selected.length} selected</strong>
        <div className="ef-bm-actions">
          <Button onClick={() => setSelected([])}>Clear selection</Button>
          <Button data-variant="primary" onClick={() => review({action, selected})}>
            {award ? "Review awards" : "Review revocations"}
          </Button>
        </div>
      </div>
      <div className="ef-bm-actions">
        {selected.map(row => <Button key={row.accountId} onClick={() => setSelected(without(row))}>
          <Text>{row.username || row.accountId}</Text> ×
        </Button>)}
      </div>
    </div>}
    <ReadState read={read}/>
    {rows && (!rows.length
      ? <p>{query ? "No accounts match your search." : award ? "No accounts found." : "Nobody holds this badge yet."}</p>
      : <div className="ef-bm-list">
        <div className="ef-bm-line ef-bm-record">
          <label className="ef-bm-select">
            <input type="checkbox" checked={all} disabled={!eligible.length || (!all && selected.length === 25)}
              onChange={() => setSelected(all
                ? selected.filter(row => !eligible.some(other => other.accountId === row.accountId))
                : [...selected, ...eligible.filter(row => !chosen(row))].slice(0, 25))}/>
            Select page
          </label>
          <span className="ef-bm-hint">Account ID</span>
        </div>
        {rows.map(row => <label key={row.accountId} className="ef-bm-who">
          <input type="checkbox" checked={chosen(row)}
            disabled={!!restriction(row) || (!chosen(row) && selected.length === 25)}
            onChange={() => setSelected(chosen(row) ? without(row) : [...selected, row])}/>
          <strong><Text>{row.username || "Unknown"}</Text></strong>
          <span className="ef-bm-hint">{restriction(row)}</span>
          <span className="ef-bm-hint"><Text>{row.accountId}</Text></span>
        </label>)}
      </div>)}
    <PageButtons pages={pages} next={read.value?.next} busy={read.busy} turn={turn}/>
  </div>;
}

function Details(props) {
  const {item, self, useWrite, onDone, back, edit} = props;
  const [section, setSection] = useState("holders");
  const [decision, review] = useState(null);
  const custom = item.key.startsWith("custom_");
  const tab = (id, label) => <Button aria-pressed={section === id} onClick={() => setSection(id)}>{label}</Button>;
  const action = decision?.action;
  const people = decision?.selected;
  const pending = action && <Review useWrite={useWrite} onDone={onDone} back={() => review(null)}
    payload={people ? {operation:"badgeBatch", badge:item.key, revision:item.revision, action,
      accountIds:people.map(row => row.accountId)} : badgeAction(item, action)}>
    <BadgePreview item={item} username={self.username}/>
    {people && <>
      <strong>{people.length} selected</strong>
      <ul className="ef-bm-list">
        {people.map(row => <li key={row.accountId} className="ef-bm-line ef-bm-record">
          <strong><Text>{row.username}</Text></strong><span className="ef-bm-hint"><Text>{row.accountId}</Text></span>
        </li>)}
      </ul>
    </>}
    {action === "retire" && <p>Stop new awards. Existing holders can still display this badge until you revoke it.</p>}
    {action === "restore" && <p>Make this badge available again, including to existing holders.</p>}
    {action === "delete" && <p className="ef-bm-danger">
      Permanently delete this badge and remove it from all holders ({item.holders}). This cannot be undone.
    </p>}
  </Review>;
  return <>
    {pending}
    <div className="ef-bm-stack" hidden={!!decision}>
      <div className="ef-bm-actions">
        <Button onClick={back}>All badges</Button>
        <Button onClick={edit}>Edit badge</Button>
        <Button onClick={() => review({action:item.retired ? "restore" : "retire"})}>
          {item.retired ? "Restore badge" : "Retire badge"}
        </Button>
        {custom && item.retired && <Button data-variant="danger" onClick={() => review({action:"delete"})}>Delete badge</Button>}
      </div>
      <div className="ef-bm-card">
        <Header title={<Text>{item.name}</Text>} subtitle={<>{item.retired ? "Retired" : "Active"} · Priority {item.priority}</>}/>
        <BadgePreview item={item} username={self.username}/>
      </div>
      <div className="ef-bm-actions">
        {tab("holders", <>Holders ({item.holders})</>)}
        {!item.retired && tab("award", "Award badge")}
        {tab("history", "History")}
      </div>
      {section === "history" ? <History {...props}/>
        : <Accounts key={section} {...props} award={section === "award"} review={review}/>}
    </div>
  </>;
}

function Catalogue({items, refresh, open, create, filter, setFilter}) {
  const query = filter.trim().toLowerCase();
  const visible = items.filter(item => item.name.toLowerCase().includes(query));
  return <div className="ef-bm-stack">
    <Header title="Badge catalogue" subtitle="Staff badges follow account roles and cannot be awarded here.">
      <Button onClick={refresh}>Refresh list</Button>
      <Button data-variant="primary" disabled={items.length >= 32} onClick={create}>Create badge</Button>
    </Header>
    {items.length >= 32 && <p role="status">All 32 badge slots are in use. Delete a retired custom badge to make room.</p>}
    <div className="ef-bm-line">
      <input type="search" className="ef-community-input" placeholder="Search badges" aria-label="Search badges"
        value={filter} maxLength={40} onChange={e => setFilter(e.target.value)}/>
      <span className="ef-bm-hint">{items.filter(b => !b.retired).length} active · {items.filter(b => b.retired).length} retired</span>
    </div>
    {visible.length ? <ul className="ef-bm-list">
      {visible.map(item => <li className="ef-bm-badge" key={item.key}>
        <div className="ef-bm-emblem"><Insignia kind={item.key} definition={item}/></div>
        <div>
          <CommunityBadge kind={item.key} definition={item}/>
          {item.description && <p className="ef-bm-hint"><Text>{item.description}</Text></p>}
        </div>
        <div><strong>{item.holders}</strong> {item.holders === 1 ? "holder" : "holders"}</div>
        <span className="ef-bm-hint">Priority {item.priority}</span>
        <span className={item.retired ? "ef-bm-hint" : "ef-bm-active"}>{item.retired ? "Retired" : "Active"}</span>
        <Button aria-label={"Manage " + item.name} onClick={() => open(item.key)}>Manage</Button>
      </li>)}
    </ul> : <p>{query ? "No badges match your search." : "No badges yet."}</p>}
  </div>;
}

function Manager(props) {
  const {call, useRead, ReadState, onChanged} = props;
  const catalog = useRead(call, {operation:"badgeCatalog", manage:true});
  const [route, setRoute] = useState({page:"catalogue"});
  const [filter, setFilter] = useState("");
  const [notice, setNotice] = useState("");
  const item = catalog.value?.items.find(entry => entry.key === route.key);
  function go(page, key) {
    setRoute({page, key});
    setNotice("");
  }
  function onDone(action) {
    if (action === "create") setFilter("");
    if (action === "create" || action === "delete") go("catalogue");
    else go("manage", route.key);
    setNotice(past[action]);
    catalog.reload();
    onChanged();
  }
  const back = () => go("catalogue");
  return <section className="ef-bm" aria-label="Badge management">
    {notice && <p role="status">{notice}</p>}
    <ReadState read={catalog}/>
    {catalog.value && (route.page === "create" || (item && route.page === "edit")
      ? <Editor {...props} items={catalog.value.items} item={item} onDone={onDone} back={item ? () => go("manage", item.key) : back}/>
      : item ? <Details {...props} item={item} back={back} edit={() => go("edit", item.key)} onDone={onDone}/>
        : <Catalogue items={catalog.value.items} refresh={catalog.reload} open={key => go("manage", key)}
          create={() => go("create")} filter={filter} setFilter={setFilter}/>)}
  </section>;
}

export function ErafieldBadgeManager(props) {
  return props.self?.role === "administrator" ? <Manager key={props.self.accountId} {...props}/> : null;
}
