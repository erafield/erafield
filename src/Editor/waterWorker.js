import { planWater } from "./waterGeometry.js";

self.onmessage = ({ data }) => {
  try {
    self.postMessage(planWater(data));
  } catch (error) {
    self.postMessage({ error: /^Unable to complete output ring/.test(error.message)
      ? "Could not safely clip this stroke." : error.message || "Could not safely clip this stroke." });
  }
};
