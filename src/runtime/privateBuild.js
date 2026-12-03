// Compile-time private renderer capability boundary. No settings, URL or stored
// value can turn inherited multiplayer back on in a private build.
export const isPrivateBuild = (env = {}) => [env.VITE_ERAFIELD_PRIVATE_DESKTOP, env.VITE_ERAFIELD_PRIVATE_WEB]
  .some(value => value === true || value === "1");
export const PRIVATE_BUILD = isPrivateBuild(import.meta.env);
export const MULTIPLAYER_UNAVAILABLE = "Multiplayer is unavailable in private erafield.";
export function assertMultiplayerAvailable() {
  if (PRIVATE_BUILD) throw new Error(MULTIPLAYER_UNAVAILABLE);
}
