import test from "node:test";
import assert from "node:assert/strict";
import worker from "./download-worker.mjs";
import { MODEL_FILES, TRANSLATION_MODELS, modelFileUrl } from "../../server/translationModelCatalog.js";

test("the model host permits only versioned GET and HEAD including notices", async () => {
  const { ru } = TRANSLATION_MODELS;
  const url = modelFileUrl(ru, MODEL_FILES[0]);
  const read = (path, method, env = {}) => worker.fetch(new Request(path, { method }), env);
  for (const bad of [url + "?a=1", url + ".bak", url.replace(ru.revision, "main"),
    url.replace("https:", "http:"), url.replace("models.", "other."), "https://models.erafield.net/"]) {
    assert.equal((await read(bad, "GET")).status, 404);
  }
  for (const verb of ["POST", "PUT", "DELETE", "PATCH"]) assert.equal((await read(url, verb)).status, 405);
  const object = { checksums: { sha256: new Uint8Array(32).buffer }, size: 2, httpEtag: '"test"' };
  const accessed = new Set();
  const env = { MODELS: {
    head(key) { accessed.add(key); return object; },
    get(key) { accessed.add(key); return { ...object, body: "{}" }; },
  } };
  for (const entry of Object.values(TRANSLATION_MODELS)) {
    const notice = modelFileUrl(entry, "NOTICE.txt");
    for (const file of [...MODEL_FILES, "NOTICE.txt"]) {
      const fileUrl = modelFileUrl(entry, file);
      const head = await read(fileUrl, "HEAD", env);
      assert.equal(head.status, 200);
      assert.equal(head.body, null);
      const response = await read(fileUrl, "GET", env);
      assert.equal(await response.text(), "{}");
      assert.equal(response.headers.get("link"), fileUrl === notice ? null : '<' + notice + '>; rel="license"');
    }
  }
  assert.equal(accessed.size, 161);
  assert.equal((await read(url, "GET", { MODELS: { get: () => null } })).status, 404);
  assert.equal((await read(url, "GET", { MODELS: { get: () => ({ checksums: {} }) } })).status, 502);
});
