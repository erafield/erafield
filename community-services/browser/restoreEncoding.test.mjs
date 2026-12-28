import test from "node:test";
import assert from "node:assert/strict";
import {createServer, get} from "node:http";
import {once} from "node:events";
import {gunzipSync} from "node:zlib";
import {randomBytes} from "node:crypto";
import {acceptsRestoreGzip, sendRestore} from "./restoreEncoding.mjs";

test("restore compression accepts explicit gzip and respects refusals", () => {
  for (const value of ["gzip","gzip, deflate, br","GZip ; q=0.1","br, gzip;q=1.000"]) {
    assert.equal(acceptsRestoreGzip(value),true);
  }
  for (const value of [undefined,"","identity","*","xgzip","gzip;q=0","gzip; q=0.000, *",
    "gzip, gzip;q=0","gzip;q=-1","gzip;q=.8","gzip;q=2","gzip;foo=1","gzip;q=0.0001"]) {
    assert.equal(acceptsRestoreGzip(value),false);
  }
});

async function listen(t, handler) {
  const server = createServer(handler);
  server.listen(0,"127.0.0.1");
  await once(server,"listening");
  t.after(() => { server.closeAllConnections(); server.close(); });
  return "http://127.0.0.1:" + server.address().port;
}

test("actual HTTP clients decode identical JSON, identity stays plain and errors stay separate", async t => {
  const expected = JSON.stringify({phase:"downloaded",value:{scenario:"Rīga ".repeat(120000)}});
  const base = await listen(t,(req,res) => {
    res.setHeader("Cache-Control","private, no-store");
    const result = req.url === "/failed" ? Response.json({phase:"busy"},{status:429}) : Response.json(JSON.parse(expected));
    if (!sendRestore(req,res,result)) {
      res.writeHead(result.status);
      res.end("busy");
    }
  });
  const result = await fetch(base);
  assert.equal(result.headers.get("content-encoding"),"gzip");
  assert.equal(result.headers.get("vary"),"Accept-Encoding");
  assert.equal(result.headers.get("cache-control"),"private, no-store");
  assert.equal(result.headers.get("content-length"),null);
  assert.equal(await result.text(),expected);
  for (const encoding of ["gzip","identity","gzip;q=0, br"]) {
    const [response] = await once(get(base,{headers:{"accept-encoding":encoding}}),"response");
    const parts = [];
    for await (const chunk of response) parts.push(chunk);
    const raw = Buffer.concat(parts);
    if (encoding === "gzip") {
      assert.ok(raw.length < expected.length/3);
      assert.equal(gunzipSync(raw).toString(), expected);
    } else {
      assert.equal(response.headers["content-encoding"],undefined);
      assert.equal(raw.toString(),expected);
    }
  }
  const busy = await fetch(base+"/failed");
  assert.equal(busy.status,429);
  assert.equal(busy.headers.get("content-encoding"),null);
  assert.equal(await busy.text(),"busy");
});

test("aborting a compressed transfer cancels its upstream restore", {timeout:6000}, async t => {
  const {promise,resolve} = Promise.withResolvers();
  let produced = 0;
  const base = await listen(t,(req,res) => {
    const source = new ReadableStream({
      pull(c) {
        if (++produced > 200) { c.close(); return; }
        c.enqueue(randomBytes(128*1024));
      },
      cancel:resolve
    });
    sendRestore(req,res,new Response(source,{headers:{"content-type":"application/json"}}));
  });
  const result = await fetch(base);
  assert.equal(result.headers.get("content-encoding"),"gzip");
  await result.body.cancel();
  await promise;
  assert.ok(produced < 200);
});
