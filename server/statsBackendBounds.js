// Existing native backend bounds, shared by provider schemas and strict assessment readers.
import { nativeReadingRange } from "./statIndexDefinitions.js";

export const STATS_BACKEND_BOUNDS = Object.freeze({
  population: Object.freeze([1, 2e10]),
  gdp: Object.freeze([1, 1e18]),
  budgetBalance: Object.freeze(nativeReadingRange("budgetBalance")),
  publicDebt: Object.freeze(nativeReadingRange("publicDebt")),
});
