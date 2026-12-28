import test from "node:test";
import assert from "node:assert/strict";
import { connectGameDesktop } from "./gameRestore.mjs";
import { connectDesktop, RestoreHttpError } from "./transport.mjs";

const ownerId = "af103fce-9eff-4e16-a4cc-b80db41cced3";
const name = "Discord_af103fce";
const token = "a".repeat(64);
const code = "X".repeat(32);
const epoch = "b".repeat(32);
const id = "3050ee12-91b5-48ea-ace2-7fbe30715c38";
const sha256 = "f".repeat(64);
const downloaded = { phase: "downloaded", value: { manifest: {} } };

const identity = (assurance = {}) => ({
  phase: "verified",
  assurance: { emailVerified: true, profileComplete: true, username: name, ...assurance },
  presentationEpoch: epoch,
});

function fakeDesktop(t, options = {}) {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, request) => {
    const prefix = "https://staging.erafield.net/desktop-api/";
    assert.ok(url.startsWith(prefix));
    const action = url.slice(prefix.length);
    assert.equal(request.method, "POST");
    assert.equal(request.redirect, "error");
    assert.equal(request.credentials, "omit");
    assert.equal(request.cache, "no-store");
    assert.equal(request.headers["x-ef-desktop"], "1");
    assert.equal(request.headers.cookie, undefined);
    const attempt = 1 + calls.filter(call => call.action === action).length;
    calls.push({ action, body: request.body, epoch: request.headers["x-erafield-epoch"] });
    if (action === "connect") {
      assert.equal(request.body, code);
      assert.equal(request.headers.authorization, undefined);
      return options.connect?.() ?? Response.json({ name, ownerId, token, expires: Date.now() + 60_000 });
    }
    assert.equal(request.headers.authorization, "Bearer " + token);
    assert.equal(request.headers["x-erafield-epoch"], action === "session" && attempt === 1 ? undefined : epoch);
    if (action === "session") return options.session?.(attempt) ?? Response.json(identity());
    if (action === "logout") return options.logout?.() ?? Response.json({ phase: "signed_out" });
    if (action === "restore") return options.restore?.(attempt) ?? Response.json(downloaded);
    return options.other?.() ?? Response.json({ phase: "history" });
  });
  return calls;
}

const actions = calls => calls.map(call => call.action);

test("restores once after an edge outage, using the original id, digest, and epoch", async t => {
  for (const status of [502, 503, 504]) {
    await t.test(String(status), async t => {
      const selection = { id, sha256, ownerId: "ignored" };
      const calls = fakeDesktop(t, {
        restore(attempt) {
          if (attempt === 2) return Response.json(downloaded);
          selection.id = ownerId;
          selection.sha256 = "0".repeat(64);
          return new Response("Gateway unavailable", { status });
        },
      });
      const account = await connectGameDesktop(code);
      assert.equal(account.ownerId, ownerId);
      assert.equal(account.name, name);
      assert.equal(account.token, undefined);
      assert.equal(Object.isFrozen(account), true);
      assert.deepEqual(await account.send("restore", selection), downloaded);
      const body = JSON.stringify({ id, sha256 });
      assert.deepEqual(calls.slice(2), [
        { action: "restore", body, epoch },
        { action: "restore", body, epoch },
      ]);
    });
  }
});

test("retries a typed connection reset, a truncated stream, and a request timeout", async t => {
  const reset = () => {
    throw new TypeError("fetch failed", { cause: Object.assign(new Error(), { code: "ECONNRESET" }) });
  };
  const truncated = () => new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode('{"phase":"downloaded"'));
      controller.error(new TypeError("terminated", {
        cause: Object.assign(new Error(), { code: "UND_ERR_RES_CONTENT_LENGTH_MISMATCH" }),
      }));
    },
  }), { headers: { "content-type": "application/json" } });
  const timeout = () => { throw new DOMException("Timed out", "TimeoutError"); };

  for (const [label, failure] of [["reset", reset], ["truncation", truncated], ["timeout", timeout]]) {
    await t.test(label, async t => {
      const calls = fakeDesktop(t, { restore: attempt => attempt === 1 ? failure() : Response.json(downloaded) });
      const account = await connectGameDesktop(code);
      assert.deepEqual(await account.send("restore", { id, sha256 }), downloaded);
      assert.deepEqual(actions(calls), ["connect", "session", "restore", "restore"]);
    });
  }
});

test("a repeated transient failure exits after two restore requests", async t => {
  const calls = fakeDesktop(t, { restore: () => new Response(null, { status: 503 }) });
  const account = await connectGameDesktop(code);
  await assert.rejects(account.send("restore", { id, sha256 }),
    error => error instanceof RestoreHttpError && error.status === 503 && error.code === "unavailable");
  assert.deepEqual(actions(calls), ["connect", "session", "restore", "restore"]);
});

test("denials, conflicts, capacity limits, and other HTTP failures are terminal", async t => {
  for (const status of [400, 401, 403, 404, 409, 429, 500, 501]) {
    await t.test(String(status), async t => {
      const calls = fakeDesktop(t, {
        restore: () => new Response(new ReadableStream({
          cancel() { throw Object.assign(new Error(), { code: "ECONNRESET" }); },
        }), { status }),
      });
      const account = await connectGameDesktop(code);
      const revoked = status === 401 || status === 409;
      await assert.rejects(account.send("restore", { id, sha256 }), {
        code: revoked ? "session_changed" : status === 429 ? "busy" : "unavailable",
      });
      assert.equal(account.current(), !revoked);
      assert.deepEqual(actions(calls), ["connect", "session", "restore"]);
    });
  }
});

