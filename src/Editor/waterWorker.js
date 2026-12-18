import { planWater } from "./waterGeometry.js";

self.onmessage = ({ data }) => {
  try {
    self.postMessage(planWater(data));
  } catch (error) {
    self.postMessage({ error: error.message || "Could not safely clip this stroke." });
  }
};
