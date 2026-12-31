# erafield browser build and private access

The hosted game at `https://erafield.net/play/` follows the published stable desktop version. Only an ordinary, signed stable release from the reviewed history of `main` can supply it. Neither a push to main nor a desktop beta release deploys the game. There is no hosted beta site.

## Local development

Use the locked project dependencies, a disposable browser profile and two existing local directories. The build reads the files in place. Do not fetch missing files from upstream.

- `ERAFIELD_WEB_MAP_CACHE` is the absolute version directory containing the eight desktop assets in `scripts/map-assets.json`, with `public/assets/` and `server/data/stock/` below it.
- `ERAFIELD_WEB_SEED_ROOT` is the absolute directory containing `server/seed/default/` and `server/seed/earlier/`. It defaults to the checkout. Only the two default and two historical GeoJSON files come from this directory. The current checkout provides the scenario definition, scripts and game data.

Run these in order from the project root.

```powershell
node scripts/erafield-web-preview.mjs --check
npm run build:web
npm run preview:web
```

Open http://127.0.0.1:4179/play/ locally. The server binds to loopback only. No Cloudflare credentials or password are required for local development. Do not expose this port via a tunnel. Stop the server before switching branches. The command refuses to overwrite an existing `dist-erafield-private`. Preserve or relocate a prior build first. The first launch seeds IndexedDB, which is specific to the browser profile and origin. Save exports separately before clearing site data.

The local preview verifies the desktop inventory, the web manifest and seed hashes from `docs/erafield-web-acceptance.json`. Check the actual desktop source receipt when updating these pins. The authored scenario geometry differs from the smaller base map used by the editor. The physical archives are checked, split and indexed locally. No original archive is loaded into the renderer at startup. The local receipt records byte verification only. It cannot certify a stable release.

## Browser AI

For a standalone local preview, set `$env:ERAFIELD_PLAY_PROVIDERS='direct'` in the same shell before both building and serving a fresh preview. Clear the variable and restart the server to disable it. For the connected game use the [browser release configuration](ERAFIELD_BROWSER_RELEASE.md). It requires restricted providers and keeps the prelaunch access gate.

In standalone direct mode, add a connection through AI setup or Settings. Any HTTPS provider with an OpenAI chat completions or Anthropic messages base URL can be configured. Native Gemini, OpenAI and Anthropic requests are also supported. Use the base URL including any version prefix. For instance, Ollama usually uses `http://localhost:11434/v1`. A key is optional for compatible servers that accept unauthenticated requests. Only use endpoints you trust with the campaign and key. Use HTTPS on shared networks.

The browser contacts the chosen server directly, except for Command Code. Its required session header fails browser preflight, so requests to its standard base pass through the erafield host. The host can see the provider key and game context. It forwards only the three fixed Command Code operations, without site credentials, cookies or redirects. Keep request headers and bodies out of logs. Other endpoints must allow the game origin, methods and headers through CORS. Local servers may also require browser permission and HTTPS. A custom protocol needs a compatible adapter. Do not expose a local server to the internet to resolve a browser error.

Key fields stay in page memory. Re-enter keys after a reload. Connection names, models, URLs and custom parameters are saved. Never put secrets in those fields. This change does not erase any keys saved by older builds. Test with disposable credentials and a synthetic campaign. External account services, multiplayer and public Workshop API access remain separate work.

### Connected account rehearsal

Connected previews default to same-origin access. They reject the standalone `direct` mode. Set `ERAFIELD_CONNECTED_PREVIEW=1` and `ERAFIELD_PLAY_PROVIDERS=restricted` for a fresh local build, then pass `mode: "restricted"` to `startConnectedPreview` with that build. The server verifies the HTML policy and refuses a mismatch. Keep the staging Host check and authenticated proxy in front of every route, including the relay.

Restricted mode keeps the page's connections limited to the erafield origin and Gemini model operations. OpenAI, Anthropic and compatible providers use a dedicated browser worker served at `/play/_ai/provider.js`. It can connect to HTTPS endpoints and HTTP loopback on `localhost` or `127.0.0.1`. The provider address, request and key travel from the tab to the provider. The worker omits cookies and referrers and refuses redirects. The erafield host still handles the three fixed Command Code operations. Offline mode serves neither the worker nor the relay.

### Connecting a provider

