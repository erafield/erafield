# Account linking in the private desktop game

This development entrypoint uses the same desktop renderer, local server, profile preparation, campaign library and native backup consent as the game. It runs only in an unpackaged test assembly. It has no production login, update, publication or release path.

## Play a disposable campaign

1. Close any other copy of the private game that uses port 4180. Start the private staging game launcher from the QA assembly. A new local profile is created for each process. Use only disposable campaigns.
2. Select **Private staging → Link account** or press **Ctrl+Shift+L**. The account sign-in control in the game opens the same dialog. Sign in through the browser with the same provider and account as browser play. Use the private staging key only at the staging gate. Choose **Link desktop** and enter its 90-second code in the game dialog.
3. In **Games → Cloud saves**, choose **Load cloud saves**. Confirm that the intended account and revision are shown. **Restore a copy** creates a separate campaign and map. Choose **Back to games** and play the copy. A previous active campaign stays selected until you choose another game.
4. To transfer back, select the campaign and choose **Back up now**. Confirm the native prompt. Refresh the browser cloud history. If the upload outcome is uncertain, check history before trying again. Automatic backups require a separate confirmation and apply to one selection in this session.
5. Sign out from the game when finished. Browser logout is independent. Use **Disconnect all desktops** on the staging site to revoke outstanding access. A different provider or account needs a new game process. The temporary local profile may remain on disk. A subsequent launch starts clean and does not reopen it.

## Boundaries for engineers

- Build the private desktop renderer in a separate assembly. Include the current native runtime and server, the validation modules, approved local seed inputs and all non-test files for this entrypoint under `scripts/staging-desktop`. The QA assembly has a `.private-staging-game` marker. The marker alone grants no account access. Never add the staging files to the release launcher or installer.
- Set `ERAFIELD_STAGING_ASSETS` to an existing verified desktop map cache. The entrypoint checks the pinned manifest, seed digests and all eight assets, then boots through `runDesktop`. No map acquisition. Only the game listener at `http://127.0.0.1:4180/` receives the scoped game bridge. Other renderer frames have no authority over the local campaign library.
- The link panel has its own sandboxed session. Only the main process obtains the desktop bearer. The save bridge uses existing origin, frame, selection and native confirmation checks. Session verification failures close access. A failed verification can require a new code even after a temporary network outage. Pairing is cancelled on game navigation.
- A download can retry once for a transient connection error, timeout or HTTP 502, 503 or 504. Both attempts use the original revision ID and digest. An invalid archive, stale session, auth failure or mismatched digest cannot trigger a blind retry. Uploads are never automatically retried by this transport. The existing browser and standalone companion retain their separate behavior.
- Run the staging desktop test files with Node's test runner. For release checks, keep the desktop boot, profile, package preparation and private renderer suites enabled. Test a real restored game in the private desktop launch before considering release work.
