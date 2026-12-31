// Build a stable candidate from beta. No credentials, writes or network calls here.
import assert from "node:assert/strict";
import {parseGameVersion, versionOrder} from "../src/runtime/erafieldVersion.js";
import {selectBeta, windowsUnsignedWarning} from "../electron/erafieldReleaseVerification.mjs";
import {latest, checkLanding} from "./stable/inputs.mjs";

export const files = ["package.json", "package-lock.json", "erafield-site/index.html"];
const base = "https://github.com/erafield/erafield/releases/";
const platforms = ["exe", "command", "run"];
const oldCopy = "Browser access is password-protected. The stable desktop release is pending.";
const publicCopy = "Play the stable version in your browser or download it for desktop.";
const numeric = v => typeof v === "string" && !!parseGameVersion(v, "stable");

function once(text, before, after) {
  const pos = text.indexOf(before);
  assert(pos >= 0 && pos === text.lastIndexOf(before), "Expected one occurrence of " + before.slice(0, 100));
  return text.slice(0, pos) + after + text.slice(pos + before.length);
}

export function identity(source, channel) {
  const pkg = JSON.parse(source[files[0]]);
  const lock = JSON.parse(source[files[1]]);
  const root = lock.packages?.[""];
  assert(pkg.name === "erafield" && pkg.private === true && pkg.erafieldChannel === channel &&
    numeric(pkg.version) && lock.name === pkg.name && root?.name === pkg.name &&
    lock.version === pkg.version && root.version === pkg.version, "Channel or package/lock mismatch on " + channel);
  return pkg.version;
}

function stamp(source, v) {
  const old = identity(source, "beta");
  const field = '"version": "' + old + '"';
  const next = '"version": "' + v + '"';
  const pkg = once(once(source[files[0]], '\n  ' + field, '\n  ' + next),
    '"erafieldChannel": "beta"', '"erafieldChannel": "stable"');
  const lock = source[files[1]];
  const prefix = lock.slice(0, lock.indexOf('"dependencies":'));
  assert(prefix.length > 0 && prefix.length < 1024, "Unexpected lockfile structure");
  const patched = once(once(prefix, '\n  ' + field, '\n  ' + next), '\n      ' + field, '\n      ' + next);
  return {[files[0]]: pkg, [files[1]]: patched + lock.slice(prefix.length)};
}

export function landing(html, stable, beta) {
  assert(numeric(stable) && numeric(beta), "Expected numeric release versions");
  const maps = s => [...s.matchAll(/href="([^"]+\/erafield-geo-[a-f0-9]{64}-\d+\.part)"/g)].map(m => m[1]);
  const keep = maps(html);
  assert(keep.length===9 && new Set(keep).size===9 && keep.every(url=>url.startsWith(base+"download/beta-v0.2.3/erafield-geo-")), "Unexpected map link inventory");
  if (html.includes(oldCopy)) html = once(html, oldCopy, publicCopy);
  assert(html.includes(publicCopy) && html.includes('href="/play"'), "Review the public play link and copy");
  if (html.includes('<section id="stable-install" hidden>'))
    html = once(html, '<section id="stable-install" hidden>', '<section id="stable-install">');
  assert(html.includes('<section id="stable-install">'), "Missing stable installer section");
  for (const [label, channel, version, tag] of [["Stable","stable",stable,"v"],["Beta","beta",beta,"beta-v"]]) {
    const old = html.match(new RegExp("<h3>" + label + " ([0-9.]+)</h3>"))?.[1];
    assert(numeric(old), "Review " + label + " download heading");
    if (channel === "stable")
      html = once(html, "<p>" + windowsUnsignedWarning(old) + "</p>", "<p>" + windowsUnsignedWarning(version) + "</p>");
    html = once(html, "<h3>" + label + " " + old + "</h3>", "<h3>" + label + " " + version + "</h3>");
    for (const ext of platforms) {
      const url = v => 'href="' + base + "download/" + tag + v + "/erafield-" + channel + "-" + v + "-setup." + ext + '"';
      html = once(html, url(old), url(version));
    }
    const notes = v => 'href="' + base + "tag/" + tag + v + '"';
    html = once(html, notes(old), notes(version));
  }
  assert.deepEqual(maps(html), keep);
  checkLanding(html, stable);
  return html;
}

function requireAssets(release, names) {
  for (const name of names) {
    const hits = release?.assets?.filter(a => a.name === name);
    assert(hits?.length === 1 && hits[0].state === "uploaded" && hits[0].size > 0,
      "Missing or incomplete release asset " + name);
  }
}

export function plan({source, main, releases, version}) {
  assert(numeric(version), "Supply a stable version such as 1.0.0");
  const beta = identity(source, "beta");
  const current = identity(main, "stable");
  const prev = latest(releases, version);
  assert(!releases.some(r => !r.draft && r.tag_name === "v" + version), "Stable version already exists");
  assert(versionOrder(version, current) >= 0 && (!prev || versionOrder(version, prev.tag_name.slice(1)) > 0),
    "Stable must advance past its published predecessor without rolling back main");
  const published = selectBeta(releases, "fresh");
  assert(numeric(published) && versionOrder(beta, published) >= 0, "Missing published beta or stale beta branch");
  const byTag = tag => releases.find(r => !r.draft && r.tag_name === tag);
  const receipts = ["release-manifest.json", "release-manifest.sig"];
  const installers = (name, v) => platforms.map(ext => "erafield-" + name + "-" + v + "-setup." + ext);
  requireAssets(byTag("beta-v" + published), [...installers("beta", published), ...receipts, "desktop-index.json", "desktop-index.sig"]);
  if (prev) requireAssets(prev, [...installers("stable", prev.tag_name.slice(1)), ...receipts, "stable-review.json"]);
  requireAssets(byTag("beta-build-inputs-v1"), ["base.tar.gz"]);
  const html = landing(source[files[2]], version, published);
  for (const [,tag,name] of html.matchAll(/href="https:\/\/github\.com\/erafield\/erafield\/releases\/download\/(beta-v[0-9.]+)\/(erafield-geo-[a-f0-9]{64}-\d+\.part)"/g))
    requireAssets(byTag(tag), [name]);
  const result = {...stamp(source, version), [files[2]]: html};
  assert.equal(identity(result, "stable"), version);
  return {result, beta, published, predecessor: prev?.tag_name ?? null};
}

// Only previously generated channel/version edits can be resolved automatically.
// Stop on any other main-only work, even if Git would have merged it cleanly.
export function checkDivergence(paths, ancestor, main) {
  assert(paths.every(p => files.includes(p)), "Integrate main-only changes into beta before promotion");
  if (!paths.length) return;
  const stable = identity(main, "stable");
  const published = main[files[2]].match(/<h3>Beta ([0-9.]+)<\/h3>/)?.[1];
  const expected = {...stamp(ancestor, stable), [files[2]]: landing(ancestor[files[2]], stable, published)};
  for (const p of files) assert(expected[p] === main[p], "Unexpected main edits in " + p + ". Reconcile before promotion.");
}
