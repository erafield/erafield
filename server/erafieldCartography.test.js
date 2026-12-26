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
  for (const [path, host] of [["earth/4/8/5.jpg", "gibs.earthdata.nasa.gov"], ["detail/10/580/314.png", "wmts.terrascope.be"]]) {
    assert.equal(await resolve(host), "1.1.1.1");
    assert.equal((await reply("/satellite/" + path)).code, 502); // vector body
    assert.equal(observed.url.hostname, host);
    assert.equal(observed.classification, "ordinary-provider");
    assert.equal(observed.options.lookup, lookup);
  }
  body = gzipSync(Buffer.alloc(4 * 1024 * 1024 + 1, 26));
  assert.equal((await reply(route)).code, 502);
  statusCode = 302;
  assert.equal((await reply(route)).code, 502);
});

test("satellite routes pin provider, matrix order, bounds, format and image signatures", async () => {
  let calls = 0;
  for (const bad of ["earth/9/0/0.jpg", "earth/2/4/0.jpg", "earth/2/0/00.jpg", "earth/2/0/0.png",
    "detail/7/0/0.png", "detail/15/0/0.png", "detail/14/1/16384.png", "detail/10/580/314.png?foo"]) {
    assert.ok((await reply("/satellite/" + bad, () => { calls++; })).code >= 400);
  }
  assert.equal(calls, 0);
  for (const [path, url, type, magic] of [
    ["earth/4/8/5.jpg", "https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/BlueMarble_NextGeneration/default/GoogleMapsCompatible_Level8/4/5/8.jpeg", "image/jpeg", "ffd8ff"],
    ["detail/10/580/314.png", "https://wmts.terrascope.be/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=esa-worldcover-s2rgbnir-10m-2021-v2_tcc&STYLE=default&TIME=2021-01-01&FORMAT=image%2Fpng&TILEMATRIXSET=EPSG%3A3857&TILEMATRIX=10&TILECOL=580&TILEROW=314", "image/png", "89504e470d0a1a0a"],
  ]) {
    const target = "/satellite/" + path;
    const mock = (mime, hex) => async (input, options) => {
      assert.equal(input, url);
      assert.equal(options.redirect, "error");
      assert.equal(options.credentials, "omit");
      return new Response(Buffer.from(hex, "hex"), { headers: { "content-type": mime } });
    };
    assert.deepEqual((await reply(target, mock(type, magic))).data, Buffer.from(magic, "hex"));
    assert.equal((await reply(target, mock("text/html", magic))).code, 502);
    assert.equal((await reply(target, mock(type, "abcd"))).code, 502);
  }
});

test("only interrupted tile transfers retry once within their original deadline", async () => {
  const detail = "/satellite/detail/10/580/314.png";
  const signals = [];
  const reset = Object.assign(new Error("reset"), { code: "ECONNRESET" });
  const result = await reply(detail, async (_, { signal }) => {
    signals.push(signal);
    if (signals.length === 1) throw reset;
    return new Response(Buffer.from("89504e470d0a1a0a", "hex"), { headers: { "content-type": "image/png" } });
  });
  assert.equal(result.code, 200);
  assert.equal(signals.length, 2);
  assert.equal(signals[0], signals[1]);
  for (const [path, error, expected] of [[detail, reset, 2], [detail, new Error("blocked"), 1],
    [detail, new Response(null, { status: 429 }), 1], ["/satellite/earth/4/8/5.jpg", reset, 2]]) {
    let calls = 0;
    assert.equal((await reply(path, async () => {
      calls++;
      if (error instanceof Error) throw error;
      return error;
    })).code, 502);
    assert.equal(calls, expected);
  }
});

test("tile caching respects provider expiry, private directives, validation and request scope", async () => {
  for (const [policy, seconds] of [
    ["public, max-age=3600", 3500], ["max-age=300000, public", 86400],
    ["public, max-age=30", 0], ["private, max-age=9000", 0],
    ["public, no-store, max-age=600", 0], ["public, no-cache, max-age=600", 0], ["", 0],
  ]) {
    const result = await reply(route, async () => new Response(new Uint8Array([0x1a]), {
      headers: { "cache-control": policy, age: "100" },
    }));
    assert.equal(result.headers["Cache-Control"], seconds ? "private, max-age=" + seconds + ", must-revalidate" : "private, no-store");
    if (seconds) assert.equal(result.headers.Vary, "X-erafield-map, Sec-Fetch-Site");
  }
  const bad = await reply(route, async () => new Response("html", { headers: { "cache-control": "public, max-age=600" } }));
  assert.equal(bad.code, 502);
  assert.equal(bad.headers["Cache-Control"], "private, no-store");
});

test("tile caching respects upstream permission, age, errors and the private cache ceiling", async () => {
  for (const [policy, age, seconds] of [
    ["public, max-age=180", 60, 120],
    ["public, max-age=999999", 0, 86400],
    ["public, max-age=60", 61, 0],
    ["public, max-age=60, no-cache", 0, 0],
    ["public, max-age=60, no-store", 0, 0],
    ["private, max-age=60", 0, 0],
    ["max-age=60", 0, 0],
  ]) {
    const response = await reply(route, async () => new Response(new Uint8Array([26, 0]), {
      headers: { "cache-control": policy, age: String(age) },
    }));
    assert.equal(response.headers["Cache-Control"], seconds
      ? "private, max-age=" + seconds + ", must-revalidate" : "private, no-store");
    if (seconds) assert.equal(response.headers.Vary, "X-erafield-map, Sec-Fetch-Site");
  }
  for (const status of [200, 429, 503]) {
    let calls = 0;
    const failure = await reply(route, async () => {
      calls++;
      return new Response("html", { status, headers: { "cache-control": "public, max-age=60" } });
    });
    assert.equal(calls, 1);
    assert.equal(failure.headers["Cache-Control"], "private, no-store");
    assert.equal(failure.code, 502);
  }
});

test("interrupted tile requests get one retry under the same abort signal", async () => {
  for (const recover of [false, true]) {
    const signals = [];
    const result = await reply(route, async (_, { signal }) => {
      signals.push(signal);
      if (recover && signals.length === 2) return new Response(new Uint8Array([26, 0]));
      throw Object.assign(Error("reset"), { code: "ECONNRESET" });
    });
    assert.equal(signals.length, 2);
    assert.equal(signals[0], signals[1]);
    assert.equal(result.code, recover ? 200 : 502);
  }
});
