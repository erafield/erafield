import assert from "node:assert/strict";
import test from "node:test";
import { MODEL_FILES, TRANSLATION_MODELS, modelFileUrl, modelRequestPath } from "../../server/translationModelCatalog.js";
import { cachedModelFile, desktopModelFetch, prepareDesktopModel } from "./desktopModelFetch.js";

const { ru } = TRANSLATION_MODELS;
const urls = MODEL_FILES.map(file => modelFileUrl(ru, file));
function memoryStore() {
  const files = new Map();
  return {
    match: key => files.get(key)?.clone(),
    delete: key => files.delete(key),
    async put(key, response) {
      files.set(key, new Response(await response.arrayBuffer(), { headers: response.headers }));
    },
  };
}

test("tokenizer and ONNX downloads go to the desktop with no credentials or arbitrary URLs", async () => {
  const calls = [];
  const get = desktopModelFetch(ru, (url, options) => calls.push({ url, options }));
  for (const url of urls) await get(url);
  await assert.rejects(get(urls[0] + "?revision=main"));
  await assert.rejects(get(modelFileUrl(TRANSLATION_MODELS.de, "config.json")));
  assert.deepEqual(calls.map(c => c.url), MODEL_FILES.map(file => "/api/erafield/translation-model" + modelRequestPath(ru, file)));
  for (const { options } of calls) {
    assert.equal(options.credentials, "omit");
    assert.equal(options.mode, "same-origin");
    assert.equal(options.redirect, "error");
    assert.deepEqual(options.headers, { "X-erafield-model": "download" });
  }
});

test("incomplete downloads are never committed and retry skips completed files", async () => {
  const cache = memoryStore();
  const calls = [];
  const progress = [];
  let truncate = true;
  const get = async key => {
    calls.push(key);
    return new Response(truncate && key === urls.at(-1) ? "x" : "xy", { headers: { "content-length": "2" } });
  };
  const prepare = () => prepareDesktopModel(ru, cache, get, n => progress.push(n));
  await assert.rejects(prepare(), /Incomplete/);
  assert.deepEqual(calls, urls);
  assert.equal(cache.match(urls.at(-1)), undefined);
  truncate = false;
  await prepare();
  assert.deepEqual(calls, [...urls, urls.at(-1)]);
  assert.equal(progress.at(-1), ru.bytes);
  await cache.put(urls[0], new Response("{}"));
  await prepareDesktopModel(ru, cache, () => assert.fail("offline cache hit contacted network"), () => {});
});

test("invalid responses cannot poison the persistent cache", async () => {
  for (const response of [new Response("", { status: 502 }), new Response("xx"),
    new Response("xx", { headers: { "content-length": "1" } }),
    new Response("xx", { headers: { "content-length": String(ru.bytes + 1) } })]) {
    const cache = memoryStore();
    await assert.rejects(prepareDesktopModel(ru, cache, () => response, () => {}));
    assert.equal(cache.match(urls[0]), undefined);
  }
});

test("an offline upgrade migrates only matching old model bytes without reaching the former host", async () => {
  const file = MODEL_FILES[3];
  const oldKey = "https://huggingface.co/" + ru.repo + "/resolve/" + ru.revision + "/" + file;
  const key = modelFileUrl(ru, file);
  const data = JSON.stringify({
    clean_up_tokenization_spaces: true, eos_token: "</s>", model_max_length: 512, pad_token: "<pad>",
    separate_vocabs: false, source_lang: "en", sp_model_kwargs: {}, target_lang: "ru",
    tokenizer_class: "MarianTokenizer", unk_token: "<unk>",
  }, null, 2) + "\n";
  const cache = memoryStore();
  await cache.put(oldKey, new Response(data.replace('"ru"', '"fr"')));
  assert.equal(await cachedModelFile(ru, file, cache), undefined);
  assert.equal(cache.match(key), undefined);
  await cache.put(oldKey, new Response(data));
  assert.equal(await (await cachedModelFile(ru, file, cache)).text(), data);
  assert.equal(cache.match(oldKey), undefined);
  assert.equal(await cache.match(key).text(), data);
});
