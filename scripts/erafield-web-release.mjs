import {normalizeGameBuildIdentity} from "../src/runtime/erafieldVersion.js";

const repository = "https://github.com/erafield/erafield-public";

export function sourceOffer(revision) {
  if (!/^[a-f0-9]{40}$/.test(revision)) throw Error("Missing browser source revision.");
  return '<link rel="alternate" type="text/html" title="AGPL-3.0 source code" href="' +
    repository + '/tree/source-' + revision + '">';
}

// Check the actual files selected for delivery, including landing-only updates.
// Public readability of the matching tree is a separate launch check.
export function checkSourceOffer(landing, html, revision) {
  if (!/<a\b[^>]*\bhref="https:\/\/github\.com\/erafield\/erafield-public"[^>]*>/i.test(landing.toString("utf8")))
    throw Error("Landing page is missing the erafield source link.");
  if (!html.includes(sourceOffer(revision)))
    throw Error("Browser source link must match the reviewed release commit.");
}

// Only the checked --stable assembly supplies the requested revision. Check it
// a second time against Vite's own reading of the source tree and package.
export function releaseBrowserBuild(build, mode, env) {
  const revision = env.ERAFIELD_BROWSER_RELEASE_COMMIT;
  if (revision === undefined) return false;
  const id = normalizeGameBuildIdentity(build);
  if (mode !== "web" || id?.platform !== "web" || id.channel !== "stable" ||
      id.sourceState !== "clean" || id.sourceCommit !== revision ||
      env.ERAFIELD_CONNECTED_PREVIEW === "1" || env.ERAFIELD_PLAY_PROVIDERS !== "restricted")
    throw Error("Connected browser release requires the exact clean stable web revision and restricted providers.");
  return true;
}
