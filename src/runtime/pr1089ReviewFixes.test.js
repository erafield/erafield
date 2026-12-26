/*! Open Historia — PR #1089 review regression tests © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
import test from "node:test";
import assert from "node:assert/strict";
import { assertUnchangedControl, transitionBaseHashes, TRANSITION_BASE_KEYS } from "../../server/runtimeActorTransition.js";
import { projectForViewer } from "../multiplayer/host/projection.js";
import { normalizeWorldState } from "./gameState.js";
import { advanceCountryStatsInterval } from "./countryStatsProgression.js";

test("transitionBaseHashes hashes deterministically without WebCrypto subtle", async () => {
  const docs = Object.fromEntries(TRANSITION_BASE_KEYS.map((key) => [key, { key, ok: true }]));
  const first = await transitionBaseHashes(docs);
  const second = await transitionBaseHashes(docs);
  assert.deepEqual(first, second);
  for (const key of TRANSITION_BASE_KEYS) {
    assert.match(first[key], /^[0-9a-f]{64}$/);
  }
});

test("assertUnchangedControl rejects tampering with formerCountries", () => {
  const before = { country: "Spain", round: 1, gameDate: "1914-01-01", playerControl: { version: 1, revision: 1, formerCountries: ["France"] } };
  assert.doesNotThrow(() => assertUnchangedControl(before, { country: "Spain", round: 1, gameDate: "1914-01-01", playerControl: { version: 1, revision: 1, formerCountries: ["France"] } }));
  assert.throws(
    () => assertUnchangedControl(before, { country: "Spain", round: 1, gameDate: "1914-01-01", playerControl: { version: 1, revision: 1, formerCountries: ["France", "Italy"] } }),
    /former controlling actors/,
  );
  assert.throws(
    () => assertUnchangedControl(before, { country: "Spain", round: 1, gameDate: "1914-01-01", playerControl: { version: 1, revision: 1, formerCountries: [] } }),
    /former controlling actors/,
  );
});


test("projectForViewer strips playerControl from projected game sent to guests", () => {
  const projected = projectForViewer({
    world: { polityOverrides: {} },
    game: { country: "France", round: 2, playerControl: { version: 1, revision: 2, formerCountries: ["Spain"] } },
    events: [],
    chat: [],
    actions: [],
    intercepts: {},
    colors: {},
    flags: {},
    advisor: [],
  }, "Germany");
  assert.equal(Object.hasOwn(projected.game, "playerControl"), false);
});

test("advanceCountryStatsInterval preserves gdpPerCapita on uninhabited population=0 sentinel rows", () => {
  const sheet = {
    population: { total: 0, annualGrowthRate: 1 },
    economy: { gdp: 0, gdpPerCapita: 25000, gdpGrowth: 2, inflation: 1, unemployment: 0, publicDebt: 0, budgetBalance: 0, currency: "USD" },
    territorialComponents: [{ id: "ant-1", name: "Station", population: 0, gdp: 0, gdpPerCapita: 25000 }],
  };
  const next = advanceCountryStatsInterval({ Antarctica: sheet }, { fromDate: "2026-01-01", toDate: "2026-01-31" });
  assert.equal(next.countryStats.Antarctica.territorialComponents[0].gdpPerCapita, 25000);
});
