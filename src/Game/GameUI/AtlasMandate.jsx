import React from "react";
import { DIFFICULTY_LEVELS } from "../../runtime/difficulty.js";
export default function AtlasMandate({ selected, onSelect, onBegin, busy }) {
  const level = DIFFICULTY_LEVELS.find(item=>item.id===selected);
  return (
    <>
      <div className="ef-mandate-levels" role="group" aria-label="Difficulty">
        {DIFFICULTY_LEVELS.map(item=>(
          <button key={item.id} type="button" className="ef-button" aria-pressed={item.id===selected} disabled={busy} onClick={()=>onSelect(item.id)}>
            <strong>{item.label}</strong><span className="ef-caption">{item.blurb}</span>
          </button>
        ))}
      </div>
      {level && <div className="ef-panel ef-mandate-effects">
        <strong>{level.label}</strong><p>{level.description}</p>
        <ul>{level.effects.map(text=><li key={text}>{text}</li>)}</ul>
      </div>}
      <button type="button" className="ef-button" data-variant="primary" disabled={!level||busy} onClick={()=>onBegin(level.id)}>Begin campaign</button>
    </>
  );
}
