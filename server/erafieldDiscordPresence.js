// Desktop only. The inherited HTTP endpoints, launch protocol and invitations
// stay disabled. Only this process chooses the app, links and activity fields.
import { createDiscordPresence } from "./discordPresence.js";

export const ERAFIELD_DISCORD_ID = "1581976095941722296";
export const PRESENCE_CHANNEL = "erafield:discord-presence";
const scenes = new Map([
  ["menu", "In the main menu"],
  ["community", "Browsing Community scenarios"],
  ["scenario-editor", "In Scenario Editor"],
  ["map-editor", "In Map Editor"],
  ["flag-editor", "Designing a flag"]
]);

function label(value, limit) {
  if (typeof value !== "string") return "";
  const text = value.replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, " ").replace(/\s+/g, " ").trim();
  return Array.from(text).slice(0, limit).join("");
}

export function desktopStatus(body) {
  if (typeof body !== "string" || body.length > 2048) return null;
  let input;
  try { input = JSON.parse(body); } catch { return null; }
  if (scenes.has(input?.scene)) return { scene: input.scene };
  if (input?.scene !== "game") return null;
  return {
    scene: "game",
    // The local session key only resets elapsed time when switching saves.
    gameId: label(input.gameId, 128),
    player: label(input.player, 54),
    scenario: label(input.scenario, 42),
    date: label(input.date, 18)
  };
}

export function desktopActivity(status, { startedAt } = {}) {
  if (!status) return null;
  const activity = {
    type: 0,
    details: scenes.get(status.scene) || (status.player ? "Playing as " + status.player : "Playing a campaign"),
    assets: {
      large_image: "https://cdn.discordapp.com/app-icons/1581976095941722296/ad9219739710542e739b59ef5af22fdc.png?size=512",
      large_text: "erafield"
    },
    buttons: [
      { label: "Play erafield", url: "https://erafield.net/" },
      { label: "Join Discord", url: "https://discord.com/invite/fwAy3sdKQy" }
    ]
  };
  if (status.scene === "game") {
    const state = [status.scenario, status.date].filter(Boolean).join(" · ");
    if (state.length >= 2) activity.state = state;
  }
  if (Number.isFinite(startedAt)) activity.timestamps = { start: Math.floor(startedAt / 1000) };
  return activity;
}

export function createDesktopPresence(options = {}) {
  return createDiscordPresence({
    ...options, enabled: true, applicationId: ERAFIELD_DISCORD_ID,
    makeActivity: desktopActivity, allowInvites: false
  });
}

export function installDiscordPresence({ ipcMain, webContents, origin, create = createDesktopPresence }) {
  let client;
  function clear() {
    client?.stop();
    client = undefined;
  }
  function report(event, body) {
    if (event.sender !== webContents || webContents.isDestroyed()) return;
    try {
      const frame = event.senderFrame;
      if (!frame || frame !== webContents.mainFrame || new URL(frame.url).origin !== origin) return;
      const status = desktopStatus(body);
      if (!status) return clear();
      client ??= create();
      client.update(status);
    } catch { clear(); }
  }
  function navigate(_event, _url, isInPlace, isMainFrame) {
    if (isMainFrame && !isInPlace) clear();
  }
  function dispose() {
    clear();
    ipcMain.removeListener(PRESENCE_CHANNEL, report);
    webContents.removeListener("did-start-navigation", navigate);
    webContents.removeListener("render-process-gone", clear);
    webContents.removeListener("destroyed", dispose);
  }
  ipcMain.on(PRESENCE_CHANNEL, report);
  webContents.on("did-start-navigation", navigate);
  webContents.on("render-process-gone", clear);
  webContents.once("destroyed", dispose);
  return dispose;
}
