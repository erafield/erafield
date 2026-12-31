// An isolated exercise. All inputs live in this component only. uiString
// consults the loaded phrase book without queueing translations or AI tasks.
import React, { useEffect, useRef, useState } from "react";
import { uiString } from "../../../runtime/translator.js";
import { JourneyIcon, useAtlasMotion } from "./FirstJourney.jsx";
import { AtlasSky } from "./AtlasArt.jsx";
import PracticeMap from "./practiceMap.jsx";
import "./practiceTurn.css";

const lessons = [
  {
    name: "The Council", icon: "person", title: "Ask for advice",
    description: "You lead Latvia. Open The Council and ask your chief advisor how to start talks with Estonia.",
    who: "Chief advisor", prompt: "Ask for advice in your own words.",
    example: "What should I ask Estonia about at our first meeting?",
    reply: "Start with an invitation to Riga. Ask Estonia what it would like on the agenda before you make any promises.",
  },
  {
    name: "Diplomacy", icon: "mail", title: "Contact Estonia",
    description: "Open Diplomacy. Start a conversation with Estonia and invite its government to Riga.",
    who: "Estonia", prompt: "Write an invitation to the Estonian government.",
    example: "Would your foreign minister join us in Riga to discuss closer Baltic cooperation?",
    reply: "We would welcome a meeting in Riga. Could you send a draft agenda before we agree on a date?",
  },
  {
    name: "Actions", icon: "pencil", title: "Give an order",
    description: "Open Actions. Tell your government what to do before the meeting. Queued actions take effect when you advance time.",
    who: "Government action", prompt: "Write what you want your government to do.",
    example: "Ask the Foreign Ministry to prepare an agenda for talks with Estonia.",
  },
  {
    name: "Advance time", icon: "play", title: "Advance one week",
    description: "Select Advance time above the map, then choose 1 week. Your queued action goes into the next turn.",
  },
  {
    name: "Events", icon: "guide", title: "See what changed",
    description: "Open Events to read an example of what happened during the week.",
  },
];

function Action({ children, onClick, disabled }) {
  return <button type="button" className="ef-first-cta" disabled={disabled} onClick={onClick}>
    {children}<JourneyIcon name="arrow" />
  </button>;
}

function Exchange({ index, text, onText, sent, onSend, onClose }) {
  const entry = useRef(null);
  const [addressed, setAddressed] = useState(false);
  const lesson = lessons[index];
  const recipient = <>
    {index === 1 ? <i className="ef-journey-ee" /> : <JourneyIcon name={lesson.icon} />}
    {uiString(lesson.who)}
  </>;
  if (index === 1 && !sent && !addressed) return <>
    <p>{uiString("Choose who receives your diplomatic message.")}</p>
    <button className="ef-practice-option" type="button" onClick={() => setAddressed(true)}>
      {recipient}<JourneyIcon name="arrow" />
    </button>
  </>;
  return <>
    <div className="ef-practice-who">{recipient}</div>
    {sent ? <>
      <div className="ef-practice-memo">
        <span className="ef-first-tag">{index === 2 ? uiString("Your action") : uiString("You")}</span>
        <p dir="auto">{text}</p>
      </div>
      {lesson.reply ? <>
        <span className="ef-first-tag">{uiString("Example reply")}</span>
        <p>{uiString(lesson.reply)}</p>
      </> : <p>{uiString("Your order was queued for the week of 1 January.")}</p>}
      <Action onClick={onClose}>{uiString("Back to the map")}</Action>
    </> : <>
      <p>{uiString(lesson.prompt)}</p>
      <div className="ef-practice-memo">
        <span className="ef-first-tag">{uiString("Example")}</span>
        <p>{uiString(lesson.example)}</p>
        <button type="button" onClick={() => { onText(uiString(lesson.example)); entry.current?.focus(); }}>
          <JourneyIcon name="pencil" />{uiString("Use example")}
        </button>
      </div>
      <textarea rows={3} ref={entry} dir="auto" maxLength={360} aria-label={uiString(lesson.prompt)}
        placeholder={uiString(lesson.prompt)} value={text} onChange={event => onText(event.target.value)}
        onKeyDown={event => {
          if (event.key === "Enter" && (event.ctrlKey || event.metaKey) && !event.nativeEvent.isComposing) {
            event.preventDefault();
            if (text.trim()) onSend();
          }
        }} />
      <small>{uiString("Offline practice · Scripted replies")}</small>
      <Action onClick={onSend} disabled={!text.trim()}>
        {index === 2 ? uiString("Queue action") : uiString("Send message")}
      </Action>
    </>}
  </>;
}

