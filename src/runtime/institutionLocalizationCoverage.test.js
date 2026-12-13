/*! Open Historia — institution shipped-language coverage regression. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

import { SHIPPED_PACK_LANGUAGES } from "./i18n.js";
import { extractFromSource, catalogText } from "../../scripts/i18n/extractStrings.mjs";

const workspace = fs.readFileSync(new URL("../Game/GameUI/InstitutionsWorkspace.jsx", import.meta.url), "utf8");
const authoring = fs.readFileSync(new URL("../Game/GameUI/InstitutionAuthoringPanel.jsx", import.meta.url), "utf8");
const catalog = JSON.parse(fs.readFileSync(new URL("../../public/lang/catalog-en.json", import.meta.url), "utf8"));

const runtimeErrorsShownByWorkspace = [
  "Proposal requires a stable id and title.",
];

// Use the same AST extraction semantics as the actual catalog, not arbitrary
// substrings of source code (e.g. a region named Ali in alignItems).
const required = [...new Set([
  ...[[workspace,"InstitutionsWorkspace.jsx"],[authoring,"InstitutionAuthoringPanel.jsx"]].flatMap(([code,file])=>{
    const result=extractFromSource(code,file,{jsx:true,catchAll:true,messages:true});
    assert.ifError(result.error);
    return [...result.exact.keys(),...result.patterns.keys()].map(catalogText).filter(Boolean);
  }),
  ...runtimeErrorsShownByWorkspace,
])];

test("institution runtime errors shown by the workspace are in the English catalog", () => {
  for (const value of runtimeErrorsShownByWorkspace) {
    assert.ok(catalog.includes(value), `${value} is missing from catalog-en.json`);
  }
});

test("every shipped language pack covers the fixed institution authoring and governance UI", () => {
  assert.ok(!required.includes("Ali"),"incidental source substring is not interface text");
  for(const key of required)assert.ok(catalog.includes(key),key+" is absent from the source catalog");
  assert.ok(required.length > 250, "institution coverage unexpectedly shrank; update this regression if the UI was intentionally reorganized");
  for (const language of SHIPPED_PACK_LANGUAGES) {
    const pack = JSON.parse(fs.readFileSync(new URL(`../../public/lang/${language}.json`, import.meta.url), "utf8"));
    for (const english of required) {
      const translated = String(pack[english] ?? "").trim();
      assert.ok(translated, `${language}: missing ${english}`);
    }
  }
});
