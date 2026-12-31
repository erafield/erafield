/*! Open Historia — what Discord shows the player playing © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// erafield uses a desktop-only status bridge with explicit consent. The
// inherited server transport and invites stay separate from this capability.
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { formatGameDateReadable } from "./gameDates.js";
import { MAP_SETTING_KEYS, getMapSetting, getMapSettingDefaultOn } from "./mapSettings.js";

// Held back this long, so a burst of changes (a game opening, a jump landing)
// is one request.
export const PRESENCE_DEBOUNCE_MS = 1500;

// Editor surfaces override the base menu/game scene without a second reporter.
const overlays = ["flag-editor", "map-editor", "scenario-editor", "community"];
const isEditorScene = scene => overlays.includes(scene);
export const editorPresenceScene = ({ mapOpen, scenarioOpen } = {}) =>
  mapOpen ? "map-editor" : scenarioOpen ? "scenario-editor" : null;
const editorScenes = new Map();
const editorListeners = new Set();
export const readEditorPresence = () => {
  const scenes = [...editorScenes.values()];
  return overlays.find(scene => scenes.includes(scene)) ?? null;
};
const subscribeEditorPresence = listener => {
  editorListeners.add(listener);
  return () => editorListeners.delete(listener);
};
// A lease survives overlapping mounts safely: an older cleanup can only
// release its own registration, not the currently open editor.
export const registerEditorPresence = scene => {
  if (!isEditorScene(scene)) return () => {};
  const key = Symbol();
  const change = mutate => {
    const before = readEditorPresence();
    mutate();
    if (before !== readEditorPresence()) for (const listener of [...editorListeners]) listener();
  };
  change(() => editorScenes.set(key, scene));
  return () => change(() => editorScenes.delete(key));
};
export const useEditorPresence = scene => useEffect(() => registerEditorPresence(scene), [scene]);

// What to show: the main menu, or who the player is playing, in which scenario
// and on which in-game date. The open game's canonical date wins over the
// library's last-read date; gameId distinguishes saves only on the local wire.
export const presenceFor = ({ activeGame, playerName = "", scenarioName = "", gameDate = "", inMenu = false } = {}) => {
  if (!activeGame || inMenu) return { scene: "menu" };
  return {
    scene: "game",
    ...(activeGame.id ? { gameId: String(activeGame.id) } : {}),
    player: String(playerName || ""),
    scenario: String(scenarioName || ""),
    date: formatGameDateReadable(gameDate || activeGame.currentDate) || "",
  };
};

import { PRIVATE_BUILD, PRIVATE_DESKTOP_BUILD } from "./privateBuild.js";

const onLocalServer = () => {
  if (PRIVATE_BUILD) return false;
  try {
    return !import.meta.env.VITE_OH_WEB;
  } catch {
    return false;
  }
};

// Only the old download supports invitations. The desktop status capability
// does not give DiscordInvites access to the private multiplayer routes.
export const presenceAvailable = onLocalServer;
const desktopStatus = () => PRIVATE_DESKTOP_BUILD && typeof globalThis.window?.erafieldDiscordPresence?.update === "function";
export const discordStatusAvailable = () => desktopStatus() || onLocalServer();
export const presenceAllowed = () => {
  try {
    return PRIVATE_BUILD ? getMapSetting(MAP_SETTING_KEYS.discordPresence)
      : getMapSettingDefaultOn(MAP_SETTING_KEYS.discordPresence);
  } catch { return false; }
};

// The switch, followed live: Settings announces a change in this window
// ("mapSettings:updated"), and the browser announces one made in another
// window of the same game ("storage"), which would otherwise go on reporting
// until it was reloaded.
const usePresenceAllowed = () => {
  const [allowed, setAllowed] = useState(presenceAllowed);
  useEffect(() => {
    const read = () => setAllowed(presenceAllowed());
    read();
    window.addEventListener("mapSettings:updated", read);
    window.addEventListener("storage", read);
    return () => {
      window.removeEventListener("mapSettings:updated", read);
      window.removeEventListener("storage", read);
    };
  }, []);
  return allowed;
};

// A shared game this player is in, which Discord offers friends to join
// (multiplayer/ui/DiscordInvites.jsx sets it): { token, players, seats }, or
// null. Kept here so the presence carries it without this module loading the
// multiplayer code.
let party = null;
const partyListeners = new Set();
export const setDiscordParty = (next) => {
  const value = next && next.token ? { token: String(next.token), players: Number(next.players) || 1, seats: Number(next.seats) || 1 } : null;
  if (JSON.stringify(value) === JSON.stringify(party)) return;
  party = value;
  for (const listener of [...partyListeners]) listener();
};
const subscribeParty = (listener) => {
  partyListeners.add(listener);
  return () => partyListeners.delete(listener);
};
const readParty = () => party;

// The presence with the shared game's party on it, where there is one.
export const withParty = (presence, current) => (!PRIVATE_BUILD && current && presence && !isEditorScene(presence.scene) ? { ...presence, party: current } : presence);

// Said again this often while the page is open. The server takes the activity
// down when the reports stop (PRESENCE_STALE_MS in server/discordPresence.js),
// which is what clears it after a tab that closed without saying goodbye: the
// downloadable local server keeps running when its tab is gone.
export const PRESENCE_HEARTBEAT_MS = 60000;

// The goodbye, sent as the page goes away: a scene the server does not know,
// which it reads as nothing to show.
export const PRESENCE_GONE = { scene: "none" };

const postPresence = (body) => {
  if (desktopStatus()) {
    try { window.erafieldDiscordPresence.update(body); } catch { /* closing */ }
    return;
  }
  if (!onLocalServer()) return;
  fetch("/api/presence", { method: "POST", headers: { "Content-Type": "application/json" }, body }).catch(() => {});
};

