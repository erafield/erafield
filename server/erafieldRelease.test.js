import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { releaseBlockers, REQUIRED_SEEDS, ACCEPTANCE_RECORD, RUNTIME_ACCEPTANCE } from "../scripts/erafield-release-preflight.mjs";

import { packagingBlockers, ASSEMBLY_BLOCKER } from "../scripts/erafield-package.mjs";

const root = new URL("../", import.meta.url);
const workflowPath = ".github/workflows/erafield-private-release.yml";
const read = relative => fs.readFileSync(new URL(relative, root), "utf8").replace(/\r\n/g, "\n");

test("only the reviewed erafield workflow files are active", () => {
  assert.deepEqual(fs.readdirSync(new URL(".github/workflows/", root)).sort(), ["erafield-beta-release.yml", "erafield-beta-tests.yml", "erafield-deploy-website.yml", "erafield-private-release.yml", "erafield-stable-release.yml", "erafield-weekly-beta.yml"]);
  const text = read(workflowPath);
  const triggers = text.slice(text.indexOf("\non:\n"), text.indexOf("\npermissions:\n"));
  assert.match(triggers, /^\non:\n {2}workflow_dispatch:/);
  assert.doesNotMatch(triggers, /^\s{2}(push|pull_request|schedule|release|workflow_run):/m);
  assert.match(text, /\(github\.repository == 'erafield\/erafield' \|\| github\.repository == 'erafield\/erafield-internal'\) && github\.event\.repository\.private == true && github\.ref == 'refs\/heads\/main'/);
  assert.match(text, /^permissions:\n {2}contents: read$/m);
  assert.match(text, /persist-credentials: false/);
  assert.doesNotMatch(text, /secrets\.|gh release|wrangler|signpath|contents: write|continue-on-error:|--publish (always|onTag|onTagOrDraft)/i);
  assert.doesNotMatch(text, /uses: [^\n@]+@(?![a-f0-9]{40}\b)/);
});

test("main schedules the full beta suite with only the two reviewed read-only downloads", () => {
  const text = read(".github/workflows/erafield-weekly-beta.yml");
  assert.match(text, /^on:\n {2}schedule:\n {4}- cron: "17 5 \* \* 0"\n {6}timezone: Europe\/Riga\n {2}workflow_dispatch:\n\npermissions:\n {2}contents: read$/m);
  assert.match(text, /\(github\.repository == 'erafield\/erafield' \|\| github\.repository == 'erafield\/erafield-internal'\) && github\.event\.repository\.private == true && github\.ref == 'refs\/heads\/main'/);
  assert.match(text, /runs-on: windows-latest/);
  assert.match(text, /ref: refs\/heads\/beta\n +persist-credentials: false/);
  assert.match(text, /run: npm test\n +env:\n +TEMP: \$\{\{ runner\.temp \}\}\n +TMP: \$\{\{ runner\.temp \}\}/);
  assert.deepEqual(text.split("\n").filter(line => /\bgh\s/i.test(line)).map(line => line.trim()), [
    'gh release download beta-build-inputs-v1 --repo $env:GITHUB_REPOSITORY --pattern base.tar.gz --dir "$env:RUNNER_TEMP"',
    "gh release download beta-v0.1.8 --repo $env:GITHUB_REPOSITORY --pattern 'erafield-geo-*.part' --dir $maps"
  ]);
  assert.match(text, /Get-FileHash -LiteralPath \$archive -Algorithm SHA256\)\.Hash -ne \$pin/);
  assert.match(text, /Get-FileHash \$manifest -Algorithm SHA256\)\.Hash -ne '[a-f0-9]{64}'/);
  assert.match(text, /Get-FileHash -LiteralPath \$file -Algorithm SHA256\)\.Hash -ne \$asset\.sha256/);
  assert.doesNotMatch(text, /secrets\.|self-hosted|environment:|:\s*write\b|continue-on-error|test:beta|--publish/i);
  assert.doesNotMatch(text, /uses: [^\n@]+@(?![a-f0-9]{40}\b)/);
});

