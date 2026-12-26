import assert from "node:assert/strict";
import {createHash,randomUUID} from "node:crypto";
import test from "node:test";
import {encodeBrowserBackup} from "../../src/runtime/web/browserBackups.js";
import {inspectPortableUpload} from "../validation/portableUpload.mjs";
import {BROWSER_STAGING_ORIGIN as origin,createBrowserGateway} from "./gateway.mjs";

const api = "https://api.erafield.net";
const portable = "/v1/me/cloud/portable";
const noStore = {headers:{"cache-control":"no-store"}};
const timeLimit = {timeout:15_000};
const gameVersion = "0.2.3";

function latch() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return {promise,resolve};
}

async function backup(name) {
  const campaignId = randomUUID();
  const data = {actions:[],advisor:[],chat:[],events:[],game:{round:3},prompts:{},world:{}};
  const scenario = {schema:"open-historia-scenario-bundle/2",version:2,mode:"full",
    scenario:{id:"synthetic-map",name},data,assets:{}};
  const bundle = {schema:"open-historia-game-bundle/1",exportedAt:"2026-12-26T00:00:00Z",
    game:{name,accentColor:"",createdAt:"",features:{},description:"",eyebrow:"",
      heroSubtitle:"",heroTitle:"",subtitle:"",updatedAt:""},
    data,scenarioRef:{scenarioId:scenario.scenario.id,scenarioName:name}};
  const bytes = Buffer.from(await encodeBrowserBackup({bundle,scenario,snapshots:[]}, campaignId, null, gameVersion));
  return {campaignId,bytes};
}

function harness({afterPut = async () => {}} = {}) {
  const users = new Map(), revoked = new Set(), writes = [];
  const gateway = createBrowserGateway({
    origin,gameVersion,
    authFactory:() => {
      let session;
      return {
        signInWithOAuth:async ({options}) => {
          const url = new URL("https://dojiwnpjggufhpimpzmz.supabase.co/auth/v1/authorize");
          url.searchParams.set("redirect_to", options.redirectTo);
          return {data:{url:url.href}};
        },
        exchangeCodeForSession:async code => {
          session = users.get(code);
          return {data:{session}};
        },
        getSession:async () => ({data:{session}}),
        signOut:async () => ({})
      };
    },
    request:async req => {
      const {origin:host,pathname} = new URL(req.url);
      const token = req.headers.get("authorization")?.slice("Bearer ".length);
      const session = [...users.values()].find(user => user.access_token === token);
      assert.equal(host, api);
      assert.equal(req.headers.has("cookie"), false);
      assert.equal(req.redirect, "error");
      assert.ok(session);
      const owner = session.user.id;
      if (pathname === "/v1/me/session") {
        if (revoked.has(owner)) return Response.json({error:{code:"SESSION_INVALID"}}, {...noStore,status:401});
        return Response.json({schemaVersion:1,accountId:owner,emailVerified:true,profileComplete:true,mfaSatisfied:true}, noStore);
      }
      if (pathname === "/v1/me/profile") return Response.json({schemaVersion:1,phase:"complete",username:"UploadQA"}, noStore);
      if (pathname === portable) return Response.json({used:0,revisions:[]}, noStore);
      assert.ok(pathname.startsWith(portable + "/"));
      assert.equal(req.method, "PUT");
      assert.equal(req.headers.get("content-type"), "application/zip");
      assert.equal(req.headers.get("accept"), "application/json");
      const bytes = Buffer.from(await req.arrayBuffer());
      assert.equal(req.headers.get("content-length"), String(bytes.length));
      const revisionId = pathname.slice(portable.length + 1);
      const inspection = await inspectPortableUpload(bytes);
      assert.equal(inspection.sha256, createHash("sha256").update(bytes).digest("hex"));
      const write = {owner,revisionId,campaignId:inspection.manifest.campaignId,bytes};
      writes.push(write);
      await afterPut(write);
      return Response.json({revisionId,outcome:"advanced"}, noStore);
    }
  });

  const send = (action, input, {cookie = "",epoch = "",signal} = {}) => {
    const zip = action.startsWith("backup/");
    return gateway(new Request(origin + "/play-services/" + action, {
      method:"POST",signal,duplex:"half",body:zip ? input : JSON.stringify(input),
      headers:{origin,cookie,"x-erafield-web":"1","x-erafield-epoch":epoch,
        "content-type":zip ? "application/zip" : "application/json"}
    }));
  };

  async function login() {
    const id = randomUUID();
    users.set(id, {access_token:"test." + id + ".offline",user:{id}});
    const start = await send("login", {provider:"discord"});
    assert.equal(start.status, 200);
    const {location} = await start.json();
    const callback = new URL(new URL(location).searchParams.get("redirect_to"));
    callback.searchParams.set("code", id);
    const loggedIn = await gateway(new Request(callback, {headers:{cookie:start.headers.getSetCookie()[0].split(";")[0]}}));
    assert.equal(loggedIn.headers.get("location"), origin + "/play/#signed-in");
    const cookie = loggedIn.headers.getSetCookie()[1].split(";")[0];
    const {presentationEpoch:epoch} = await (await send("session", {}, {cookie})).json();
    assert.match(epoch, /^[a-f0-9]{32}$/);
    return {id,send:(action, input, options) => send(action, input, {cookie,epoch,...options})};
  }

  return {login,send,writes,revoke:id => revoked.add(id)};
}

