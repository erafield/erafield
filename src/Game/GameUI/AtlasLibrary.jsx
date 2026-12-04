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
  const [grouped,setGrouped] = useState(true);
  useEffect(() => { try { localStorage.setItem(keyOf(kind),mode); } catch { /* optional preference */ } }, [kind,mode]);
  const cards = React.Children.toArray(children);
  const isGames = kind === "game";
  const canGroup = isGames && cards.length > 0 && cards.every(card => card.props?.game?.id);
  const byId = new Map(cards.map(card => [card.props?.game?.id,card]));
  const groups = canGroup && grouped ? groupCampaigns(cards.map(card => card.props.game)) : [];
  return (
    <section className="ef-library-collection" aria-label={title}>
      <div className="ef-library-heading">
        <div><h2 className="ef-heading">{title}</h2><p className="ef-caption">{description}</p></div>
        <div className="ef-library-modes">
          <button type="button" className="ef-button" aria-pressed={mode==="gallery"} onClick={()=>setMode("gallery")}>Gallery</button>
          <button type="button" className="ef-button" aria-pressed={mode==="list"} onClick={()=>setMode("list")}>List</button>
          {isGames && <button type="button" className="ef-button" aria-pressed={grouped} onClick={()=>setGrouped(!grouped)}>Group by scenario</button>}
        </div>
      </div>
      <div className="ef-library-controls">{controls}</div>
      <div className="ef-library-split" data-dossier={Boolean(dossier)||undefined}>
        <div className="ef-library-results">
          {!cards.length ? <div className="ef-panel ef-library-empty">{emptyText}</div> : groups.length ? groups.map(group=>(
            <section key={group.key} className="ef-library-group">
              <h3 className="ef-section-title">{group.name || "Unassigned scenario"}</h3>
              <div className="ef-library-cards" data-kind={kind} data-mode={mode}>{group.records.map(record=>byId.get(record.id))}</div>
            </section>
          )) : <div className="ef-library-cards" data-kind={kind} data-mode={mode}>{cards}</div>}
        </div>
        {dossier}
      </div>
    </section>
  );
}

export function AtlasLibraryDossier({ record, kind, onClose, onAction, onSelect, actionLabel, disabled }) {
  if (!record) return null;
  const game = kind === "game";
  const date = game ? record.currentDate : record.startDate;
  return (
    <aside className="ef-panel ef-library-dossier" aria-label={game ? "Campaign dossier" : "Scenario dossier"}>
      <div className="ef-dossier-header">
        <span className="ef-caption">{game ? "Campaign dossier" : "Scenario dossier"}</span>
        <button type="button" className="ef-button" aria-label="Close dossier" onClick={onClose}>×</button>
      </div>
      <h3 className="ef-heading">{record.name}</h3>
      {game && <p>{record.country || "No player country"}</p>}
      {game && <p className="ef-caption">{record.scenarioName}</p>}
      <dl>
        <dt>{game ? "Current date" : "Starting date"}</dt><dd>{formatGameDateShort(date,getStoredLanguage()) || date || "Unavailable"}</dd>
        {game ? <><dt>Round</dt><dd>{record.round ?? "—"}</dd><dt>Events</dt><dd>{record.eventCount ?? "—"}</dd><dt>Actions</dt><dd>{record.pendingActions ?? "—"}</dd></> : <><dt>Campaigns</dt><dd>{record.gameCount ?? "—"}</dd></>}
      </dl>
      {record.description && <p className="ef-dossier-description">{record.description}</p>}
      <button type="button" className="ef-button" data-variant="primary" disabled={disabled} onClick={onAction}>{actionLabel}</button>
      {onSelect && <button type="button" className="ef-button" onClick={onSelect} disabled={disabled}>Select scenario</button>}
    </aside>
  );
}
