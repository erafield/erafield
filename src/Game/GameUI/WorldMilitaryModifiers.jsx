/*! erafield | Campaign military modifier editor. AGPL-3.0-or-later (see LICENSE). */
import React, { useEffect, useMemo, useRef, useState } from "react";
import { combinedMilitaryEffects, previewMilitaryModifier } from "../../runtime/adminMilitaryModifiers.js";
import { MILITARY_EFFECTS, MILITARY_RATINGS, militaryCalendar } from "../../runtime/militaryModifiers.js";
import { addGameDays, compareGameDates, diffGameDays, formatGameDateReadable } from "../../runtime/gameDates.js";
import { newModifier } from "./designerModifierDraft.js";
import { ModifierIcon, ICON_LABELS, EFFECT_LABELS, effectFactorText, effectUnit, effectText } from "./MilitaryModifierLabels.jsx";
import AtlasIcon from "./AtlasIcon.jsx";
import "./worldMilitaryModifiers.css";

const direct = MILITARY_EFFECTS.filter(key => !MILITARY_RATINGS.includes(key));
const dateLabel = day => formatGameDateReadable(day, "D MMM YYYY");
const harmful = (key, value) => key === "supplyUse" ? value > 0 : value < 0;
const display = (key, raw) => {
  const value = Number(raw);
  if (!Number.isSafeInteger(value)) return "—";
  return (value > 0 ? "+" : "") + value.toLocaleString() + (effectUnit(key) === "%" ? "%" : " pts");
};

export function ModifierPennant({ icon }) {
  return <span className="ef-wmm-pennant" data-badge={icon} aria-hidden="true">
    <svg viewBox="0 0 40 46">
      <path d="M3 2H37V35L20 44L3 35Z" fill="var(--ef-wmm-banner)" stroke="currentColor" />
      <path d="M7 5V32L20 39L33 32V5" fill="none" stroke="currentColor" opacity=".55" />
      <path d="M1 1H39V4H1ZM17 32L20 30L23 32L20 34Z" fill="currentColor" />
    </svg>
    <ModifierIcon icon={icon} />
  </span>;
}

function EffectIcon({ field }) {
  if (field === "speed") return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
    <path d="M2 18a10 10 0 0 1 20 0ZM12 18l7-13M5 10l2 2m4-4v3" />
  </svg>;
  const icons = { attack: "swords", defence: "shield", quality: "medal", supplyUse: "supply", deliveries: "supply" };
  return <ModifierIcon icon={icons[field] || "star"} />;
}

function Card({ item, selected, draft, choose }) {
  return <button type="button" className="ef-wmm-card" aria-pressed={selected} onClick={choose}>
    <ModifierPennant icon={item.icon} />
    <span>
      <strong data-no-translate>{item.name || "New modifier"}</strong>
      {Object.entries(item.effects).map(([field, amount]) =>
        <b key={field} data-harm={harmful(field, amount)}>{EFFECT_LABELS[field]} <span data-no-translate>{display(field, amount)}</span></b>)}
      <small>{draft && item.fixed ? <>{item.durationDays} days from today</>
        : item.until ? <>Ends <time dateTime={item.until}>{formatGameDateReadable(item.until)}</time></> : "No expiry"}</small>
    </span>
    <AtlasIcon name="chevron" />
  </button>;
}

function Summary({ world, owner, game, active, countryName, navigate }) {
  const totals = useMemo(() => {
    const baseline = { ...world, warSettings: { ...world.warSettings, militaryModifiers: [] } };
    return combinedMilitaryEffects(baseline, world, game, owner, active.flatMap(row => Object.keys(row.effects)));
  }, [world, game, owner, active]);
  const effects = militaryCalendar(world, game.startDate).effects(owner, game.gameDate);
  return <section className="ef-wmm-summary">
    <h3>Combined effects</h3>
    <p><span data-no-translate>{countryName}</span> · {formatGameDateReadable(game.gameDate)}</p>
    {!active.length && <p>No active modifiers. Add one to change this country’s ratings, combat or logistics.</p>}
    {totals.map(({ key, label, before, after }) => key === "power" ?
      <div className="ef-wmm-score" key={key}><strong>{label}</strong><b data-no-translate>{after}</b></div> :
      <div className="ef-wmm-stat" key={key}>
        <strong>{label}</strong>
        <b data-harm={harmful(key, effects[key])} data-no-translate>
          {MILITARY_RATINGS.includes(key) ? <>{before} → {after}</> : <>{display(key, effects[key] ?? 0)} ({after})</>}
        </b>
        <small data-no-translate>{active.filter(item => item.effects[key]).map(row => row.name).join(" · ")}</small>
      </div>)}
    <p>Troop quality, technology and service ratings can change military potential. Direct effects change combat, movement and logistics without raising the score.</p>
    <button type="button" onClick={() => navigate("ratings")}><AtlasIcon name="stats" /> National ratings</button>
  </section>;
}