function stalledBody(bytes) {
  const started = latch(), release = latch();
  let pulls = 0, canceled = false;
  const body = new ReadableStream({
    pull(controller) {
      pulls++;
      started.resolve();
      return release.promise.then(() => {
        if (!canceled) {
          controller.enqueue(bytes);
          controller.close();
        }
      });
    },
    cancel() {
      canceled = true;
      release.resolve();
    }
  }, {highWaterMark:0});
  return {body,started:started.promise,finish:release.resolve,pulls:() => pulls,canceled:() => canceled};
}

async function assertFailure(response, status, phase) {
  assert.equal(response.status, status);
  assert.deepEqual(await response.json(), {phase,assurance:null});
  assert.equal(response.headers.get("cache-control"), "no-store");
}

async function assertUploaded(response, revisionId) {
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {phase:"uploaded",value:{revisionId,outcome:"advanced"}});
  assert.equal(response.headers.get("cache-control"), "no-store");
}

test("gateway rejects invalid archives before PUT and forwards the original archive after verification", timeLimit, async () => {
  const f = harness();
  const user = await f.login();
  const save = await backup("Synthetic upload");
  const revisionId = randomUUID(), path = "backup/" + revisionId;
  await assertFailure(await user.send(path, Buffer.from("not a ZIP")), 400, "invalid_save");
  assert.deepEqual(f.writes, []);
  await assertUploaded(await user.send(path, save.bytes), revisionId);
  assert.deepEqual(f.writes, [{owner:user.id,revisionId,...save}]);
});

test("two stalled bodies fill upload capacity while history remains available and an abort frees a slot", timeLimit, async t => {
  const f = harness();
  const firstUser = await f.login(), secondUser = await f.login(), thirdUser = await f.login();
  const [firstSave,secondSave,thirdSave] = await Promise.all(["First","Second","Third"].map(backup));
  const first = stalledBody(firstSave.bytes), second = stalledBody(secondSave.bytes);
  const rejected = stalledBody(thirdSave.bytes);
  t.after(() => { first.finish(); second.finish(); rejected.finish(); });
  const a = randomUUID(), b = randomUUID(), c = randomUUID();
  const abort = new AbortController();
  const pendingA = firstUser.send("backup/" + a, first.body, {signal:abort.signal});
  const pendingB = secondUser.send("backup/" + b, second.body);
  await Promise.all([first.started,second.started]);
  await assertFailure(await thirdUser.send("backup/" + c, rejected.body), 429, "busy");
  assert.equal(rejected.pulls(), 0);
  assert.deepEqual(f.writes, []);
  const history = await thirdUser.send("history", {});
  assert.equal(history.status, 200);
  assert.equal((await history.json()).phase, "history");
  abort.abort();
  await assertFailure(await pendingA, 409, "session_changed");
  assert.equal(first.canceled(), true);
  await assertUploaded(await thirdUser.send("backup/" + c, thirdSave.bytes), c);
  second.finish();
  await assertUploaded(await pendingB, b);
  assert.deepEqual(f.writes, [
    {owner:thirdUser.id,revisionId:c,...thirdSave},
    {owner:secondUser.id,revisionId:b,...secondSave}
  ]);
});

test("gateway keeps the upload slot until the private API responds", timeLimit, async t => {
  const bothStarted = latch(), reply = latch();
  let active = 0;
  const f = harness({afterPut:async () => {
    if (++active === 2) bothStarted.resolve();
    await reply.promise;
  }});
  t.after(() => reply.resolve());
  const a = await f.login(), b = await f.login(), c = await f.login();
  const save = await backup("Delayed PUT");
  const first = randomUUID(), second = randomUUID(), next = randomUUID();
  const pendingA = a.send("backup/" + first, save.bytes);
  const pendingB = b.send("backup/" + second, save.bytes);
  await bothStarted.promise;
  await assertFailure(await c.send("backup/" + next, save.bytes), 429, "busy");
  assert.equal(f.writes.length, 2);
  reply.resolve();
  await Promise.all([pendingA.then(r => assertUploaded(r, first)),pendingB.then(r => assertUploaded(r, second))]);
  await assertUploaded(await c.send("backup/" + next, save.bytes), next);
});

test("epoch errors and revocation stop body reads, and logout prevents forwarding a pending body", timeLimit, async t => {
  const f = harness();
  const user = await f.login(), revoked = await f.login();
  const save = await backup("Synthetic logout");
  const denied = stalledBody(save.bytes), held = stalledBody(save.bytes);
  t.after(() => { denied.finish(); held.finish(); });
  const path = "backup/" + randomUUID();
  await assertFailure(await f.send(path, denied.body), 401, "signed_out");
  await assertFailure(await user.send(path, denied.body, {epoch:"stale"}), 409, "session_changed");
  f.revoke(revoked.id);
  await assertFailure(await revoked.send(path, denied.body), 401, "session_invalid");
  assert.equal(denied.pulls(), 0);
  const pending = user.send(path, held.body);
  await held.started;
  assert.equal((await user.send("logout", {})).status, 200);
  held.finish();
  await assertFailure(await pending, 409, "session_changed");
  assert.deepEqual(f.writes, []);
});
