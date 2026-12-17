import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { releaseBlockers, REQUIRED_SEEDS, ACCEPTANCE_RECORD, RUNTIME_ACCEPTANCE } from "../scripts/erafield-release-preflight.mjs";

const root = new URL("../", import.meta.url);
const workflowPath = ".github/workflows/erafield-private-release.yml";
const read = relative => fs.readFileSync(new URL(relative, root), "utf8").replace(/\r\n/g, "\n");

test("only the reviewed erafield workflows are active", () => {
  assert.deepEqual(fs.readdirSync(new URL(".github/workflows/", root)).sort(), ["erafield-beta-release.yml", "erafield-deploy-website.yml", "erafield-private-release.yml", "erafield-stable-release.yml", "erafield-weekly-beta.yml"]);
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

test("weekly checks run the full beta suite independently of installer jobs", () => {
  const text = read(".github/workflows/erafield-weekly-beta.yml");
  assert.match(text, /^on:\n {2}schedule:\n {4}- cron: "17 5 \* \* 0"\n {6}timezone: Europe\/Riga\n {2}workflow_dispatch:\n\npermissions:\n {2}contents: read$/m);
  assert.match(text, /github\.event\.repository\.private == true && github\.ref == 'refs\/heads\/main'/);
  assert.match(text, /runs-on: windows-latest/);
  assert.match(text, /ref: refs\/heads\/beta\n +persist-credentials: false/);
  assert.match(text, /run: npm test\n +env:\n +TEMP: \$\{\{ runner\.temp \}\}\n +TMP: \$\{\{ runner\.temp \}\}/);
  assert.doesNotMatch(text, /secrets\.|self-hosted|environment:|write|continue-on-error|test:beta|--publish|gh release/i);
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

test("website publication is manual and confined to the independent Pages project", () => {
  const text = read(".github/workflows/erafield-deploy-website.yml");
  const triggers = text.slice(text.indexOf("\non:\n"), text.indexOf("\npermissions:\n"));
  assert.match(triggers, /^\non:\n  workflow_dispatch:\n*$/);
  assert.match(text, /github\.repository == 'erafield\/erafield' && github\.event\.repository\.private == true && github\.ref == 'refs\/heads\/main'/);
  assert.match(text, /^permissions:\n  contents: read$/m);
  assert.match(text, /persist-credentials: false/);
  assert.doesNotMatch(text, /uses: [^\n@]+@(?![a-f0-9]{40}\b)/);
  assert.doesNotMatch(text, /contents: write|deployments: write|continue-on-error:|npm run build|fetch-map-assets|dist-site|open-historia/i);
  assert.match(text, /node --test server\/erafieldRelease\.test\.js/);
  assert.match(text, /wrangler@4\.170\.0/);
  assert.match(text, /CLOUDFLARE_ACCOUNT_ID: \$\{\{ secrets\.CLOUDFLARE_ACCOUNT_ID \}\}/);
  assert.match(text, /CLOUDFLARE_API_TOKEN: \$\{\{ secrets\.CLOUDFLARE_API_TOKEN \}\}/);
  assert.match(text, /wrangler pages deploy "\$GITHUB_WORKSPACE\/erafield-site" --project-name=erafield --branch=main/);
  assert.ok(text.indexOf("node --test server/erafieldRelease.test.js") < text.indexOf("wrangler pages deploy"));
  assert.ok(text.indexOf("Install deployment CLI") < text.indexOf("CLOUDFLARE_API_TOKEN:"));
});

test("only the explicitly approved standalone landing page can enter the public upload", () => {
  const dir = new URL("erafield-site/", root);
  assert.ok(fs.lstatSync(new URL("erafield-site", root)).isDirectory());
  const files = fs.readdirSync(dir, { withFileTypes: true });
  assert.deepEqual(files.map(file => file.name), ["index.html"]);
  assert.ok(files[0].isFile(), "public index must be a regular file, not a symlink");
  const html = read("erafield-site/index.html");
  assert.match(html, /^\s*<!doctype html>/i);
  assert.match(html, /<\/html>\s*$/i);
  assert.ok(fs.statSync(new URL("index.html", dir)).size <= 25 * 1024 * 1024);
});

test("stable release checks are manual, exact-ref-bound and nonpublishing", () => {
  for (const [channel, label, branch] of [["stable", "Stable", "main"]]) {
    const text = read(".github/workflows/erafield-" + channel + "-release.yml");
    assert.ok(text.includes("name: erafield " + label + " Release\n"));
    const triggers = text.slice(text.indexOf("\non:\n"), text.indexOf("\npermissions:\n"));
    assert.match(triggers, /^\non:\n  workflow_dispatch:/);
    assert.doesNotMatch(triggers, /^ {2}(push|pull_request|schedule|release|workflow_run|workflow_call):/m);
    assert.match(text, /^permissions:\n  contents: read$/m);
    assert.match(text, /github\.repository == 'erafield\/erafield' && github\.event\.repository\.private == true && github\.event_name == 'workflow_dispatch'/);
    assert.ok(text.includes("$env:GITHUB_REF -cne 'refs/heads/" + branch + "'"));
    assert.ok(text.includes("$env:REVIEWED_COMMIT -cne $env:GITHUB_SHA"));
    assert.ok(text.indexOf("Require exact reviewed") < text.indexOf("actions/checkout@"));
    assert.match(text, /persist-credentials: false/);
    assert.match(text, /npm ci --no-audit --no-fund --ignore-scripts/);
    assert.match(text, /node scripts\/erafield-package\.mjs --check/);
    assert.ok(text.indexOf("Require independent release tooling") < text.indexOf("npm ci"));
    assert.ok(text.indexOf("node scripts/erafield-release-preflight.mjs") < text.indexOf("node scripts/erafield-package.mjs --check"));
    assert.match(text, /throw 'Release publication is not configured/);
    assert.doesNotMatch(text, /secrets\.|contents: write|continue-on-error:|fetch-fmg|fetch-map-assets|package-desktop\.mjs|electron-builder|gh release|wrangler|--publish/i);
    assert.doesNotMatch(text, /uses: [^\n@]+@(?![a-f0-9]{40}\b)/);
    assert.equal((text.match(/uses: actions\/upload-artifact@/g)||[]).length,1);
    assert.match(text, /path: erafield-build-receipt\.json/);
    assert.match(text, /published = \$false/);
  }
});

test("beta dispatch on main offers the same switch but cannot build or publish",()=>{
 const text=read(".github/workflows/erafield-beta-release.yml");
 assert.match(text,/^name: Desktop beta installers\non:\n  workflow_dispatch:/);
 assert.match(text,/options:\n +- windows-draft\n +- all-platforms\n +default: windows-draft/);
 assert.match(text,/publish:\n        type: boolean/);
 assert.match(text,/default: false/);
 assert.match(text,/Select the beta branch/);
 assert.match(text,/exit 1/);
 assert.doesNotMatch(text,/contents: write|secrets\.|self-hosted|uses:|pull_request|push:/);
});