test("installer branch preserves release gates and cannot publish an update", () => {
  const text = read(workflowPath);
  const at = part => {
    const i = text.indexOf(part);
    assert.ok(i >= 0, part);
    return i;
  };
  assert.ok(at("run: node scripts/erafield-release-preflight.mjs") < at("run: node scripts/erafield-package.mjs --win"));
  assert.ok(at("run: node scripts/erafield-package.mjs --win") < at("run: npm ci"));
  assert.match(text, /if: inputs.target == 'validate'\n {8}run: npm ci --no-audit --no-fund --ignore-scripts/);
  assert.match(text, /node scripts\/erafield-compile-desktop\.mjs/);
  assert.doesNotMatch(text, /fetch-fmg|fetch-map-assets|stamp-channel|build-speech-helpers|package-desktop\.mjs|electron-builder|release\/.*\.exe/);
  assert.match(text, /default: validate/);
  assert.match(text, /name: Upload compilation receipt \(not a runnable game\)/);
  assert.match(text, /runtimeAccepted = \$false/);
  assert.equal((text.match(/uses: actions\/upload-artifact@/g) || []).length, 1);
  assert.match(text, /path: erafield-build-receipt\.json/);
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
  const pkg = JSON.parse(read("package.json"));
  write("package.json", JSON.stringify(pkg));
  write("package-lock.json", JSON.stringify({ name: "erafield", packages: { "": { name: "erafield" } } }));
  for (const relative of ["build-erafield/icon.png", "build-erafield/installer.nsh", "scripts/erafield-before-pack.cjs"]) write(relative, "synthetic resource");
  for (const file of REQUIRED_SEEDS) write(file, "{}");
  write(RUNTIME_ACCEPTANCE, "// controlled prerequisite fixture only");
  write(ACCEPTANCE_RECORD, JSON.stringify({
    status: "approved", reviewedBy: "fixture", evidence: { runtime: "fixture", geography: "fixture", packaging: "fixture" },
  }));
  assert.deepEqual(releaseBlockers(dir), []);
  assert.deepEqual(packagingBlockers(dir), [ASSEMBLY_BLOCKER]);
  write("electron/erafieldDesktopGate.cjs", "// quarantine fixture");
  assert.match(releaseBlockers(dir).join("\n"), /Desktop boot remains quarantined/);
  fs.rmSync(path.join(dir, "electron/erafieldDesktopGate.cjs"));
  assert.deepEqual(releaseBlockers(dir), []);
  pkg.build.publish = [{ provider: "generic", url: "https://example.invalid" }];
  write("package.json", JSON.stringify(pkg));
  assert.match(releaseBlockers(dir).join("\n"), /Inherited installer update/);
  fs.rmSync(path.join(dir, REQUIRED_SEEDS[0]));
  assert.match(releaseBlockers(dir).join("\n"), /Missing required geographic seed/);
  write(ACCEPTANCE_RECORD, "{malformed");
  assert.match(releaseBlockers(dir).join("\n"), /acceptance is not recorded/);
});

