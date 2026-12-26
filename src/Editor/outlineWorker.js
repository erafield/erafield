import { planOutlines } from "./outlinePlan.js";

self.onmessage = ({ data }) => {
  try {
    self.postMessage(planOutlines(data));
  } catch {
    self.postMessage({ error: "Could not optimise these outlines. Check the region geometry." });
  }
};
