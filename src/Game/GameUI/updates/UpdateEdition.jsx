/*! erafield | The front page of a major update, shared by startup and the archive. AGPL-3.0-or-later. */
import React, { useEffect, useRef, useState } from "react";
import mosaic from "../../../../branding/Logo-V3/erafield_globe_transparent_2048.svg";
import { noticeDate, useStill } from "./updateKit.jsx";
import "./edition.css";

const paths = {
  people: <path d="M3 19h26M5 19l2 5h18l2-5M8 16v-2a4 4 0 0 1 4-4h1m6 0h1a4 4 0 0 1 4 4v2M12 16v-2a4 4 0 0 1 8 0v2M19 6a3 3 0 1 1-6 0 3 3 0 1 1 6 0M5 8a2 2 0 1 1 4 0 2 2 0 1 1-4 0M23 8a2 2 0 1 1 4 0 2 2 0 1 1-4 0M9 27h14"/>,
  letter: <path d="M3 10l13-7 13 7v15H3zM3 10l10 7m6 0 10-7M3 25l9-7m8 0 9 7M19 18a3 3 0 1 1-6 0 3 3 0 1 1 6 0"/>,
  charter: <path d="M7 25V6a3 3 0 0 1 3-3h17a3 3 0 0 0-3 3v18a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4v-1h13v1a4 4 0 0 0 4 4M24 9h6V6a3 3 0 0 0-3-3M11 9h9m-9 4h7m-7 4h9"/>,
};

export default function UpdateEdition({ update, banner, art, onClose, onPresented }) {
  const [full, setFull] = useState(false);
  const still = useStill();
  const dialog = useRef(null);
  const body = useRef(null);
  const modal = Boolean(onClose);
  useEffect(() => {
    const node = dialog.current;
    if (!node) return;
    node.showModal();
    node.querySelector("[data-continue]")?.focus({preventScroll:true});
    onPresented?.();
    return () => node.close();
  }, [modal, onPresented]);

  const content = <article className="ef-edition" data-still={still || !modal} data-full={full}>
    <div className="ef-ed-mast">
      <div className="ef-ed-brand" data-no-translate><img alt="" src={mosaic}/>erafield</div>
      <span className="ef-ed-label">Major update</span>
      <time dateTime={update.date}>{noticeDate(update.date)}</time>
      {modal && <button className="ef-ed-close" type="button" aria-label="Close" onClick={onClose}>
        <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><path d="M3 3l12 12M15 3L3 15" stroke="currentColor" strokeWidth="1.5"/></svg>
      </button>}
    </div>
    <div className="ef-ed-body" ref={body} tabIndex={modal ? 0 : undefined}>
      <div className="ef-ed-cover">
        <div className="ef-ed-intro">
          <div className="ef-ed-kicker"><span>{update.edition.label}</span> <b data-no-translate>{update.edition.number}</b></div>
          <h1>{banner.title}</h1>
          <p>{banner.lead}</p>
        </div>
        <div aria-hidden="true" className="ef-ed-art">{art}</div>
      </div>
      <div className="ef-ed-stories">
        {banner.sections.map(section=><section key={section.heading}>
          <svg width="32" height="32" viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth="1.45" strokeLinejoin="round" strokeLinecap="round" aria-hidden="true">
            {paths[section.symbol] || paths.charter}
          </svg>
          <h2>{section.heading}</h2>
          {full ? <ul>{section.items.map(item=><li key={item}>{item}</li>)}</ul> : <p>{section.summary}</p>}
        </section>)}
      </div>
    </div>
    <div className="ef-ed-foot">
      <button type="button" className="ef-ed-more" aria-expanded={full} onClick={()=>{
        body.current.scrollTop=0;
        setFull(value=>!value);
      }}>
        <svg width="17" height="17" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true">
          <path d={full?"M9 3L3 9l6 6M3 9h13":"M2 4h14M2 9h14M2 14h9"}/>
        </svg>
        {full ? "Back to overview" : "Full update notes"}
      </button>
      {modal && <button type="button" className="ef-ed-continue" data-continue="" onClick={onClose}>
        Continue <svg width="20" height="16" viewBox="0 0 20 16" aria-hidden="true"><path d="M1 8h17m-6-6 6 6-6 6" fill="none" stroke="currentColor" strokeWidth="1.7"/></svg>
      </button>}
    </div>
  </article>;

  return modal ? <dialog className="ef-ed-modal" ref={dialog} aria-label={banner.title}
    onCancel={e=>{e.preventDefault();onClose();}}>{content}</dialog> : content;
}
