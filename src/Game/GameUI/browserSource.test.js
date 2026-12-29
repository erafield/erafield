import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { buildSync } from "esbuild";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

const require = createRequire(import.meta.url);
const read = path => fs.readFileSync(new URL(path, import.meta.url), "utf8");
const repository = "https://github.com/erafield/erafield";
const commit = "16d04095c379741e248d156ba67d59ba4072ff0f";
const stableWeb = {
  schemaVersion: 1, gameVersion: "1.0.0", channel: "stable", stage: "stable",
  platform: "web", build: "7", sourceState: "clean", sourceCommit: commit, baseCommit: commit,
};

function compile(entry, env, origin = "http://127.0.0.1:4179") {
  const { outputFiles } = buildSync({
    entryPoints: [fileURLToPath(new URL(entry, import.meta.url))],
    bundle: true,
    external: ["react"],
    format: "cjs",
    loader: { ".css": "empty" },
    define: {
      "import.meta.env": JSON.stringify(env),
      "globalThis.location": JSON.stringify({ origin }),
    },
    write: false,
  });
  const bundled = { exports: {} };
  new Function("require", "module", "exports", outputFiles[0].text)(require, bundled, bundled.exports);
  return bundled.exports;
}

const BrowserSource = compile("./BrowserSource.jsx", { VITE_ERAFIELD_BUILD_IDENTITY: stableWeb }).default;
const render = props => renderToStaticMarkup(React.createElement(BrowserSource, props));
const hrefs = html => Array.from(html.matchAll(/\bhref="([^"]+)"/g), match => match[1]);

test("the compiled stable web identity links both the repository and the matching source tree", () => {
  for (const placement of ["rail", "mobile"]) {
    const markup = render({ placement });
    assert.deepEqual(hrefs(markup), [repository, repository + "/tree/" + commit]);
    assert.ok(markup.includes('data-placement="' + placement + '"'));
    assert.match(markup, /Source code/);
    assert.match(markup, /AGPL-3\.0/);
    assert.match(markup, /Source for this build/);
    assert.equal(markup.match(/rel="noopener noreferrer" target="_blank"/g)?.length, 2);
  }
});

test("only a clean stable web identity can supply the matching revision", () => {
  const otherBuilds = [
    null,
    { ...stableWeb, platform: "desktop" },
    { ...stableWeb, stage: "beta", channel: "beta" },
    { ...stableWeb, sourceState: "modified", sourceCommit: null },
    { ...stableWeb, sourceState: "unknown", sourceCommit: null, baseCommit: null },
    { ...stableWeb, sourceCommit: commit.slice(0, 7) },
    { ...stableWeb, sourceCommit: "https://wrong.example/tree", baseCommit: "https://wrong.example/tree" },
    { ...stableWeb, baseCommit: "0".repeat(40) },
  ];
  for (const identity of otherBuilds) {
    assert.deepEqual(hrefs(render({ placement: "rail", identity })), [repository]);
  }
});

test("the landing page links source and licensing and the library mounts links outside account controls", () => {
  const landing = read("../../../erafield-site/index.html");
  const footer = landing.match(/<footer\b[^>]*>[\s\S]*?<\/footer>/)?.[0];
  assert.ok(footer);
  const credits = footer.match(/<p id="foundations">[\s\S]*?<\/p>/)?.[0];
  assert.ok(credits);
  assert.deepEqual(hrefs(credits), [
    "https://openhistoria.com/", "https://www.gnu.org/licenses/agpl-3.0.html", repository,
  ]);
  assert.match(credits, />GNU Affero General Public License v3\.0 \(AGPL-3\.0\)<\/a> or later\./);
  assert.match(credits, /<a [^>]+>Source code<\/a>/);
  assert.equal((credits.match(/target="_blank" rel="noopener noreferrer"/g) ?? []).length, 3);

  const library = read("./libraryBar.jsx");
  assert.match(library, /\{PRIVATE_BUILD&&!PRIVATE_DESKTOP_BUILD&&<BrowserSource placement="rail"\/>\}/);
  assert.match(library, /<BrowserSource placement="mobile"\/>\}\s*\{landingAccount\}/);
});

