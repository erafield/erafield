import { CONNECTED_WEB } from "../privateBuild.js";
import { createErafieldAssuranceController } from "../erafieldAccountController.js";
import { createBrowserBackups } from "./browserBackups.js";

const services = new WeakMap();
let current = null;
export const browserFor = controller => services.get(controller);
export const flagActions = () => current?.flags ?? globalThis.erafieldFlags;

// Never pass provider credentials through the game, its API router or debug log.
export function connectBrowser() {
  if (!CONNECTED_WEB) return null;
  if (current) return current.controller;

  const channel = new BroadcastChannel("erafield-web-session");
  const sessionChanged = () => ({ phase: "session_changed" });
  async function send(operation, body, { epoch, snapshot } = {}) {
    const binary = body instanceof Uint8Array;
    const stale = () => snapshot && controller.getSnapshot() !== snapshot;
    if (stale()) return sessionChanged();

    const response = await fetch("/play-services/" + operation, {
      method: "POST", cache: "no-store", credentials: "same-origin", redirect: "error",
      headers: { "Content-Type": binary ? "application/zip" : "application/json",
        "X-Erafield-Web": "1", ...(epoch ? { "X-Erafield-Epoch": epoch } : {}) },
      body: binary ? body : JSON.stringify(body ?? {}),
      signal: AbortSignal.timeout(binary || operation === "restore" ? 120000 : 20000)
    });
    if (stale()) {
      await response.body?.cancel().catch(() => {});
      return sessionChanged();
    }
    const result = await response.json();
    if (stale()) return sessionChanged();
    if (epoch && (response.status === 401 || ["session_invalid", "session_changed"].includes(result.phase))) {
      refresh();
      return sessionChanged();
    }
    return result;
  }

  // Bind setup and logout to an incomplete account without granting the
  // presentation capabilities reserved for a fully verified profile.
  let reset, setupEpoch, authenticatorEpoch, verification = 0;
  async function verify() {
    const generation = ++verification;
    setupEpoch = authenticatorEpoch = null;
    const { setupEpoch: binding, authenticatorEpoch: challenge, ...view } = await send("session");
    if (generation === verification && view.phase === "session_invalid" && view.assurance === null &&
        typeof challenge === "string" && /^[a-f0-9]{32}$/.test(challenge)) authenticatorEpoch = challenge;
    if (generation === verification && view.phase === "verified" && !view.presentationEpoch &&
        typeof binding === "string" && /^[a-f0-9]{32}$/.test(binding)) setupEpoch = binding;
    return view;
  }
  const controller = createErafieldAssuranceController({
    sessionClient: { verify, invalidate() { verification++; setupEpoch = authenticatorEpoch = null; } },
    subscribeSessionChange(fn) {
      reset = fn;
      return () => {
        channel.close();
        window.removeEventListener("pageshow", restore);
        backups.stop();
        services.delete(controller);
        current = null;
      };
    }
  });
  const refresh = () => { backups.stop(); reset(); void controller.verify(); };
  const restore = event => { if (event.persisted) refresh(); };
  window.addEventListener("pageshow", restore);
  channel.onmessage = event => { if (event.data === "refresh") refresh(); };

  function authenticated(operation, data, snapshot = controller.getSnapshot()) {
    if (snapshot.phase !== "verified" || !snapshot.presentationEpoch) return Promise.resolve({ phase: "sign_in_required" });
    return send(operation, data, { snapshot, epoch: snapshot.presentationEpoch });
  }
  const backups = createBrowserBackups(controller, authenticated);
  async function publish(body) {
    const snapshot = controller.getSnapshot();
    if (!snapshot.presentationEpoch) return { phase: "sign_in_required" };
    if (!["save", "rate"].includes(body.action)) {
      const question = {
        "withdraw": "Unpublish this flag? Existing downloads keep their copies.",
        "withdraw-pack": "Unpublish this pack? The individual flags remain available.",
        "publish-pack": "Publish this collection publicly?"
      }[body.action] ?? (body.replaces ? "Replace this public flag?" : "Publish this flag publicly?");
      if (!confirm(question + (body.title ? "\n" + body.title : "") +
        (body.licenseReference ? "\nAnyone can download and reuse this flag under " + body.licenseReference + "." : ""))) return { phase: "cancelled" };
    }
    return authenticated("flag", body, snapshot);
  }

  async function continueSignIn(code) {
    const snapshot = controller.getSnapshot();
    if (!authenticatorEpoch || snapshot.phase !== "session_invalid") return sessionChanged();
    if (code !== null && (typeof code !== "string" || !/^[0-9]{6}$/.test(code))) return {phase:"invalid_input"};
    const result = await send(code === null ? "logout" : "verify-authenticator", code === null ? {} : {code},
      { snapshot, epoch: authenticatorEpoch });
    if (result.phase === "complete") {
      channel.postMessage("refresh");
      refresh();
    }
    return {phase:result.phase};
  }

  const connection = {
    authenticatorRequired: () => !!authenticatorEpoch,
    verifyAuthenticator: code => continueSignIn(code),
    cancelAuthenticator: () => continueSignIn(null),
    workshop: {
      action: input => authenticated("workshop", input),
      savedScenarios: input => authenticated("workshop", input),
      reviews: input => send("reviews", input)
    },
    backups,
    flags: { publish, activity: (flagId, action, stars) => publish({ flagId, action, rating: stars ?? null }) },
    async login(provider) {
      const snapshot = controller.getSnapshot();
      const result = await send("login", { provider }, { snapshot });
      if (controller.getSnapshot() !== snapshot) throw Error("session_changed");
      const url = new URL(result.location);
      if (url.origin !== "https://dojiwnpjggufhpimpzmz.supabase.co" || url.pathname !== "/auth/v1/authorize" ||
          url.username || url.password || url.hash) throw Error("invalid_login_response");
      location.assign(url.href);
    },
    async change(action, data) {
      const snapshot = controller.getSnapshot();
      const epoch = snapshot.presentationEpoch ?? setupEpoch;
      if (snapshot.phase !== "verified" || !epoch || !["profile", "logout"].includes(action) ||
          (action === "profile" && (!snapshot.assurance.emailVerified || snapshot.assurance.profileComplete))) {
        throw Error("session_changed");
      }
      if (action === "logout") backups.stop();
      const result = await send(action, data, { snapshot, epoch });
      if (result.phase !== "complete") {
        const error = Error(result.phase);
        if (["invalid_username", "username_unavailable"].includes(result.phase)) error.code = result.phase;
        throw error;
      }
      channel.postMessage("refresh");
      refresh();
    }
  };
  current = { ...connection, controller };
  services.set(controller, connection);
  void controller.verify();
  if (location.hash === "#signed-in") {
    channel.postMessage("refresh");
    history.replaceState(null, "", location.pathname + location.search);
  }
  return controller;
}
