import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { releaseBlockers, REQUIRED_SEEDS, ACCEPTANCE_RECORD, RUNTIME_ACCEPTANCE } from "../scripts/erafield-release-preflight.mjs";

const root = new URL("../", import.meta.url);
const workflowPath = ".github/workflows/erafield-private-release.yml";
const read = relative => fs.readFileSync(new URL(relative, root), "utf8").replace(/\r\n/g, "\n");

test("only the manually dispatched private release workflow is active", () => {
  assert.deepEqual(fs.readdirSync(new URL(".github/workflows/", root)), ["erafield-private-release.yml"]);
  const text = read(workflowPath);
  const triggers = text.slice(text.indexOf("\non:\n"), text.indexOf("\npermissions:\n"));
  assert.match(triggers, /^\non:\n  workflow_dispatch:/);
  assert.doesNotMatch(triggers, /^\s{2}(push|pull_request|schedule|release|workflow_run):/m);
  assert.match(text, /github\.repository == 'erafield\/erafield' && github\.event\.repository\.private == true && github\.ref == 'refs\/heads\/main'/);
  assert.match(text, /^permissions:\n  contents: read$/m);
  assert.match(text, /persist-credentials: false/);
  assert.doesNotMatch(text, /secrets\.|gh release|wrangler|signpath|contents: write|continue-on-error:|--publish (always|onTag|onTagOrDraft)/i);
  assert.doesNotMatch(text, /uses: [^\n@]+@(?![a-f0-9]{40}\b)/);
});

test("installer branch preserves release gates and cannot publish an update", () => {
  const text = read(workflowPath);
  const at = part => {
    const i = text.indexOf(part);
    assert.ok(i >= 0, part);
    return i;
  };
  assert.ok(at("run: node scripts/erafield-release-preflight.mjs") < at("run: npm ci"));
  assert.ok(at("run: npm ci") < at("run: npm test"));
  assert.ok(at("run: npm test") < at("run: node scripts/fetch-fmg.mjs --required"));
  assert.ok(at("run: node scripts/fetch-fmg.mjs --required") < at("run: npm run build"));
  assert.ok(at("run: node scripts/build-speech-helpers.mjs --win --required") < at("run: node scripts/package-desktop.mjs --win --publish never"));
  assert.ok(at("run: npm run build") < at("run: node scripts/package-desktop.mjs --win --publish never"));
  assert.match(text, /default: validate/);
  assert.match(text, /name: Upload compilation receipt \(not a runnable game\)/);
  assert.match(text, /runtimeAccepted = \$false/);
  assert.match(text, /name: Upload unsigned private installer/);
  assert.match(text, /if-no-files-found: error/);
});

test("upstream release workflow references are retained outside Actions discovery", () => {
  for (const file of ["android-apk-beta.yml", "android-apk.yml", "deploy-site.yml", "desktop-beta.yml", "desktop-installer.yml", "tests.yml"]) {
    assert.ok(read("docs/upstream-workflows/" + file).length > 100, file);
  }
});

test("release prerequisites fail closed and can be evaluated independently of external services", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "erafield-release-gate-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const write = (relative, value) => {
    const file = path.join(dir, relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, value);
  };
  assert.equal(releaseBlockers(dir).length, 8);
  const pkg = { name: "erafield", build: {
    appId: "io.github.erafield.erafield", productName: "Erafield", publish: null,
    nsis: { artifactName: "Erafield-Setup.${ext}" }, directories: { output: "release" },
  }};
  write("package.json", JSON.stringify(pkg));
  for (const file of REQUIRED_SEEDS) write(file, "{}");
  write(RUNTIME_ACCEPTANCE, "// controlled prerequisite fixture only");
  write(ACCEPTANCE_RECORD, JSON.stringify({
    status: "approved", reviewedBy: "fixture", evidence: { runtime: "fixture", geography: "fixture", packaging: "fixture" },
  }));
  assert.deepEqual(releaseBlockers(dir), []);
  pkg.build.publish = [{ provider: "generic", url: "https://example.invalid" }];
  write("package.json", JSON.stringify(pkg));
  assert.match(releaseBlockers(dir).join("\n"), /Inherited installer update/);
  fs.rmSync(path.join(dir, REQUIRED_SEEDS[0]));
  assert.match(releaseBlockers(dir).join("\n"), /Missing required geographic seed/);
  write(ACCEPTANCE_RECORD, "{malformed");
  assert.match(releaseBlockers(dir).join("\n"), /acceptance is not recorded/);
});
