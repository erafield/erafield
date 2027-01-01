import "./portableSaves.css";
import React, { useState, useSyncExternalStore } from "react";
import { browserFor } from "../../runtime/web/browserServices.js";
import { AccountCommunityTools } from "./ErafieldCommunityAdministration.jsx";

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
  const challenge = account.phase === "session_invalid" && api.authenticatorRequired();
  return <details className="ef-browser-account" open={challenge || undefined}>
    <summary className="ef-button">{account.assurance?.username || (signedIn ? "Account" : challenge ? "Verify sign-in" : offline ? "Check account" : "Sign in")}</summary>
    <div className="ef-panel">
      {challenge && <form onSubmit={event => {
        event.preventDefault();
        const field = event.currentTarget.elements.authenticator;
        const code = field.value;
        field.value = "";
        run(async () => {
          const result = await api.verifyAuthenticator(code);
          if (result.phase === "rejected") setFailure("That code was not accepted. Try the next code.");
          else if (result.phase !== "complete") setFailure("Verification expired. Sign in again.");
        });
      }}>
        <p>Sign-in needs your authenticator code.</p>
        <label>Authenticator code<input name="authenticator" type="text" inputMode="numeric"
          autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required disabled={busy}/></label>
        <button className="ef-button" disabled={busy}>Verify sign-in</button>
        <button className="ef-button" type="button" disabled={busy} onClick={() => run(() => api.cancelAuthenticator())}>Cancel sign-in</button>
      </form>}
      {offline && !challenge && <button className="ef-button" disabled={busy} onClick={() => run(() => controller.verify())}>Retry connection</button>}
      {signedIn && !account.assurance.emailVerified && <p>Verify your email with your sign-in provider, then sign in again.</p>}
      {signedIn && account.assurance.emailVerified && !account.assurance.profileComplete && <form onSubmit={event => {
        event.preventDefault();
        const username = event.currentTarget.elements.username.value;
        run(() => api.change("profile", {username}));
      }}>
        <label>Public username<input name="username" required minLength={3} maxLength={24} pattern="[a-zA-Z0-9][a-zA-Z0-9_]*[a-zA-Z0-9]" /></label>
        <button className="ef-button" disabled={busy}>Create profile</button>
      </form>}
      <AccountCommunityTools/>
      {signedIn && account.assurance.emailVerified && account.assurance.profileComplete &&
        <section aria-label="Two-factor authentication">
          <strong>Two-factor authentication</strong>
          <p className="ef-caption">{account.assurance.mfaSatisfied
            ? "Verified for this sign-in"
            : "In the desktop game, open Account and choose Set up authenticator."}</p>
        </section>}
      {signedIn ? <button className="ef-button" disabled={busy} onClick={() => run(() => api.change("logout"))}>Sign out</button> :
        !challenge && ["Discord","Google"].map(name => <button key={name} className="ef-button" disabled={busy || account.phase==="checking"} onClick={() => run(() => api.login(name.toLowerCase()))}>Continue with {name}</button>)}
      {failure && <p role="alert">{failure}</p>}
    </div>
  </details>;
}
