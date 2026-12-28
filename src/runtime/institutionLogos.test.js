import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { ORIGIN, createPrivateNetworkPolicy } from "../../server/erafieldNetworkPolicy.js";
import { playPolicy } from "../../scripts/erafield-play-gate.mjs";
import { institutionAuthoringDraft, upsertScenarioInstitution } from "./institutionAuthoring.js";
import {
  BUILTIN_INSTITUTION_LOGOS,
  institutionLogoUrl,
  normalizeInstitutionLogoUrl,
} from "./institutionLogos.js";
import { applyInstitutionUpdates, normalizeInstitutionRecord } from "./institutions.js";
import { EARTH_HISTORY_INSTITUTION_REFERENCE_CATALOG } from "../data/institutionReferencePacks/earthHistory.js";

test("all historical picker emblems resolve offline under desktop and web image policies", () => {
  const currentSaveBadgeKeys = [
    "nato", "eu", "csto", "cis", "visegrad", "asean", "au", "gcc",
    "osce", "un", "arab-league", "brics", "sco", "opec", "oecd", "wto", "mercosur",
  ];

  const policy = createPrivateNetworkPolicy();
  for (const csp of [policy.csp, playPolicy("restricted"), playPolicy("direct")]) {
    assert.match(csp, /img-src 'self' blob: data:;/);
  }
  for (const badgeKey of currentSaveBadgeKeys) {
    const url = institutionLogoUrl({ badgeKey });
    assert.equal(url, BUILTIN_INSTITUTION_LOGOS[badgeKey], `${badgeKey} should resolve through the curated artwork catalog`);
    assert.ok(policy.allowsRendererRequest({ url: new URL(url, ORIGIN).href, resourceType: "image" }), badgeKey);
    if (badgeKey === "eu" || badgeKey === "un") {
      assert.equal(url, `/flags/${badgeKey}.svg`);
      assert.match(readFileSync(new URL("../../public" + url, import.meta.url), "utf8"), /<svg\b/);
    } else {
      assert.match(url, /^data:image\/svg\+xml,/, badgeKey);
      const svg = decodeURIComponent(url.slice(url.indexOf(",") + 1));
      assert.match(svg, /^<svg\b[^>]*>[^]*<path\b[^]*<\/svg>$/, badgeKey);
      assert.doesNotMatch(svg, /<(?:script|foreignObject|text|image)\b|(?:href|on\w+)\s*=|url\(/i, badgeKey);
      assert.equal(normalizeInstitutionLogoUrl(url), "", "scenario inline SVG stays forbidden");
    }
  }

  assert.equal(Object.keys(BUILTIN_INSTITUTION_LOGOS).length, currentSaveBadgeKeys.length);
  assert.equal(new Set(Object.values(BUILTIN_INSTITUTION_LOGOS)).size, currentSaveBadgeKeys.length);
});

test("picker choices round-trip as stable keys without saving rendered image data", () => {
  for (const [badgeKey, url] of Object.entries(BUILTIN_INSTITUTION_LOGOS)) {
    const draft = { ...institutionAuthoringDraft(), name: "Example", badgeKey };
    const result = upsertScenarioInstitution({}, draft);
    assert.equal(result.error, "");
    const saved = JSON.parse(JSON.stringify(result.institution));
    assert.equal(saved.badgeKey, badgeKey);
    assert.equal(saved.logoUrl, "");
    assert.equal(saved.logoAsset, false);
    assert.equal(institutionLogoUrl(institutionAuthoringDraft(saved)), url);
  }
});

test("only catalog keys resolve, including canonical spelling variants", () => {
  assert.equal(institutionLogoUrl({ badgeKey: "Visegrád" }), BUILTIN_INSTITUTION_LOGOS.visegrad);
  assert.equal(institutionLogoUrl({ badgeKey: "Arab League" }), BUILTIN_INSTITUTION_LOGOS["arab-league"]);
  assert.equal(institutionLogoUrl({ badgeKey: "constructor" }), "");
  assert.equal(institutionLogoUrl({ badgeKey: "other" }), "");
  assert.equal(institutionLogoUrl({ id: "nato" }), "");
  assert.equal(institutionLogoUrl({ name: "North Atlantic Treaty Organization" }), "");
});

test("scenario-authored logoUrl overrides built-in badge artwork", () => {
  const custom = "/scenario-assets/institutions/alternate-nato.png";
  assert.equal(institutionLogoUrl({ badgeKey: "nato", logoUrl: custom }), custom);
  assert.equal(institutionLogoUrl({ badgeKey: "eu", emblemUrl: "logos/my-union.svg" }), "logos/my-union.svg");
});

test("institution logo URL normalization rejects executable/non-image schemes", () => {
  assert.equal(normalizeInstitutionLogoUrl("javascript:alert(1)"), "");
  assert.equal(normalizeInstitutionLogoUrl("data:text/html,<script>alert(1)</script>"), "");
  assert.equal(normalizeInstitutionLogoUrl("https://example.test/logo.svg"), "https://example.test/logo.svg");
  assert.equal(normalizeInstitutionLogoUrl("data:image/png;base64,AAAA"), "data:image/png;base64,AAAA");
  assert.equal(normalizeInstitutionLogoUrl("data:image/svg+xml,<svg></svg>"), "");
  assert.equal(normalizeInstitutionLogoUrl("blob:https://example.test/temporary"), "");
});

test("canonical institution normalization preserves a scenario-authored logo", () => {
  const institution = normalizeInstitutionRecord({
    id: "custom-league",
    name: "Custom League",
    shortName: "CL",
    badgeKey: "custom-league",
    logoUrl: "/scenario-assets/custom-league.svg",
    members: [],
  });
  assert.equal(institution.logoUrl, "/scenario-assets/custom-league.svg");
});


test("historical reference institutions opt into bundled artwork through structured badgeKey", () => {
  const byKey = new Map(EARTH_HISTORY_INSTITUTION_REFERENCE_CATALOG.map((entry) => [entry.badgeKey, entry]));
  assert.equal(institutionLogoUrl(byKey.get("eu")), BUILTIN_INSTITUTION_LOGOS.eu);
  assert.equal(institutionLogoUrl(byKey.get("nato")), BUILTIN_INSTITUTION_LOGOS.nato);
  assert.equal(institutionLogoUrl(byKey.get("csto")), BUILTIN_INSTITUTION_LOGOS.csto);
  assert.equal(institutionLogoUrl(byKey.get("un")), BUILTIN_INSTITUTION_LOGOS.un);
  assert.equal(institutionLogoUrl(byKey.get("osce")), BUILTIN_INSTITUTION_LOGOS.osce);
});

test("scenario-created institutions persist custom logoUrl through the canonical institution owner", () => {
  const result = applyInstitutionUpdates({
    world: { institutions: { schemaVersion: 1, ledgerVersion: 0, byId: {} } },
    updates: [{
      id: "northern-league",
      op: "create",
      name: "Northern League",
      shortName: "NL",
      kind: "regional_bloc",
      logoUrl: "/scenario-assets/institutions/northern-league.svg",
    }],
    allowUnboundBaseline: true,
    stopDate: "2014-01-01",
  });
  assert.equal(result.error, "");
  assert.equal(result.institutions.byId["northern-league"].logoUrl, "/scenario-assets/institutions/northern-league.svg");
});

test("scenario-uploaded institution artwork resolves through the runtime asset route", () => {
  const institution = normalizeInstitutionRecord({
    id: "northern-league",
    name: "Northern League",
    badgeKey: "nato",
    logoAsset: true,
    members: [],
  });
  assert.equal(institution.logoAsset, true);
  assert.equal(institutionLogoUrl(institution), "/api/runtime/institution-logo/northern-league");
});
