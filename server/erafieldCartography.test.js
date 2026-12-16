import test from "node:test";
import assert from "node:assert/strict";
import dns from "node:dns";
import https from "node:https";
import { Readable } from "node:stream";
import { gzipSync } from "node:zlib";
import { createConnectedRequestClassifier } from "../electron/erafieldConnectedMainGuard.mjs";
import { EventEmitter } from "node:events";
import { createCartographyGateway } from "./erafieldCartography.js";

const origin = "https://tiles.openfreemap.org";
const revision = "20261214_190122_pt";
const route = "/tile/" + revision + "/2/3/1.pbf";
const headers = { "x-erafield-map": "stream", "sec-fetch-site": "same-origin" };
const reply = async (url, fetchImpl, fields = {}) => {
  const response = Object.assign(new EventEmitter(), {
    code: 200, headers: {},
    setHeader(key, value) { this.headers[key] = value; },
    status(code) { this.code = code; return this; },
    end() {}, type() { return this; }, send(data) { this.data = data; }, json(data) { this.data = data; },
  });
  await createCartographyGateway(fetchImpl)({ method: "GET", headers, url, ...fields }, response);
  return response;
};

test("map transport accepts only the opted-in desktop resource shapes", async () => {
  let calls = 0;
  const unexpected = () => { calls++; };
  for (const bad of ["/style/terrain", "/style/parchment", "/style/blueprint", "/style/bright?x=1", "/style/bright/", "/style/%64ark",
    "/planet", "/tile/" + revision + "/15/0/0.pbf", route.replace("/3/", "/4/"),
    route.replace("/3/", "/03/"), route + "?query", "/tile/../../file", "/http://example.invalid"])
    assert.ok((await reply(bad, unexpected)).code >= 400, bad);
  for (const fields of [{ method: "POST" }, { headers: {} }, { headers: { ...headers, "sec-fetch-site": "cross-site" } }])
    assert.equal((await reply(route, unexpected, fields)).code, 403);
  assert.equal(calls, 0);
});

test("no upstream query, credentials, forwarded headers or redirects", async () => {
  let observed;
  const response = await reply(route, async (url, options) => {
    observed = { url, options };
    return new Response(new Uint8Array([26, 0]));
  }, { headers: { ...headers, cookie: "test", authorization: "test", referer: "test" } });
  assert.equal(observed.url, origin + "/planet/" + revision + "/2/3/1.pbf");
  assert.equal(observed.options.redirect, "error");
  assert.equal(observed.options.credentials, "omit");
  assert.deepEqual(Object.keys(observed.options.headers).sort(), ["Accept", "User-Agent"]);
  assert.match(response.headers["Cache-Control"], /no-store/);
  assert.deepEqual([...response.data], [26, 0]);
});

test("vector tiles reject bad statuses, HTML and oversized bodies, allowing empty water", async () => {
  for (const make of [
    () => new Response(null, { status: 429 }),
    () => new Response("<html>error</html>"),
    () => new Response(new Uint8Array(4 * 1024 * 1024 + 1)),
    () => { throw Error("offline"); },
  ]) assert.equal((await reply(route, make)).code, 502);
  assert.equal((await reply(route, () => new Response(null, { status: 204 }))).data.length, 0);
});

test("reads fresh versioned metadata for each style, rejects foreign templates", async () => {
  const planet = origin + "/planet/" + revision + "/{z}/{x}/{y}.pbf";
  const provider = template => url => Response.json(url === origin + "/planet"
    ? { maxzoom: 14, tiles: [template] }
    : { version: 8, sources: { openmaptiles: { url: origin + "/planet" } }, layers: [] });
  for (const id of ["bright","dark","liberty","positron","fiord"]) {
    assert.deepEqual((await reply("/style/" + id, provider(planet))).data, { version: revision, layers: [] });
    assert.equal((await reply("/style/" + id, provider(planet.replace(origin, "https://example.invalid")))).code, 502);
  }
});

test("default desktop transport uses guarded TLS, rejects private DNS and decodes bounded gzip", async t => {
  const classify = createConnectedRequestClassifier({ mode: "account-only", publishableKey: "sb_publishable_fake_test_key" });
  let observed, body = gzipSync(Buffer.from([26, 0])), statusCode = 200;
  t.mock.method(https, "request", (url, options, deliver) => {
    observed = { url, options, classification: classify(url, options, true) };
    return Object.assign(new EventEmitter(), {
      end() {
        deliver(Object.assign(Readable.from([body]), { statusCode, headers: { "content-encoding": "gzip" } }));
      },
    });
  });
  const result = await reply(route);
  assert.deepEqual([...result.data], [26, 0]);
  assert.equal(observed.url.origin, origin);
  assert.equal(observed.classification, "ordinary-provider");
  assert.equal(observed.options.rejectUnauthorized, true);
  assert.equal(observed.options.agent, false);
  const lookup = observed.options.lookup;
  let rows = [{ family: 4, address: "127.0.0.1" }];
  t.mock.method(dns, "lookup", (host, opts, done) => done(null, rows));
  const resolve = host => new Promise((ok, fail) => lookup(host, {}, (error, ip) => error ? fail(error) : ok(ip)));
  await assert.rejects(resolve("other.invalid"));
  await assert.rejects(resolve("tiles.openfreemap.org"));
  rows = [{ family: 4, address: "1.1.1.1" }];
  assert.equal(await resolve("tiles.openfreemap.org"), "1.1.1.1");
  body = gzipSync(Buffer.alloc(4 * 1024 * 1024 + 1, 26));
  assert.equal((await reply(route)).code, 502);
  statusCode = 302;
  assert.equal((await reply(route)).code, 502);
});
