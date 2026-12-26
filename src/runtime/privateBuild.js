// Compile-time private renderer capability boundary. No settings, URL or stored
// value can turn inherited multiplayer back on in a private build.
export const isPrivateBuild = (env = {}) => [env.VITE_ERAFIELD_PRIVATE_DESKTOP, env.VITE_ERAFIELD_PRIVATE_WEB]
  .some(value => value === true || value === "1");
export const PRIVATE_BUILD = isPrivateBuild(import.meta.env);
export const PRIVATE_DESKTOP_BUILD = [true, "1"].includes(import.meta.env?.VITE_ERAFIELD_PRIVATE_DESKTOP);
// Browser connectivity is not permission to contact inherited map providers.
export const remoteMapsAvailable = (online, privateBuild = PRIVATE_BUILD) => Boolean(online) && !privateBuild;
export const MULTIPLAYER_UNAVAILABLE = "Multiplayer is unavailable in private erafield.";
// Separate binary capabilities. Neither an alias nor a client setting can turn
// a staging renderer into a connected release (or vice versa).
const preview = import.meta.env?.VITE_ERAFIELD_CONNECTED_PREVIEW === true &&
  PRIVATE_BUILD && !PRIVATE_DESKTOP_BUILD && ["https://staging.erafield.net", "http://127.0.0.1:4179"].includes(globalThis.location?.origin);
const release = import.meta.env?.VITE_ERAFIELD_CONNECTED_RELEASE === true &&
  PRIVATE_BUILD && !PRIVATE_DESKTOP_BUILD && globalThis.location?.origin === "https://erafield.net";
export const CONNECTED_WEB = preview || release;
export function assertMultiplayerAvailable() {
  if (PRIVATE_BUILD) throw new Error(MULTIPLAYER_UNAVAILABLE);
}
