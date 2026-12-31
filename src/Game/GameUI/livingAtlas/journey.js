import { createContext } from "react";

// The route belongs to this launch. It must not outlive a campaign or replace a stored save.
export const FirstDestination = createContext(null);

export function readStill() {
  try {
    const saved = localStorage.getItem("erafield.atlas.still");
    if (saved !== null) return saved === "1";
  } catch { /* Optional local preference. */ }
  return globalThis.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ?? false;
}

export function storeStill(value) {
  try { localStorage.setItem("erafield.atlas.still", value ? "1" : "0"); }
  catch { /* Keep the in-memory preference. */ }
}
