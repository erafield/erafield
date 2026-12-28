import "./portableSaves.css";
import React, { useState, useSyncExternalStore } from "react";
import { browserFor } from "../../runtime/web/browserServices.js";

export default function BrowserAccount({controller}) {
  const account = useSyncExternalStore(controller.subscribe, controller.getSnapshot);
  const api = browserFor(controller);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState(location.hash === "#login-failed" ? "Sign-in did not finish. Try again." : "");
  const signedIn = account.phase === "verified";
  const offline = ["session_invalid","unavailable"].includes(account.phase);
  async function run(action) {
    if (busy) return;
    setBusy(true);
    setFailure("");
    try {
      await action();
    } catch (error) {
      if (error?.code === "username_unavailable") setFailure("That username is taken. Choose another.");
      else if (error?.code === "invalid_username") setFailure("Choose a different username. Use 3-24 letters or numbers, with underscores only in the middle.");
      else setFailure("Account request failed. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }
  return <details className="ef-browser-account">
    <summary className="ef-button">{account.assurance?.username || (signedIn ? "Account" : offline ? "Check account" : "Sign in")}</summary>
    <div className="ef-panel">
      {offline && <button className="ef-button" disabled={busy} onClick={() => run(() => controller.verify())}>Retry connection</button>}
      {signedIn && !account.assurance.emailVerified && <p>Verify your email with your sign-in provider, then sign in again.</p>}
      {signedIn && account.assurance.emailVerified && !account.assurance.profileComplete && <form onSubmit={event => {
        event.preventDefault();
        const username = event.currentTarget.elements.username.value;
        run(() => api.change("profile", {username}));
      }}>
        <label>Public username<input name="username" required minLength={3} maxLength={24} pattern="[a-zA-Z0-9][a-zA-Z0-9_]*[a-zA-Z0-9]" /></label>
        <button className="ef-button" disabled={busy}>Create profile</button>
      </form>}
      {signedIn ? <button className="ef-button" disabled={busy} onClick={() => run(() => api.change("logout"))}>Sign out</button> :
        ["Discord","Google"].map(name => <button key={name} className="ef-button" disabled={busy || account.phase==="checking"} onClick={() => run(() => api.login(name.toLowerCase()))}>Continue with {name}</button>)}
      {failure && <p role="alert">{failure}</p>}
    </div>
  </details>;
}