function SpeedTimeline({ world, game, owner }) {
  const calendar = militaryCalendar(world, game.startDate);
  const sources = calendar.active(owner, game.gameDate).filter(item => item.effects.speed && item.until);
  const dates = [...new Set(sources.map(item => item.until))].sort(compareGameDates);
  if (!dates.length) return null;
  return <div className="ef-wmm-timeline">
    <h4>Unit speed over time</h4>
    {dates.map(day => <div key={day}>
      <time dateTime={day}>{formatGameDateReadable(day, "D MMM")}</time>
      <span>{sources.filter(item => item.until === day).map(item => item.name).join(" · ")} ends</span>
      <b data-no-translate>{effectFactorText(calendar.effects(owner, day).speed ?? 0)}</b>
    </div>)}
  </div>;
}

function Dialog({ title, children, close }) {
  const ref = useRef(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return <dialog ref={ref} aria-label={title} onCancel={close} onKeyDown={event => event.stopPropagation()}>
    <header><h3>{title}</h3><button type="button" aria-label="Close" onClick={close}><AtlasIcon name="close" /></button></header>
    {children}
  </dialog>;
}

function Picker({ values, submit, close }) {
  const [picked, setPicked] = useState(Object.keys(values));
  const toggle = key => setPicked(chosen => chosen.includes(key) ? chosen.filter(k => k !== key) : [...chosen, key]);
  const group = (title, items) => <section>
    <h4>{title}</h4>
    {items.map(key => <button key={key} type="button" aria-pressed={picked.includes(key)} onClick={() => toggle(key)}>
      {EFFECT_LABELS[key]}{picked.includes(key) ? <AtlasIcon name="check" /> : <small>{effectUnit(key)}</small>}
    </button>)}
  </section>;
  return <Dialog title="Choose an effect" close={close}>
    <div className="ef-wmm-pick">{group("Rating points", MILITARY_RATINGS)}{group("Direct effects", direct)}</div>
    <p>Ratings stay between 0 and 100. Percentage bonuses can exceed 100%.</p>
    <footer><span>{picked.length} effects selected</span>
      <button type="button" className="ef-wmm-primary" disabled={!picked.length} onClick={() => {
        submit(Object.fromEntries(picked.map(key => [key, values[key] ?? (MILITARY_RATINGS.includes(key) ? 5 : 10)])));
        close();
      }}>Done</button>
    </footer>
  </Dialog>;
}

function Amount({ value, unit, label, set, signed = true }) {
  const number = Number(value);
  const step = delta => {
    const next = number + delta;
    if (Number.isSafeInteger(next) && (signed || next >= 1)) set(next);
  };
  return <div className="ef-wmm-amount">
    {signed && number > 0 && <span aria-hidden="true">+</span>}
    <input type="number" step={1} min={signed ? undefined : 1} aria-label={label} value={value}
      onChange={event => set(event.target.value)} />
    <small>{unit}</small>
    <span>
      <button type="button" tabIndex={-1} aria-label={"Increase " + label} onClick={() => step(1)}><AtlasIcon name="up" /></button>
      <button type="button" tabIndex={-1} aria-label={"Decrease " + label} onClick={() => step(-1)}><AtlasIcon name="down" /></button>
    </span>
  </div>;
}

function EffectEditor({ effects, update, pick }) {
  const change = (key, next, value) => {
    const entries = Object.entries(effects).flatMap(([field, amount]) =>
      key !== field ? [[field, amount]] : next ? [[next, value]] : []);
    update({ effects: Object.fromEntries(entries) });
  };
  return <>
    <header className="ef-wmm-effect-heading">
      <h3>Effects</h3>
      <button type="button" onClick={pick}><span aria-hidden="true">＋</span> Add effect</button>
    </header>
    {Object.entries(effects).map(([key, value]) => <div className="ef-wmm-effect" key={key}>
      <div className="ef-wmm-choice">
        <EffectIcon field={key} />
        <select aria-label="Military effect" value={key} onChange={event => change(key, event.target.value, value)}>
          {MILITARY_EFFECTS.map(field => <option key={field} value={field}
            disabled={key !== field && Object.hasOwn(effects, field)}>{EFFECT_LABELS[field]}</option>)}
        </select>
      </div>
      <Amount label={EFFECT_LABELS[key]} value={value} unit={effectUnit(key)} set={amount => change(key, key, amount)} />
      <button type="button" aria-label={"Remove " + EFFECT_LABELS[key]} onClick={() => change(key, null)}>
        <AtlasIcon name="close" />
      </button>
    </div>)}
  </>;
}

function Preview({ plan, active, draft, owner, game }) {
  const others = active.filter(row => row.effects.speed && row.id !== draft.id);
  const speed = militaryCalendar(plan.world, game.startDate).effects(owner, game.gameDate).speed ?? 0;
  return <div className="ef-wmm-preview" aria-live="polite">
    <div><h4>Combined effects</h4><h4>Now</h4><span /><h4>After edit</h4></div>
    {plan.totals.filter(row => row.key !== "power" || row.before !== row.after).map(({ label, key, before, after }) =>
      <div key={key}>
        <strong><EffectIcon field={key} /> {label}</strong><span data-no-translate>{before}</span>
        <span aria-hidden="true">→</span><b data-no-translate>{after}</b>
      </div>)}
    {draft.effects.speed && others.length > 0
      ? <p>{others.map(row => row.name).join(" · ")} still applies. Combined unit speed {effectText("speed", speed)}.</p>
      : <p>Rating changes apply while active. Direct effects leave military potential unchanged.</p>}
  </div>;
}

function Editor({ draft, patch, dirty, plan, game, owner, active, pick, remove }) {
  const end = draft.fixed && Number(draft.durationDays) > 0 && addGameDays(game.gameDate, Number(draft.durationDays));
  return <section className="ef-wmm-editor">
    <header>
      <h3>{draft.instance ? "Edit modifier" : "New modifier"}</h3>
      {draft.instance ? <button type="button" className="ef-wmm-danger" onClick={remove}>Remove</button>
        : <small><AtlasIcon name="calendar" /> Starts {dateLabel(game.gameDate)}</small>}
    </header>
    <div className="ef-wmm-name">
      <label>Name
        <input type="text" value={draft.name} maxLength={80} onChange={event => patch({ name: event.target.value })} />
      </label>
      <label>Icon
        <span className="ef-wmm-choice">
          <ModifierIcon icon={draft.icon} />
          <select value={draft.icon} title={ICON_LABELS[draft.icon]} onChange={event => patch({ icon: event.target.value })}>
            {Object.entries(ICON_LABELS).map(([field, label]) => <option key={field} value={field}>{label}</option>)}
          </select>
        </span>
      </label>
    </div>
    <div className="ef-wmm-duration">
      <label>Duration
        <select value={draft.fixed ? "fixed" : "permanent"}
          onChange={event => patch({ fixed: event.target.value === "fixed" })}>
          <option value="permanent">Permanent</option><option value="fixed">Fixed duration</option>
        </select>
      </label>
      {draft.fixed ? <>
        <Amount label="Duration in days" value={draft.durationDays} unit="days" signed={false}
          set={durationDays => patch({ durationDays })} />
        {end && <small>Ends {formatGameDateReadable(end)}</small>}
      </> : <small>Stays active until removed.</small>}
    </div>
    <EffectEditor effects={draft.effects} update={patch} pick={pick} />
    <details className="ef-wmm-description">
      <summary>{dirty ? "Description and removal project" : <>
        <span>Description <AtlasIcon name="chevron" /></span>
        <span data-no-translate>{draft.description || "None"}</span>
        <span>Removal project <b data-no-translate>{draft.remedy || "None"}</b></span>
      </>}</summary>
      <label>Description
        <textarea maxLength={500} value={draft.description} onChange={event => patch({ description: event.target.value })} />
      </label>
      <label>Removal project
        <textarea maxLength={500} value={draft.remedy} onChange={event => patch({ remedy: event.target.value })} />
      </label>
    </details>
    {plan && <Preview plan={plan} active={active} draft={draft} owner={owner} game={game} />}
  </section>;
}

const fromItem = (item, date) => item ? {
  id: item.id, instance: item.instance, name: item.name, icon: item.icon,
  description: item.description, remedy: item.remedy, effects: item.effects,
  fixed: !!item.durationDays, durationDays: item.until ? diffGameDays(date, item.until) : item.durationDays || 30,
} : null;
const makeChange = draft => ({
  kind: "modifier", op: draft.instance ? "edit" : "add", id: draft.id, instance: draft.instance,
  name: draft.name, icon: draft.icon, description: draft.description, remedy: draft.remedy,
  durationDays: draft.fixed ? Number(draft.durationDays) : 0,
  effects: Object.fromEntries(Object.entries(draft.effects).map(([key, value]) => [key, Number(value)])),
});

export default function WorldMilitaryModifiers({ world, game, owner, countryName, busy, review, setDirty, navigate, initialModifierId }) {
  const date = game.gameDate;
  const active = useMemo(() => militaryCalendar(world, game.startDate).active(owner, date)
    .sort((a, b) => compareGameDates(b.since, a.since)), [world, game.startDate, owner, date]);
  const [draft, setDraft] = useState(() => fromItem(active.find(row => row.id === initialModifierId), date));
  const [pending, setPending] = useState(null);
  const [picker, setPicker] = useState(false);
  const editor = useRef(null);
  const selected = active.find(row => row.instance === draft?.instance);
  const adding = Boolean(draft && !draft.instance);
  const original = fromItem(selected, date);
  const dirty = Boolean(adding || (draft && (draft.fixed !== original?.fixed
    || JSON.stringify(makeChange(draft)) !== JSON.stringify(original && makeChange(original)))));
  useEffect(() => { setDirty(dirty); }, [setDirty, dirty]);
  const { plan, error } = useMemo(() => {
    if (!dirty) return {};
    if (draft.fixed && !(Number(draft.durationDays) >= 1)) return { error: "Enter at least one day." };
    if (!draft.name.trim()) return { error: "Enter a modifier name." };
    try {
      return { plan: previewMilitaryModifier(world, game, owner, makeChange(draft)) };
    } catch (issue) {
      return { error: issue.message };
    }
  }, [dirty, draft, world, owner, game]);
  const patch = fields => setDraft(previous => ({ ...previous, ...fields }));
  const choose = next => {
    if (dirty) return setPending({ next });
    setDraft(next);
  };
  const add = () => choose({ ...newModifier(owner), icon: "swords", effects: { attack: 10 }, fixed: true, durationDays: 30 });
  const remove = () => review({ kind: "modifier", op: "remove", id: draft.id, instance: draft.instance });
  useEffect(() => {
    editor.current?.scrollTo(0, 0);
    if (adding) editor.current?.querySelector("input")?.focus({ preventScroll: true });
  }, [draft?.id, adding]);
  return <div className="ef-wmm">
    <fieldset className="ef-wmm-body" disabled={busy}>
      <div className="ef-wmm-list">
        <header><h3>Active modifiers</h3><span>{active.length}</span></header>
        {active.map(item => <Card key={item.instance} item={item} selected={selected === item}
          choose={() => { if (selected !== item) choose(fromItem(item, date)); }} />)}
        {adding && <><h4>Draft</h4>
          <Card item={draft} draft selected choose={() => editor.current?.querySelector("input")?.focus()} />
        </>}
        <button type="button" className="ef-wmm-add" onClick={add}><span aria-hidden="true">＋</span> Add modifier</button>
        {draft?.effects.speed && plan && <SpeedTimeline world={plan.world} game={game} owner={owner} />}
      </div>
      <div className="ef-wmm-pane" ref={editor}>
        {draft ? <Editor key={draft.id} draft={draft} patch={patch} dirty={dirty} plan={plan} game={game}
          active={active} owner={owner} pick={() => setPicker(true)} remove={remove} />
          : <Summary world={world} owner={owner} game={game} active={active} countryName={countryName} navigate={navigate} />}
      </div>
    </fieldset>
    <footer>
      <span role="status" data-dirty={dirty} data-error={!!error}>
        <AtlasIcon name={dirty ? "actions" : "info"} />
        {error || (dirty ? <>{adding ? "1 new modifier for " : "Editing a modifier for "}<span data-no-translate>{countryName}</span></>
          : draft ? "Changes apply to this campaign only." : "Select a modifier to edit or remove it.")}
      </span>
      {dirty ? <>
        <button type="button" className="ef-wmm-discard" disabled={busy}
          onClick={() => setDraft(fromItem(selected, date))}>Discard</button>
        <button type="button" className="ef-wmm-primary" disabled={busy || !plan}
          onClick={() => review(makeChange(draft))}>Review changes</button>
      </> : <button type="button" disabled={busy} onClick={draft ? () => setDraft(null) : add}>
        {draft ? "View all effects" : "Add modifier"}
      </button>}
    </footer>
    {picker && <Picker values={draft.effects} submit={effects => patch({ effects })} close={() => setPicker(false)} />}
    {pending && <Dialog title="Discard changes?" close={() => setPending(null)}>
      <p>Switching modifiers will discard the current draft.</p>
      <footer>
        <button type="button" onClick={() => setPending(null)}>Keep editing</button>
        <button type="button" className="ef-wmm-danger" onClick={() => {
          setDraft(pending.next);
          setPending(null);
        }}>Discard</button>
      </footer>
    </Dialog>}
  </div>;
}