test("the header, hero and closing Play controls link directly to the browser game", () => {
  const landing = read("../../../erafield-site/index.html");
  const areas = [
    landing.match(/<header role="banner">[\s\S]*?<\/header>/)?.[0],
    landing.match(/<section\b[^>]*aria-labelledby="hero-title"[^>]*>[\s\S]*?<\/section>/)?.[0],
    landing.match(/<section\b[^>]*aria-labelledby="start-title"[^>]*>[\s\S]*?<\/section>/)?.[0],
  ];
  const latest = repository + "/releases/latest";
  const anchors = [...landing.matchAll(/<a\b[^>]*\bhref="([^"]+)"/g)].map(match => match[1]);
  for (const target of ["/play", latest]) {
    assert.equal(anchors.filter(href => href === target).length, 3, target);
  }
  for (const area of areas) {
    assert.ok(area);
    const links = area.match(/<a\b[^>]*>[\s\S]*?<\/a>/g) ?? [];
    const play = links.find(link => link.includes('href="/play"'));
    const download = links.find(link => link.includes('href="' + latest + '"'));
    assert.ok(play && download);
    assert.match(play, /aria-label="Play in browser"|>Play in browser<\/a>/);
    assert.match(download, /aria-label="Download for desktop"|>Download for desktop<\/a>/);
    assert.match(download, /target="_blank" rel="noopener noreferrer"/);
    for (const link of [play, download]) {
      assert.doesNotMatch(link.split(">")[0], /aria-(?:disabled|hidden)="true"|\shidden\b|data-preview=/);
    }
  }
  assert.doesNotMatch(landing, /data-preview="play"|The browser edition is still in development|Browser and desktop editions are planned/);
  assert.match(landing, /<button [^>]*aria-controls="downloads"[^>]*>Installers and map files<\/button>/);
  assert.match(landing, /installers\.addEventListener\('click', \(\) => downloads\.showModal\(\)\)/);
});

test("the browser edition shows once after presentation and previews only its own notice", () => {
  const { browserEdition, desktopEdition, UPDATE_NOTE_KEY } = compile("./updates/updateNotices.js", {
    VITE_ERAFIELD_PRIVATE_WEB: true,
    VITE_ERAFIELD_CONNECTED_PREVIEW: true,
  });
  const seen = new Map();
  const storage = {
    getItem: key => seen.get(key),
    setItem: (key, value) => seen.set(key, value),
    removeItem: key => seen.delete(key),
  };
  const id = "2026-12-web-play-preview";
  const key = "erafield:browser-edition:v1";
  const first = browserEdition("", storage);
  assert.deepEqual(first.updates.map(update => update.id), [id]);
  assert.equal(first.preview, false);
  assert.equal(seen.size, 0);
  const unknown = browserEdition("?updateNotice=2026-12-diplomacy-and-flag-packs", storage);
  assert.deepEqual(unknown, { updates: [], preview: false });
  const preview = browserEdition("?updateNotice=" + id, storage);
  assert.deepEqual(preview, { updates: first.updates, preview: true });
  assert.equal(seen.size, 0);
  assert.deepEqual(desktopEdition("?updateNotice=" + id, storage).updates, []);
  first.onPresented();
  assert.equal(seen.get(key), id);
  assert.equal(seen.get("erafield:desktop-edition:v1"), undefined);
  assert.equal(seen.get(UPDATE_NOTE_KEY), undefined);
  assert.deepEqual(browserEdition("", storage).updates, []);
  assert.deepEqual(browserEdition("?updateNotice=latest", storage), preview);
  assert.deepEqual(browserEdition("", null).updates, []);
});

test("an offline private build has no browser edition", () => {
  const { browserEdition } = compile("./updates/updateNotices.js", { VITE_ERAFIELD_PRIVATE_WEB: true });
  assert.deepEqual(browserEdition("?updateNotice=latest", null), { updates: [], preview: false });
});
