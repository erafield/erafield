# erafield website deployment

For the stable game delivery path and prelaunch gate, see [the browser build guide](ERAFIELD_WEB_PRIVATE_PREVIEW.md). The landing-only procedure below applies to the historical site before game activation. Never use it to update a site serving a game.

## Original landing site


The production website is hosted on the independently created Cloudflare Pages Direct Upload project named erafield. Both https://erafield.net/ and https://erafield.pages.dev/ returned the same existing homepage on 2026-12-03. The initial Git source is the exact deployed HTML response, not a reconstruction or a copy of the upstream game's website.

## Update the site

Edit erafield-site/index.html, review the public content, commit and push to Erafield main. Open Actions > Deploy Erafield website > Run workflow > main. The workflow uploads only erafield-site, never the repository root, dist-site, server, map data, game, or private docs. At this checkpoint the site directory must contain exactly one regular file, index.html. When introducing separate public assets, extend the explicit publication contract and tests deliberately.

The repository stays private. The Pages output is public. Production dispatch is manual; ordinary pushes do not publish anything. The game release workflow is unchanged and remains a separate action.

Repository secrets: CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN. These were configured by the account owner. The workflow uses a read-only GitHub token, pinned GitHub-owned actions, and a version-pinned Wrangler CLI installed separately before the deployment secrets are exposed. Wrangler is run from its own temporary directory, not from inherited project config. The token must be scoped to the owner's Cloudflare account with Pages Edit. No token values are stored in the repository or requested in chat.

The existing website has been recovered from its public endpoint; its illustrative geometry is not the game's stock geography. The website's artwork provenance has not been independently audited. No new public content is approved by this workflow alone. Review before dispatch. A successful local test is not a successful hosted deployment; the first hosted execution still needs verification.