export default function PracticeTurn({ onExit, onPlay }) {
  const [step, setStep] = useState(0);
  const [panel, setPanel] = useState(null);
  const [drafts, setDrafts] = useState(["", "", ""]);
  const [hidden, setHidden] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [still] = useAtlasMotion();
  const focus = useRef(null);
  const modal = useRef(null);
  useEffect(() => {
    const node = modal.current;
    if (!node) return undefined;
    if (!node.open) {
      if (node.showModal) node.showModal();
      else node.setAttribute("open", "");
    }
    return () => node.close?.();
  }, []);
  useEffect(() => {
    focus.current?.focus({ preventScroll: true });
    if (focus.current?.parentElement) focus.current.parentElement.scrollTop = 0;
  }, [panel]);
  const leave = () => setPanel("leave");
  const close = () => setPanel(null);
  const tool = i => (
    <button type="button" key={i} aria-pressed={i === panel} disabled={i > step || panel === "leave" || (i === 3 && step === 4)}
      data-next={step === i || undefined} onClick={() => setPanel(i)}>
      <JourneyIcon name={lessons[i].icon} /> {uiString(lessons[i].name)}
      {i < step && <JourneyIcon name="check" />}
    </button>
  );
  const quit = panel === "leave";
  const complete = panel === "complete";
  const showGuide = panel === null;
  const heading = quit ? "Leave the tutorial?" : showGuide ? lessons[step].title : lessons[panel]?.name;
  return (
    <dialog className="ef-practice" ref={modal} data-no-translate aria-label={uiString("Practice turn")}
      onCancel={event => { event.preventDefault(); if (complete) onExit(); else if (showGuide) leave(); else close(); }}>
      {complete ? <>
        <AtlasSky variant="wide" paused={still} />
        <section className="ef-practice-end">
          <div className="ef-first-tag">{uiString("Tutorial complete")}</div>
          <h1 ref={focus} tabIndex={-1}>{uiString("Your first week in office.")}</h1>
          <p>{uiString("You consulted your advisor, wrote to Estonia and queued a government action. In a full campaign, you decide what comes next.")}</p>
          <div>
            <button type="button" onClick={() => {
              setStep(0); setDrafts(["", "", ""]); setHidden(false); setZoom(1); close();
            }}>{uiString("Replay tutorial")}</button>
            <Action onClick={onPlay}>{uiString("Start a campaign")}</Action>
          </div>
          <button type="button" onClick={onExit}>{uiString("Home")}</button>
        </section>
      </> : <>
        <PracticeMap zoom={zoom} />
        <div className="ef-practice-country">
          <i className="ef-journey-lv" />{uiString("Latvia")}
          <span className="ef-first-tag">{uiString("Practice turn")}</span>
          <button type="button" aria-label={uiString("Leave tutorial")} onClick={leave}><JourneyIcon name="close" /></button>
        </div>
        <div className="ef-practice-time">
          <span><JourneyIcon name="clock" />{step === 4 ? uiString("8 Jan 2016") : uiString("1 Jan 2016")}</span>
          {tool(4)}{tool(3)}
        </div>
        <div className="ef-practice-zoom">
          <button type="button" aria-label={uiString("Zoom in")} disabled={zoom >= 1.45} onClick={() => setZoom(v => Math.min(v + .15, 1.45))}><JourneyIcon name="plus" /></button>
          <button type="button" aria-label={uiString("Zoom out")} disabled={zoom <= .85} onClick={() => setZoom(v => Math.max(v - .15, .85))}><JourneyIcon name="minus" /></button>
        </div>
        {showGuide && hidden ? <button className="ef-practice-show" type="button" onClick={() => setHidden(false)}><JourneyIcon name="guide" />{uiString("Show guide")}</button> :
          <section className="ef-practice-guide" data-panel={panel} key={panel ?? step}>
            {showGuide && <div className="ef-practice-title">
              <JourneyIcon name="guide" /><span className="ef-first-tag">{uiString("First turn")} · {step + 1} / 5</span>
              <button type="button" aria-label={uiString("Hide guide")} onClick={() => setHidden(true)}><JourneyIcon name="minus" /></button>
            </div>}
            <div className="ef-practice-title">
              <h2 tabIndex={-1} ref={focus}>{uiString(heading)}</h2>
              {!showGuide && <button type="button" onClick={close} aria-label={uiString("Close")}><JourneyIcon name="close" /></button>}
            </div>
            {showGuide ? <>
              <p>{uiString(lessons[step].description)}</p>
              <div className="ef-practice-meter">{lessons.map(({name}, i) => <i key={name} data-lit={i <= step || undefined} />)}</div>
              <small>{uiString("Offline practice · Scripted replies")}</small>
              <button type="button" onClick={leave}>{uiString("Leave tutorial")}</button>
            </> : quit ? <>
              <p>{uiString("Your practice messages will be cleared. You can try again from Home.")}</p>
              <Action onClick={onExit}>{uiString("Leave tutorial")}</Action>
              <button type="button" onClick={close}>{uiString("Stay")}</button>
            </> : panel === 3 ? <>
              <p>{uiString("How far do you want to advance?")}</p>
              <button className="ef-practice-option" type="button" onClick={() => { setStep(4); close(); }}>
                <JourneyIcon name="clock" />{uiString("1 week")} <small>{uiString("8 January 2016")}</small><JourneyIcon name="arrow" />
              </button>
              <small>{uiString("Practice turn · 1 action queued")}</small>
            </> : panel === 4 ? <>
              <span className="ef-first-tag">{uiString("Example event · 8 Jan 2016")}</span>
              <h3>{uiString("Baltic talks in Riga")}</h3>
              <p>{uiString("Latvia's foreign ministry has circulated a draft agenda. Estonia has asked to include regional security. A meeting date is still open.")}</p>
              <div className="ef-practice-memo">
                <span className="ef-first-tag">{uiString("Your action")}</span><p dir="auto">{drafts[2]}</p>
              </div>
              <small>{uiString("This example is scripted. In a campaign the AI considers your actual orders and the world's history.")}</small>
              <Action onClick={() => setPanel("complete")}>{uiString("Finish tutorial")}</Action>
            </> : <Exchange index={panel} text={drafts[panel]} sent={panel < step}
              onText={text => setDrafts(values => values.map((value, i) => i === panel ? text : value))}
              onSend={() => { if (panel === step && drafts[panel].trim()) setStep(panel + 1); }} onClose={close} />}
          </section>}
        <div className="ef-practice-left">{tool(1)}{tool(2)}</div>
        <div className="ef-practice-right">{tool(0)}</div>
      </>}
    </dialog>
  );
}
