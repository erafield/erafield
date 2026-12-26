# Shared accounts on private staging

Use this isolated Electron client to check that the desktop save library and browser use the same staging account. It uses the native campaign library and portable save implementation. It has no gameplay window. Keep it out of release builds and keep production authentication unchanged.

## Run a transfer

1. From the repository root with the development dependencies installed, run `electron scripts/staging-desktop/main.cjs` using the project's Electron executable.
2. Select **Open staging in browser**. Sign in at [private staging](https://staging.erafield.net/desktop) using Google or Discord. Use the same provider and account as in browser play. The staging key alone cannot link a desktop.
3. Choose **Link desktop**. Paste the one-time code into the staging client within 90 seconds and select **Connect**. Keep the code out of URLs, logs and support messages.
4. Choose **Create sample campaign** once. Back up **Staging transfer test** and confirm. This sends a synthetic map, campaign and two restore points to the staging account. In browser play, open Games and load cloud saves. Check for the same title.
5. On desktop choose **Restore** on the cloud revision. Confirm a separate local copy appears alongside the original. Refresh saves if an upload response is interrupted. Verify the newest revision before retrying.
6. To test isolation, sign out on both clients, close the desktop process and relaunch with the other provider. The first provider's campaign should be absent from both lists. A matching email does not merge accounts.

## Session and storage boundaries

- Mount the shared account handler from `community-services/staging/sharedAccounts.mjs` only on the private staging host. Set the provider flag only after successful broker verification. Use the existing staging save gateway and its canonical account ID. The client cannot choose an owner.
- Serve the authenticated form at the query-free `/desktop` path with a same-origin referrer policy. A no-referrer form navigation can submit a null Origin. Keep strict Origin, Fetch Metadata and single-use form nonce checks. Reload the page for a fresh form if it expired.
- Each new code supersedes the previous unused code for that account. Signing out of the browser invalidates its unused code. A redeemed desktop session has an independent 30-minute lifetime. Select **Disconnect all desktops** on the web to revoke access immediately. Desktop sign-out leaves browser play signed in. Closing the window attempts desktop logout.
- The desktop token stays in main-process memory. The desktop API permits session, history, backup, restore and logout only. It accepts no browser cookies. Up to three desktop sessions per account can be active.
- Local test libraries live under `~/.erafield-account-staging` in separate account directories. Never point them at an installed game profile. Sign-out preserves the files. If a library is locked, check for a running client or an interrupted write before attempting recovery. Do not remove ownership markers or disable filesystem checks.

## Local checks

With the project dependencies available, run `node --test community-services/staging/sharedAccounts.test.mjs scripts/staging-desktop/portable.test.mjs scripts/staging-desktop/transport.test.mjs`. These checks use synthetic data. Live provider sign-in and the deployment's private access gate require separate verification.