test("website publication uses one manual/reusable main workflow and always stages the complete site", () => {
  const text = read(".github/workflows/erafield-deploy-website.yml");
  const triggers = text.slice(text.indexOf("\non:\n"), text.indexOf("\npermissions:\n"));
  assert.match(triggers, /^\non:\n {2}workflow_dispatch:\n/);
  assert.match(triggers, /^ {2}workflow_call:$/m);
  assert.doesNotMatch(triggers, /^ {2}(push|pull_request|schedule|release|workflow_run):/m);
  assert.match(text, /\(github\.repository == 'erafield\/erafield' \|\| github\.repository == 'erafield\/erafield-internal'\) && github\.event\.repository\.private == true && github\.ref == 'refs\/heads\/main'/);
  assert.match(text, /^permissions:\n {2}contents: read$/m);
  assert.match(text, /persist-credentials: false/);
  assert.doesNotMatch(text, /uses: [^\n@]+@(?![a-f0-9]{40}\b)/);
  assert.doesNotMatch(text, /contents: write|deployments: write|continue-on-error:|npm run build|fetch-map-assets|dist-site|open-historia/i);
  assert.match(text, /environment: erafield-website-production/);
  assert.match(text, /group: erafield-website-production/);
  assert.match(text, /node --test server\/erafieldRelease\.test\.js server\/erafieldReleaseDelivery\.test\.js server\/erafieldWebsiteDelivery\.test\.js/);
  assert.match(text, /\$REVIEWED_COMMIT" == "\$GITHUB_SHA"/);
  assert.match(text, /mode:\n[\s\S]*?website-update[\s\S]*?stable-release/);
  assert.equal((text.match(/node scripts\/erafield-play-probe\.mjs "\$live"/g)||[]).length,2);
  assert.match(text,/node scripts\/erafield-play-probe\.mjs "\$WEB_WORK\/live-after-\$n\.json"/);
  assert.match(read("scripts/erafield-play-probe.mjs"),/https:\/\/erafield\.net/);
  assert.match(read("scripts/erafield-play-probe.mjs"),/\/play\/assets\/erafield-build\.json/);
  assert.match(text,/cp scripts\/erafield-play-gate\.mjs "\$WEB_WORK\/delivery\/site\/_worker\.js"/);
  assert.match(text, /gh release view "\$tag" --repo "\$GITHUB_REPOSITORY" --json tagName,isDraft,isPrerelease/);
  assert.match(text, /gh release download "\$tag" --repo "\$GITHUB_REPOSITORY" --pattern 'erafield-web-site-\*\.zip'/);
  assert.match(text, /wrangler@4\.170\.0/);
  assert.match(text, /CLOUDFLARE_ACCOUNT_ID: \$\{\{ secrets\.CLOUDFLARE_ACCOUNT_ID \}\}/);
  assert.match(text, /CLOUDFLARE_API_TOKEN: \$\{\{ secrets\.CLOUDFLARE_API_TOKEN \}\}/);
  assert.match(text, /wrangler pages deploy "\$WEB_WORK\/delivery\/site" --project-name=erafield --branch=main/);
  assert.doesNotMatch(text, /wrangler pages deploy "\$GITHUB_WORKSPACE\/erafield-site"/);
  const position = part => { const i=text.indexOf(part);assert.ok(i>=0,part);return i; };
  assert.ok(position("npm ci --no-audit --no-fund --ignore-scripts") < position("node --test server/erafieldRelease.test.js"));
  assert.match(text,/deploy:\n    needs: test/);
  assert.ok(position("node --test server/erafieldRelease.test.js") < position("gh release download"));
  assert.ok(position("erafield-website-delivery.mjs stage") < position("Install deployment CLI"));
  assert.ok(position("erafield-website-delivery.mjs check") < position("erafield-play-probe.mjs --policy"));
  assert.ok(position("erafield-play-probe.mjs --policy") < position("cp scripts/erafield-play-gate.mjs"));
  assert.ok(position("cp scripts/erafield-play-gate.mjs") < position("wrangler pages deploy"));
  assert.ok(position("wrangler pages deploy") < position("erafield-website-delivery.mjs live"));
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

test("stable validation is manual, exact-ref-bound and isolated from protected publication", () => {
  for (const [channel, label, branch] of [["stable", "Stable", "main"]]) {
    const text = read(".github/workflows/erafield-" + channel + "-release.yml");
    assert.ok(text.includes("name: erafield " + label + " Release\n"));
    const triggers = text.slice(text.indexOf("\non:\n"), text.indexOf("\npermissions:\n"));
    assert.match(triggers, /^\non:\n {2}workflow_dispatch:/);
    assert.doesNotMatch(triggers, /^ {2}(push|pull_request|schedule|release|workflow_run|workflow_call):/m);
    assert.match(text, /^permissions:\n {2}contents: read$/m);
    assert.match(text, /\(github\.repository == 'erafield\/erafield' \|\| github\.repository == 'erafield\/erafield-internal'\) && github\.event\.repository\.private == true && github\.event_name == 'workflow_dispatch'/);
    assert.ok(text.includes("github.ref == 'refs/heads/" + branch + "'"));
    assert.ok(text.includes("github.repository_id == '1481630439'"));
    assert.ok(text.includes("(git rev-parse HEAD).Trim() -cne $env:GITHUB_SHA"));
    assert.ok(text.indexOf("github.ref ==") < text.indexOf("actions/checkout@"));
    assert.match(text, /persist-credentials: false/);
    assert.match(text, /npm ci --no-audit --no-fund --ignore-scripts/);
    const [checks,afterChecks] = text.split("\n  site_preflight:\n");
    const [preflight,privileged] = afterChecks.split("\n  release:\n");
    assert.ok(text.indexOf("Require independent release tooling") < text.indexOf("npm ci"));
    assert.doesNotMatch(checks,/secrets\.|contents: write|environment:|gh release|wrangler|--publish/);
    assert.doesNotMatch(text,/continue-on-error:|fetch-fmg|fetch-map-assets|package-desktop\.mjs|electron-builder|secrets: inherit/);
    assert.match(checks,/publish:[\s\S]*?default: false/);
    assert.doesNotMatch(text,/deploy_play|inputs\.target/);
    assert.match(preflight,/needs: validate\n    if: inputs\.publish && needs\.validate\.outputs\.mode == 'publish'/);
    assert.match(preflight,/environment: erafield-website-production/);
    assert.match(preflight,/node scripts\/erafield-play-probe\.mjs --policy/);
    assert.doesNotMatch(preflight,/contents: write|wrangler|npm /);
    assert.match(privileged,/needs: \[validate, site_preflight\]/);
    assert.match(privileged,/needs\.validate\.result == 'success' .*inputs\.publish && needs\.validate\.outputs\.mode == 'publish' && needs\.site_preflight\.result == 'success'/);
    assert.match(privileged,/environment: erafield-stable-release/);
    assert.match(privileged,/check-draft\) node scripts\/erafield-stable-release\.mjs check-draft/);
    assert.match(privileged,/publish\)[\s\S]*?node scripts\/erafield-stable-release\.mjs publish/);
    assert.equal(text.match(/contents: write/g)?.length,1);
    assert.doesNotMatch(privileged,/npm |download-artifact|git push|--clobber/);
    assert.match(privileged,/website:\n    needs: release\n    if: inputs\.publish && needs\.release\.result == 'success'/);
    assert.match(privileged,/manifest_sha256: \$\{\{ needs\.release\.outputs\.manifest_sha256 \}\}/);
    assert.match(privileged,/uses: \.\/\.github\/workflows\/erafield-deploy-website.yml/);
    assert.match(privileged,/release_version: \$\{\{ needs\.release\.outputs\.version \}\}/);
    assert.doesNotMatch(text, /uses: [^\n@]+@(?![a-f0-9]{40}\b)/);
    assert.equal((text.match(/uses: actions\/upload-artifact@/g)||[]).length,1);
    assert.match(text, /path: erafield-build-receipt\.json/);
    assert.match(text, /published = \$false/);
  }
});

test("beta PRs cannot reach a release runner or obtain write privileges",()=>{
  const pr=read(".github/workflows/erafield-beta-tests.yml");
  assert.match(pr,/pull_request:\n {4}branches: \[beta\]/);
  assert.match(pr,/contents: read/);
  assert.match(pr,/npm run test:beta -- .*base.sha/);
  assert.doesNotMatch(pr,/self-hosted|secrets\.|write|pull_request_target|environment:|continue-on-error/);
  const wf=read(".github/workflows/erafield-beta-release.yml");
  assert.match(wf,/^name: Desktop beta installers\non:\n {2}workflow_dispatch:/);
  assert.doesNotMatch(wf,/pull_request|push:|continue-on-error|secrets\.|fetch-map-assets|fetch-fmg/);
  assert.match(wf,/default: false/);
  assert.match(wf,/github\.event\.repository\.private == true/);
  assert.match(wf,/GITHUB_REF -cne 'refs\/heads\/beta'/);
  assert.match(wf,/authorize:\n    needs: test/);
  assert.match(wf,/build:\n    needs: \[test, authorize\]/);
  for(const target of ["win32-x64","darwin-arm64","linux-x64"])assert.ok(wf.includes("target: "+target+"}"));
  assert.match(wf,/publish:\n {4}needs: \[test, verify\]\n {4}if: inputs\.publish && github\.ref == 'refs\/heads\/beta'/);
  const [matrix,windows]=wf.split("\n  windows-draft:\n");
  assert.match(matrix,/options:\n +- all-platforms\n +- windows-draft\n +default: all-platforms/);
  assert.doesNotMatch(matrix,/self-hosted|environment:|SIGNING_KEY|BETA_WINDOWS|SIGNPATH|GITHUB_ACTOR_ID/);
  assert.match(matrix,/install:\n    needs: \[test, build\]/);
  assert.match(matrix,/verify:\n    needs: \[test, install\]/);
  assert.equal(matrix.match(/id-token: write/g)?.length,2);
  assert.equal(matrix.match(/contents: write/g)?.length,1);
  assert.match(windows,/^ +needs: test\n +if: github\.ref == 'refs\/heads\/beta' && github\.event\.repository\.private == true && inputs.route == 'windows-draft'/);
  assert.match(windows,/runs-on: ubuntu-latest/);
  assert.match(windows,/ERAFIELD_PUBLISH: \$\{\{ inputs\.publish \}\}\n +run: node scripts\/erafield-windows-draft\.mjs actions/);
  assert.equal(windows.match(/contents: write/g)?.length,1);
  assert.equal(windows.match(/run:/g)?.length,1);
  assert.doesNotMatch(windows,/self-hosted|environment:|npm ci|signer|download-artifact/);
  assert.ok(wf.indexOf("contents: write")>wf.indexOf("needs: [test, verify]"));
  // The hosted Windows account can expose an 8.3 alias through TEMP or TMP.
  for (const [workflow, count] of [[pr, 1], [wf, 2]]) {
    const steps = workflow.split(/^ {6}- /m).filter(step => step.startsWith("run: npm run test:beta"));
    assert.equal(steps.length, count);
    for (const step of steps) {
      assert.match(step, /^ {8}env:\n {10}TEMP: \$\{\{ runner\.temp \}\}\n {10}TMP: \$\{\{ runner\.temp \}\}$/m);
    }
  }
  for(const text of [wf,pr]){
    assert.doesNotMatch(text,/uses: [^\n@]+@(?![a-f0-9]{40}\b)/);
    assert.equal(text.match(/actions\/checkout@/g).length,text.match(/persist-credentials: false/g).length);
  }
});
