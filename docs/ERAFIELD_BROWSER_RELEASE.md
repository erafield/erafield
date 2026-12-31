# erafield browser release

The local candidate connects the game, website and account service. The release build still requires a reviewed stable commit. Protected mode requires a password for /play/ and fails closed if it is absent.

## Prepare one release

1. Reconcile main-only changes with the reviewed beta and browser changes. Review the resulting main commit, stable X.Y.Z identity, matching source, build inputs and trusted runtime inventory. Never promote the local preview directory.
2. Follow [release delivery](ERAFIELD_RELEASE_DELIVERY.md) for the signed plan, Windows signing, macOS and Linux acceptance, independent web inventory and stable package. Use the [desktop and browser checklist](ERAFIELD_STABLE_CANDIDATE.md) for installation and repository visibility. The stable workflow prepares the draft automatically. One Publish choice delivers all desktop installers and the browser from the same signed manifest. The stable assembler supplies the exact source SHA and restricted provider mode. A dirty checkout or mismatched revision fails validation.
3. Keep the existing desktop and beta signing controls separate. The cloud save validator changes the trusted runtime digest. Review and synchronize the independent beta signer pin before using that runtime in a future beta. The staging desktop account panel needs separate packaging and acceptance.

## Configure the account service after infrastructure approval

Run `node community-services/browser/release.mjs` with the locked dependencies from the reviewed revision. The listener binds to 127.0.0.1. Use one process while login state and sessions are in memory. Restarting it signs players out and interrupts pending sign-ins.

| Setting | Location | Value |
| --- | --- | --- |
| `ERAFIELD_BROWSER_RELEASE` | Service | `1` |
| `ERAFIELD_BROWSER_GAME_VERSION` | Service | Exact browser version X.Y.Z |
| `ERAFIELD_BROWSER_PORT` | Service | Optional, defaults to 8788 |
| `ERAFIELD_SUPABASE_PUBLISHABLE_KEY` | Service | Publishable key for the pinned production project. Never use an admin key. |
| `ERAFIELD_BROWSER_BRIDGE_SECRET` | Service and encrypted Pages binding | Same fresh 32 random bytes encoded as 64 lowercase hex characters |
| `ERAFIELD_PLAY_PROVIDERS` | Pages | `restricted` with the [dedicated provider worker](ERAFIELD_WEB_PRIVATE_PREVIEW.md#connecting-a-provider) |
| `ERAFIELD_PLAY_ACCESS` | Pages production plain text and GitHub website environment variable | Defaults to `protected`. Set both to `public` only for an approved public launch. |
| `ERAFIELD_PLAY_PASSWORD` | Encrypted Pages and protected website environment | Matching prelaunch password from [access setup](ERAFIELD_WEB_PRIVATE_PREVIEW.md) |

Provision DNS and TLS for the proposed bridge at https://browser-gateway.erafield.net. Reverse proxy only the supported /play-services/ and /v1/ routes to the loopback listener. Preserve bridge and version headers, individual Set-Cookie headers, request bodies and callback query strings. Disable intermediary caching. Exclude credentials, headers, cookies, callback queries and campaign payloads from logs. Keep the bridge secret out of the renderer and static files.

Confirm the production Community API at https://api.erafield.net supports this revision. Verify production Google and Discord configurations in the pinned Supabase project. Allow the game return URL at https://erafield.net/play-services/callback with its generated state parameter. The providers return to Supabase first. Keep staging clients and credentials separate.

## Coordinate the public cutover

1. Keep the original `erafield/erafield` repository and its history. Review source, tags, build inputs, archives, logs and branch contents before changing visibility. Preserve the previous site and service pair for recovery.
2. With the password gate active, check the unauthenticated challenge, authenticated signed-out session, both provider returns, save and restore, and sign-out. The automated probe cannot verify real OAuth returns.
3. After the approved repository visibility change, verify anonymous access to the repository and the exact `/tree/<full-release-SHA>` source. The stable workflow rejects public play while the source repository is private.
4. For a public game launch, set `ERAFIELD_PLAY_ACCESS` to `public` in the protected GitHub website environment and in Pages production. Run the combined release on main. Leave the restricted providers policy, fail-closed routing, account checks and encrypted bridge binding in place. The deployment checks anonymous HTML, source identity, a map byte range and the signed-out session. Verify actual account operations separately.

If delivery fails, keep or restore the gated site and its matching service version, then repeat the access and signed-out checks. A version mismatch rejects connected requests. Preserve saves and source access for any version already distributed.