test("malformed JSON, unexpected content, and untyped or permanent errors are terminal", async t => {
  const failures = {
    "complete malformed JSON": () => new Response("{", { headers: { "content-type": "application/json" } }),
    "wrong content type": () => new Response("<html>"),
    "untyped error": () => { throw new TypeError("fetch failed"); },
    "TLS error": () => {
      throw new TypeError("fetch failed", { cause: Object.assign(new Error(), { code: "CERT_HAS_EXPIRED" }) });
    },
    "explicit cancellation": () => { throw new DOMException("Aborted", "AbortError"); },
  };
  for (const [label, restore] of Object.entries(failures)) {
    await t.test(label, async t => {
      const calls = fakeDesktop(t, { restore });
      const account = await connectGameDesktop(code);
      await assert.rejects(account.send("restore", { id, sha256 }));
      assert.deepEqual(actions(calls), ["connect", "session", "restore"]);
    });
  }
});

test("a digest rejection remains terminal and invalid revision inputs never issue a request", async t => {
  const calls = fakeDesktop(t, { restore: () => Response.json({ phase: "invalid_save" }) });
  const account = await connectGameDesktop(code);
  for (const bad of [{ id: "latest", sha256 }, { id, sha256: "wrong" }, { id: { toString: () => id }, sha256 }])
    await assert.rejects(account.send("restore", bad), { code: "invalid_operation" });
  assert.deepEqual(await account.send("restore", { id, sha256 }), { phase: "invalid_save" });
  assert.deepEqual(actions(calls), ["connect", "session", "restore"]);
});

test("no retry wraps pairing, history, upload or logout", async t => {
  const failed = () => new Response(null, { status: 503 });
  const calls = fakeDesktop(t, { other: failed, logout: failed });
  const account = await connectGameDesktop(code);
  await assert.rejects(account.send("history"));
  await assert.rejects(account.send("backup/" + id, new Uint8Array([0])));
  await assert.rejects(account.logout());
  assert.equal(account.current(), false);
  assert.deepEqual(actions(calls), ["connect", "session", "history", "backup/" + id, "logout"]);
  t.mock.restoreAll();
  const connectCalls = fakeDesktop(t, { connect: failed });
  await assert.rejects(connectGameDesktop(code));
  assert.deepEqual(actions(connectCalls), ["connect"]);
});

test("expiry or sign-out fences an in-flight restore before an automatic resend", async t => {
  for (const state of ["expired", "signing out"]) {
    await t.test(state, async t => {
      let now = Date.now();
      t.mock.method(Date, "now", () => now);
      let finishRestore, finishLogout;
      const restoring = new Promise(resolve => { finishRestore = resolve; });
      const signingOut = new Promise(resolve => { finishLogout = resolve; });
      const calls = fakeDesktop(t, { restore: () => restoring, logout: () => signingOut });
      const account = await connectGameDesktop(code);
      const restore = account.send("restore", { id, sha256 });
      const logout = state === "signing out" ? account.logout() : undefined;
      if (state === "expired") now = account.expires;
      finishRestore(new Response(null, { status: 502 }));
      await assert.rejects(restore, { code: "session_changed" });
      assert.equal(account.current(), false);
      finishLogout(Response.json({ phase: "signed_out" }));
      await logout;
      assert.deepEqual(actions(calls), ["connect", "session", "restore", ...(logout ? ["logout"] : [])]);
    });
  }
});

test("status re-verifies the same identity and epoch before keeping the connection current", async t => {
  const calls = fakeDesktop(t);
  const account = await connectGameDesktop(code);
  assert.equal(await account.checkSession(), true);
  assert.equal(account.current(), true);
  assert.deepEqual(calls.slice(1), [
    { action: "session", body: "{}", epoch: undefined },
    { action: "session", body: "{}", epoch },
  ]);
});

test("status fails closed on revoked, changed, incomplete and unavailable sessions", async t => {
  const denied = {
    "revoked": () => new Response(null, { status: 401 }),
    "changed epoch": () => Response.json({ ...identity(), presentationEpoch: "c".repeat(32) }),
    "changed name": () => Response.json(identity({ username: "Google_af103fce" })),
    "unverified email": () => Response.json(identity({ emailVerified: false })),
    "incomplete profile": () => Response.json(identity({ profileComplete: false })),
    "different phase": () => Response.json({ ...identity(), phase: "pending" }),
    "unavailable": () => new Response(null, { status: 503 }),
  };
  for (const [label, response] of Object.entries(denied)) {
    await t.test(label, async t => {
      const calls = fakeDesktop(t, { session: attempt => attempt === 1 ? Response.json(identity()) : response() });
      const account = await connectGameDesktop(code);
      await assert.rejects(account.checkSession());
      assert.equal(account.current(), false);
      await assert.rejects(account.send("restore", { id, sha256 }), { code: "session_changed" });
      assert.deepEqual(actions(calls), ["connect", "session", "session"]);
    });
  }
});

test("the companion's existing restore still sends only once", async t => {
  const calls = fakeDesktop(t, { restore: () => new Response(null, { status: 502 }) });
  const account = await connectDesktop(code);
  await assert.rejects(account.send("restore", { id, sha256 }), { code: "unavailable" });
  assert.deepEqual(actions(calls), ["connect", "session", "restore"]);
});

test("revocation on the retry fences later operations", async t => {
  const calls = fakeDesktop(t, {
    restore: attempt => new Response(null, { status: attempt === 1 ? 502 : 401 }),
  });
  const account = await connectGameDesktop(code);
  await assert.rejects(account.send("restore", { id, sha256 }), { code: "session_changed" });
  assert.equal(account.current(), false);
  await assert.rejects(account.send("history"), { code: "session_changed" });
  assert.deepEqual(actions(calls), ["connect", "session", "restore", "restore"]);
});