1. Open **Custom** in AI setup. Choose OpenRouter, Local Ollama, LM Studio or Groq, or select a protocol and enter a base URL with its API version. OpenAI and Anthropic also have native options. Only choose servers you trust with your campaign data.
2. Enter the key if required. A local server that permits anonymous access can use a blank key. Choose **Load models**, select a model, and save. If the server has no model list, enter its model ID manually. To edit an existing setup use **Settings → AI → Connections**, then select the connection under **Models**.
3. For local Ollama use `http://localhost:11434/v1`. Set `OLLAMA_ORIGINS` to the exact browser origin, such as `https://erafield.net`, restart Ollama, and grant the browser's local network permission if prompted. For LM Studio use `http://localhost:1234/v1` and enable CORS. Keep local servers on loopback. A different device needs an HTTPS endpoint with appropriate origin permissions.
4. Keys last only for the current page. Re-enter them after reload. Changing the provider or base URL clears the key field. If a browser blocks a request, check the exact origin, CORS preflight headers and local network permissions. Provider access still depends on the selected server and model supporting the requested API.

For offline verification, inject local account fixtures via `authFactory` and `request`, a synthetic `providerRequest` for the relay, and a browser test transport that confines Gemini to loopback. Keep live credentials out of the harness. Run `node --test scripts/erafield-connected-preview.test.mjs community-services/browser/*.test.mjs server/erafieldBrowserServices.test.js server/erafieldPlayProviders.test.js server/erafieldBrowserProviderFlow.test.js` with both dependency trees installed. The identity integration test runs the SQL migrations in a temporary in-memory database.

## Stable build and delivery

Run `node scripts/erafield-web-preview.mjs --stable <reviewed-commit>` on the same clean stable source used for desktop with the same held inputs. It produces `dist-erafield-stable-site` with the original landing page and compiled game. The compiler checks the version, channel, platform and commit. This command never signs, uploads, changes a channel or creates a release.

After both compilers finish, run the following command from that same clean checkout. Use the actual desktop build identity JSON and a fresh output file outside the repository.

    node scripts/erafield-website-delivery.mjs candidate <reviewed-commit> <desktop-identity.json> <absolute-output.json>

The command checks both compiler identities against the reviewed version and commit. It inventories the stable site, verifies its landing document and renderer, and writes an unsigned web candidate for review. Keep it outside the deployed site. The candidate cannot authorize packaging or deployment. After upload, the website workflow also checks the private login challenges, the exact game HTML and the first 16 KiB of the region map against the staged files.

The release authority must bind the full static inventory and both compiler identities in the signed stable manifest. The existing `erafield-website-delivery.mjs pack` step consumes those signed inputs. Keep the Pages handler outside the signed game data. Deploy only through the reviewed website workflow after publication and authorization. Its website-update mode preserves the signed live game and changes only the landing document. The first stable deployment requires stable-release mode. See [stable release preparation and recovery](ERAFIELD_RELEASE_DELIVERY.md#preparing-a-private-stable-release-with-play) for the signed Windows and browser pack, protected draft review and optional rollout.

## Private prelaunch gate

- Keep the existing landing-only production workflow in service until a complete first stable rollout. Coordinate the transition to the release-preserving workflow on main. Never run the old landing-only upload over a live game.
- Configure Pages production Functions to fail closed. Store the same randomly generated 32-character base64url value as the encrypted Pages production secret and protected GitHub environment secret `ERAFIELD_PLAY_PASSWORD`. Generate 24 random bytes with a password manager and encode as unpadded base64url. Keep the value out of source, logs, static files and client build variables.
- The connected build requires `ERAFIELD_PLAY_PROVIDERS=restricted` and an encrypted browser bridge secret. The deployment checks the destination, fail-closed setting, secret bindings and provider mode before upload. The post-deploy check verifies the policy and the signed-out session without calling an AI provider. Only the landing page is public. The handler requires HTTPS on erafield.net and the username `admin` for the game, account operations, direct file requests and root aliases. Alternate domains cannot serve game files. A missing or malformed password disables access.
- Keep the password in the browser's HTTP authentication prompt only. Credentials may be remembered for the browser session. Close the private browser session after testing. Anyone admitted can retain downloaded files. This is a private testing gate, separate from player accounts.
- After an authorized rollout, verify redirects, private paths, alternate domains, map ranges, a fresh campaign and reload on the actual host. The workflow tests an anonymous challenge and authenticated release identity. A failed post-upload check requires inspection. No automatic public launch or rollback is implied.
