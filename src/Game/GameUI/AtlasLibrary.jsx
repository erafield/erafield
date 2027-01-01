import { GAME_BRAND } from "../../runtime/erafieldVersion.js";
import React, { useEffect, useState } from "react";
import { groupCampaigns } from "./atlasLibraryModel.js";
import { formatGameDateShort } from "../../runtime/gameDates.js";
import { getStoredLanguage } from "../../runtime/i18n.js";

const keyOf = kind => "erafield:collection-mode:" + kind;
function storedMode(kind) {
  try { const mode = localStorage.getItem(keyOf(kind)); if (mode === "list" || mode === "gallery") return mode; } catch { /* local preference only */ }
  return kind === "game" ? "list" : "gallery";
}
export function AtlasCollection({ children, controls, description, emptyText, title, kind, dossier }) {
  const [mode,setMode] = useState(() => storedMode(kind));
  const [grouped,setGrouped] = useState(false);
  useEffect(() => { try { localStorage.setItem(keyOf(kind),mode); } catch { /* optional preference */ } }, [kind,mode]);
  const cards = React.Children.toArray(children);
  const isGames = kind === "game";
  const canGroup = isGames && cards.length > 0 && cards.every(card => card.props?.game?.id);
  const byId = new Map(cards.map(card => [card.props?.game?.id,card]));
  const groups = canGroup && grouped ? groupCampaigns(cards.map(card => card.props.game)) : [];
  const renderCards=items=><div className="ef-library-cards" data-kind={kind} data-mode={mode}>{isGames&&mode==="list"&&<div className="ef-library-table-heading" aria-hidden="true"><span>Country / game</span><span>World</span><span>Current date</span><span>Round</span><span/></div>}{items}</div>;
  return (
    <section className="ef-library-collection" aria-label={title}>
      <div className="ef-library-heading">
        <div><h2 className="ef-heading">{title}</h2><p className="ef-caption">{description}</p></div>
        <details className="ef-library-view-options"><summary className="ef-button">View options</summary><div className="ef-library-modes">
          <button type="button" className="ef-button" aria-pressed={mode==="gallery"} onClick={()=>setMode("gallery")}>Gallery</button>
          <button type="button" className="ef-button" aria-pressed={mode==="list"} onClick={()=>setMode("list")}>List</button>
          {isGames && <button type="button" className="ef-button" aria-pressed={grouped} onClick={()=>setGrouped(!grouped)}>Group by world</button>}
        </div></details>
      </div>
      <div className="ef-library-controls">{controls}</div>
      <div className="ef-library-split" data-dossier={Boolean(dossier)||undefined}>
        <div className="ef-library-results">
          {!cards.length ? <div className="ef-panel ef-library-empty">{emptyText}</div> : groups.length ? groups.map(group=>(
            <section key={group.key} className="ef-library-group">
              <h3 className="ef-section-title">{group.name || "Unassigned world"}</h3>
              {renderCards(group.records.map(record=>byId.get(record.id)))}
            </section>
          )) : renderCards(cards)}
        </div>
        {dossier}
      </div>
    </section>
  );
}

export function AtlasLibraryDossier({ record, kind, onClose, onAction, onSelect, onCloud, onDelete, actionLabel, disabled, workshop, onAlternate, updateNote }) {
  const headingRef=React.useRef(null);
  useEffect(()=>{const el=headingRef.current;if(el){el.scrollIntoView({block:"start"});el.focus({preventScroll:true});}},[record?.id]);
  if (!record) return null;
  const game = kind === "game";
  const date = game ? record.currentDate : record.startDate;
  return (
    <section className="ef-library-detail" aria-label={game?"Game details":"World details"}>
      <div className="ef-detail-toolbar"><button type="button" className="ef-button" onClick={onClose}>{game?"Back to Games":"Back to Worlds"}</button><button type="button" className="ef-button" data-variant="primary" disabled={disabled} onClick={onAction}>{actionLabel}</button></div>
      <div className="ef-panel ef-detail-hero">
        {record.coverImageUrl?<img className="ef-detail-cover" src={record.coverImageUrl} alt=""/>:<div className="ef-detail-cover ef-detail-cover-empty"><img src={GAME_BRAND.logoUrl} alt=""/></div>}
        <div className="ef-detail-identity"><span className="ef-caption">{game?"Game":"World"}</span><h2 className="ef-heading" ref={headingRef} tabIndex={-1} data-no-translate="">{game?(record.country||record.name):record.name}</h2>
          {game&&<><p data-no-translate="">{record.name}</p><p className="ef-caption" data-no-translate="">{record.scenarioName}</p></>}
          <dl><dt>{game?"Current date":"Starting date"}</dt><dd>{formatGameDateShort(date,getStoredLanguage())||date||"Unavailable"}</dd>
          {game?<><dt>Round</dt><dd>{record.round??"-"}</dd><dt>Events</dt><dd>{record.eventCount??"-"}</dd><dt>Actions</dt><dd>{record.pendingActions??"-"}</dd>{record.difficulty&&<><dt>Difficulty</dt><dd>{record.difficulty}</dd></>}</>:<><dt>Campaigns</dt><dd>{record.gameCount??"-"}</dd></>}
          </dl>
          {workshop && <p className="ef-caption">{workshop.source}</p>}
          {workshop?.update && <p className="ef-caption">Updating keeps this copy and its campaigns.</p>}
          {workshop && (updateNote || workshop.note) && <p role="status">{updateNote || workshop.note}</p>}
          {workshop?.update && <button type="button" className="ef-button" onClick={onAlternate} disabled={disabled}>{record.workshopEdited?"Update world":"Play installed version"}</button>}
          {onSelect&&<button type="button" className="ef-button" onClick={onSelect} disabled={disabled}>Set as starting world</button>}
          {game && onCloud && <button type="button" className="ef-button" onClick={()=>onCloud(record.id)} disabled={disabled}>Back up campaign</button>}
          {game && onDelete && <button type="button" className="ef-button" data-variant="danger" onClick={onDelete} disabled={disabled}>Delete campaign</button>}
        </div>
      </div>
      {!game&&record.description&&<article className="ef-detail-description"><h3 className="ef-heading">About this world</h3><p data-no-translate="">{record.description}</p></article>}
      {game&&<p className="ef-caption">Resume this campaign to inspect its current world and recorded history.</p>}
    </section>
  );
}