export const useDiscordPresence = (basePresence) => {
  const editorScene = useSyncExternalStore(subscribeEditorPresence, readEditorPresence, readEditorPresence);
  const presence = editorScene ? { scene: editorScene } : basePresence;
  const allowed = usePresenceAllowed();
  const currentParty = useSyncExternalStore(subscribeParty, readParty, readParty);
  const body = JSON.stringify(withParty(presence, currentParty));
  useEffect(() => {
    if (!discordStatusAvailable() || !allowed) return undefined;
    const timer = setTimeout(() => postPresence(body), PRESENCE_DEBOUNCE_MS);
    const heartbeat = setInterval(() => postPresence(body), PRESENCE_HEARTBEAT_MS);
    return () => {
      clearTimeout(timer);
      clearInterval(heartbeat);
    };
  }, [allowed, body]);

  // Turned off while something may be showing: the goodbye, once, so Discord
  // takes the activity down now instead of when the server notices the reports
  // have stopped (PRESENCE_STALE_MS, three minutes). Nothing is sent for a
  // switch that was already off when the page opened: nothing was reported.
  const wasAllowed = useRef(allowed);
  useEffect(() => {
    if (wasAllowed.current && !allowed && discordStatusAvailable()) postPresence(JSON.stringify(PRESENCE_GONE));
    wasAllowed.current = allowed;
  }, [allowed]);

  // A beacon, because an ordinary request started while the page unloads is
  // cancelled with it. Sent as a plain string (text/plain): Chromium has
  // refused a beacon Blob typed application/json, and the server reads a body
  // it does not parse as JSON as nothing to show, which is the goodbye anyway.
  useEffect(() => {
    if (desktopStatus()) {
      const clear = () => { if (presenceAllowed()) postPresence(JSON.stringify(PRESENCE_GONE)); };
      window.addEventListener("pagehide", clear);
      return () => { window.removeEventListener("pagehide", clear); clear(); };
    }
    if (!onLocalServer() || typeof window === "undefined") return undefined;
    const leave = () => {
      // Switched off: nothing was reported, so there is nothing to take back.
      if (!presenceAllowed()) return;
      try {
        navigator.sendBeacon?.("/api/presence", JSON.stringify(PRESENCE_GONE));
      } catch {
        /* the server's staleness timeout clears it instead */
      }
    };
    window.addEventListener("pagehide", leave);
    return () => window.removeEventListener("pagehide", leave);
  }, []);
};
