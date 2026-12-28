/*! Open Historia — Rostra's empty feed and its Refresh © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// The original empty-feed control is also available above saved posts.
// Only a manual press requests new posts. The current feed stays readable
// while generateRostraPosts validates the answer and appends it to the feed,
// without replacing older posts. In a shared game the feed is the
// host's to write, so there the posts come with the next time skip.
//
// Kept apart from social.jsx, which asks no model of its own; Search's place
// feeds use the same button (rostraSearch.jsx).

import React, { useState } from "react";

import { hostingSharedGame } from "../../runtime/humanPolities.js";
import { inSharedGame } from "../../multiplayer/client/sharedGameBridge.js";
import { RS } from "./rostraLooks.js";
import { generateRostraPosts } from "../AI/gameplayLazy.js";

// Colours from Rostra's look (rostraLooks.js).
const { INK, INK_SOFT, INK_FAINT, WASH, WASH_FAINT, EDGE, SCREEN, WARN } = RS;

export const RefreshIcon = ({ size = 15 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M21 4v6h-6" />
    <path d="M3 20v-6h6" />
    <path d="M5.2 9a8 8 0 0 1 13.6-2.6L21 10" />
    <path d="M18.8 15a8 8 0 0 1-13.6 2.6L3 14" />
  </svg>
);

// The one filled button an empty screen has: Refresh, with the cost under it.
export const RefreshButton = ({ busy = false, disabled = false, onClick }) => (
  <>
    <button
      type="button"
      className="oh-tap-row"
      onClick={onClick}
      disabled={busy || disabled}
      style={{ alignItems: "center", background: INK, border: "none", borderRadius: "999px", color: SCREEN, cursor: busy || disabled ? "default" : "pointer", display: "inline-flex", fontFamily: "inherit", fontSize: "0.78rem", fontWeight: 800, gap: "0.4rem", marginTop: "0.65rem", opacity: disabled ? 0.5 : 1, padding: "0.42rem 1.05rem" }}
    >
      <RefreshIcon />
      <span>{busy ? "Refreshing…" : "Refresh"}</span>
    </button>
    <div style={{ color: INK_FAINT, fontSize: "0.66rem", marginTop: "0.5rem" }}>Uses your AI model</div>
  </>
);

// Main feed, empty or populated. `canPost`: not while a time skip runs (it
// writes the feed back with the world).
const FeedRefresh = ({ canPost = true, compact = false }) => {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const shared = inSharedGame() || hostingSharedGame();
  const refresh = async () => {
    if (busy || !canPost || shared) return;
    setBusy(true);
    setError("");
    try {
      const { kept } = await generateRostraPosts();
      if (!kept) setError("No posts came back. Try again.");
    } catch (failure) {
      setError(String(failure?.message || failure || "The posts could not be loaded."));
    } finally {
      setBusy(false);
    }
  };
  if (compact) {
    if (shared) return null;
    return (
      <div style={{ borderBottom: `1px solid ${EDGE}`, padding: "0.5rem 1rem", textAlign: "center" }}>
        <button type="button" className="oh-tap-row" onClick={() => void refresh()}
          disabled={busy || !canPost} aria-busy={busy}
          title="Request new posts from your AI model"
          style={{ display: "inline-flex", alignItems: "center", gap: "0.4rem", padding: "0.36rem 0.8rem",
            border: "none", borderRadius: "999px", background: WASH, color: INK, font: "inherit",
            fontSize: "0.76rem", fontWeight: 700, opacity: busy || !canPost ? 0.6 : 1 }}>
          <RefreshIcon size={14} />
          <span role="status">{busy ? "Refreshing…" : "Refresh posts"}</span>
        </button>
        {error && <div role="alert" data-no-translate style={{ color: WARN, fontSize: "0.72rem", marginTop: "0.35rem", overflowWrap: "anywhere" }}>{error}</div>}
      </div>
    );
  }
  return (
    <div style={{ padding: "1.6rem 1.1rem", textAlign: "center" }}>
      <div style={{ color: INK, fontSize: "0.9rem", fontWeight: 750 }}>Nothing has been posted yet.</div>
      {shared ? (
        <div style={{ color: INK_SOFT, fontSize: "0.76rem", lineHeight: 1.45, marginTop: "0.35rem" }}>
          The people who make the news post with the next time skip.
        </div>
      ) : (
        <>
          <div style={{ color: INK_SOFT, fontSize: "0.76rem", lineHeight: 1.45, marginTop: "0.35rem" }}>
            Refresh to see what the people who make the news are posting.
          </div>
          <RefreshButton busy={busy} disabled={!canPost} onClick={() => void refresh()} />
          {error && <div role="alert" data-no-translate style={{ color: WARN, fontSize: "0.72rem", lineHeight: 1.4, marginTop: "0.6rem", overflowWrap: "anywhere" }}>{error}</div>}
        </>
      )}
    </div>
  );
};

export default FeedRefresh;
