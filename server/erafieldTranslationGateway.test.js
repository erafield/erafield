import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { Readable } from "node:stream";
import test from "node:test";
import express from "express";
import { createTranslationGateway, verifiedModelStream } from "./erafieldTranslationGateway.js";
import { createPrivateNetworkPolicy } from "./erafieldNetworkPolicy.js";
import { MODEL_FILES, TRANSLATION_MODELS, modelFileUrl, modelRequestPath } from "./translationModelCatalog.js";

const { ru } = TRANSLATION_MODELS;
const headers = { "X-erafield-model": "download" };
const config = modelRequestPath(ru, MODEL_FILES[3]);
const tokenizer = Buffer.from(JSON.stringify({
  clean_up_tokenization_spaces: true, eos_token: "</s>", model_max_length: 512, pad_token: "<pad>",
  separate_vocabs: false, source_lang: "en", sp_model_kwargs: {}, target_lang: "ru",
  tokenizer_class: "MarianTokenizer", unk_token: "<unk>",
}, null, 2) + "\n");
const route = "/api/erafield/translation-model";
const reply = (statusCode, fields, data = []) => Object.assign(Readable.from(data), { statusCode, headers: fields });

async function fixture(t, get) {
  const app = express();
  app.use(route, createTranslationGateway(get));
  const server = createServer(app).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  return (key, options = {}) => fetch("http://127.0.0.1:" + server.address().port + route + key, { headers, ...options });
}

test("private renderer permits the local gateway and keeps direct model hosts blocked", () => {
  const policy = createPrivateNetworkPolicy(null, { configuredProviders: true });
  const request = url => policy.allowsRendererRequest({ url, method: "GET", resourceType: "xhr" });
  assert.equal(request(modelFileUrl(ru, "tokenizer_config.json")), false);
  assert.equal(request("http://127.0.0.1:4180" + route + config), true);
  assert.doesNotMatch(policy.csp, /huggingface|githubusercontent|models\.erafield\.net/);
});

test("only explicit same-origin GETs for exact file and revision reach the upstream", async t => {
  const calls = [];
  const get = await fixture(t, async url => {
    calls.push(url.href);
    return reply(200, { "content-length": String(tokenizer.length) }, [tokenizer]);
  });
  for (const key of [config + "?url=http://example.org", config + "/", config.replace(ru.revision, "main"),
    config.replace("tokenizer_config.json", "other.json"), config.replace("en-ru", "en-bat")]) {
    assert.equal((await get(key)).status, 404);
  }
  for (const options of [{ method: "POST" }, { method: "HEAD" }, { headers: {} },
    { headers: { ...headers, "sec-fetch-site": "cross-site" } }]) {
    assert.equal((await get(config, options)).status, 403);
  }
  assert.deepEqual(calls, []);
  const response = await get(config);
  assert.equal(response.status, 200);
  assert.equal((await response.json()).target_lang, "ru");
  assert.deepEqual(calls, [modelFileUrl(ru, MODEL_FILES[3])]);
});

test("the model gateway rejects redirects, wrong sizes and a substituted file with a matching remote digest", async t => {
  const altered = Buffer.from(tokenizer.toString().replace('"ru"', '"fr"'));
  const length = String(tokenizer.length);
  const variants = [
    reply(302, { location: modelFileUrl(ru, MODEL_FILES[3]) }),
    reply(200, { "content-length": length, location: "https://example.org" }, [tokenizer]),
    reply(200, { "content-length": length, "content-encoding": "gzip" }, [tokenizer]),
    reply(200, { "content-length": "1" }, [tokenizer]),
    reply(200, { "content-length": length }, [tokenizer.subarray(0, -1)]),
    reply(200, { "content-length": length, "x-content-sha256": createHash("sha256").update(altered).digest("hex") }, [altered]),
  ];
  let upstream;
  let calls = 0;
  const get = await fixture(t, async () => { calls++; return upstream; });
  for (upstream of variants) assert.equal((await get(config)).status, 502);
  assert.equal(calls, variants.length);
});

test("a corrupt or truncated ONNX stream never yields its final chunk", async () => {
  const bytes = Buffer.alloc(1024, 8);
  const pin = { bytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") };
  const consume = async (tail, output) => {
    for await (const chunk of verifiedModelStream([bytes.subarray(0, 512), tail], pin, true)) output.push(chunk);
  };
  const good = [];
  await consume(bytes.subarray(512), good);
  assert.deepEqual(Buffer.concat(good), bytes);
  for (const tail of [Buffer.alloc(512, 7), Buffer.alloc(511, 8), Buffer.alloc(513, 8)]) {
    const bad = [];
    await assert.rejects(consume(tail, bad));
    assert.ok(Buffer.concat(bad).length <= 512);
  }
});
