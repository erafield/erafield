# erafield Discord integration

This module uses Node 22.22 built-in fetch and WebSocket. The host supplies the database reader, schedule, bot token and absolute path to a persistent private state directory. Importing the module has no side effects.

## Badge catalogue events

Install the matching log worker before enabling administrator badge management. Apply the optional community_discord_badge_manager.sql upgrade after community_badge_manager.sql and community_discord_report_uuid_redaction.sql. It uses the existing bridge login and cursor. Keep the report channel and role settings unchanged.

The private log records badge creation, editing, retirement, restoration, deletion, awards and revocations. It shows the badge name at the time, the acting staff member and the decision reason. Membership changes also identify the affected account. The private /badges response uses current names for displayed badges only. Custom awards do not create or assign server roles. Existing events without custom names still use their original labels.

### Badge thumbnails

After the badge manager migration, apply `community_discord_badge_art.sql` **before** rolling out the thumbnail worker. The migration keeps the old feed response intact for older workers. The new worker requests `badgeArt: true` only for event pages. Keep the existing worker cursor and state directory when upgrading or rolling back.

The private feed stores an icon once per artwork change, including the last image after a badge is deleted. This keeps delayed log deliveries accurate. The three stock icons are 64x64 PNG renders of the game's Insignia artwork. Package `deploy/discord-bot/badgeArtwork.mjs` and `validation/flagPng.mjs` with the worker.

Allow **Attach Files** in the log channel to show the thumbnail. Check `canAttachBadges` in the sync summary. Images are attached directly to the message. Missing permission or an invalid PNG leaves the text log available. No history replay, public image hosting or report-channel attachment permission is needed.

## Operating boundary

- Only guild `1577866901466386482` is supported. Supply all seven IDs as decimal strings. The keys are `guildId`, `logChannelId`, `reportsChannelId`, `moderatorRoleId`, `qaTesterRoleId`, `verifiedRoleId` and `trusteeRoleId`.
- Pin the decorated erafield-log and erafield-reports text channel IDs. Give the bot View Channel, Send Messages, Embed Links and Read Message History. Server administrators control the audience in Discord. The bot checks its own permissions and destination, but does not restrict who else can read either channel. Anyone with channel access can see the messages, including filtered comments in erafield-reports.
- Allow Manage Roles at guild level, never Administrator. Put the bot above all three synchronized roles. Leave Trustee manual, preferably above the bot. The worker refuses to assign a managed integration role or one with Administrator or Manage Roles. Keep permissions modest. The bot never changes nicknames, Trustee, unrelated roles, game permissions, links, MFA or membership evidence.
- The database computes the three desired booleans. Only an appointed moderator maps to Moderator. A linked administrator never becomes Trustee through this worker. QA Tester follows an earned Closed Beta Tester badge independently of the player's display selection. Verified follows the approved identity link. No Discord role grants game authority.
- Use only the dedicated SQL bridge. The host `query(payload)` returns parsed JSON for roles, profile, events and summary. Do not pass an administrative connection, provider credentials, raw reports or staff evidence into the worker.

## Host API

1. `discover({token,guildId})` performs real read-only Discord requests. It returns channel and role metadata, suggested IDs, readiness and any permission blocker. Review IDs against the actual guild before use. This does not create resources.
2. `createDiscordBot({token,config,query,stateDir})` constructs the worker. Use exactly one running host for each state directory. A process-local guard rejects overlapping sweeps, including a concurrent self-sync. Restrict the directory to the service account.
3. `await bot.runOnce({dryRun:true})` performs live metadata, membership and SQL reads without writes, command registration or Gateway access. It returns aggregate counts. Only the test suite uses wholly synthetic inputs.
4. `await bot.runOnce()` is a writing operation. It processes one event page of up to 25 in sequence, then reconciles the complete linked account snapshot and any previously owned assignments. A true `more` indicates another event page. Host scheduling should catch failures, back off and record only the controlled error code. Discord throttles use the server's delay. One failed stream does not roll back the other or any game decision.
5. `await bot.start()` is separate and also writes. It registers missing guild slash commands, checks the Gateway session budget and opens a WebSocket with zero intents. No public interaction endpoint is required. Check `bot.status().ready` after the asynchronous READY packet. A stopped Gateway requires host attention. `bot.stop()` closes it. Stop scheduling and await any active sweep before shutting down.
6. Existing unrelated command names remain unchanged. A colliding slash command with different options or description stops registration. Command replies are ephemeral. /verify gives link status and directions, /profile gives the caller's username, /badges shows the caller's displayed badges, /status checks the bot connection, /reports requests staff-only aggregate counts from SQL and /sync reconciles only the caller's links. The bot requests neither message content nor member lists.

## Recovery and privacy

The private `discord-worker.json` contains the guild and bot binding, the last acknowledged event, any uncertain delivery and bot-owned role records keyed by Discord IDs. It is replaced atomically. Secure and back it up with the service state. A binding mismatch or invalid state must be investigated. Starting without it replays retained events and treats current roles as manually assigned. Never edit it while the service is running.

Only successful individual role additions are recorded as owned. A role already on a member is left alone. An ambiguous addition, lost ledger or external manual reassignment of the same role may need human reconciliation. Discord supplies no atomic compare-and-set between membership reads and writes. The worker rechecks membership and the SQL profile before a change and checks Discord afterward. Preserve existing assignments if ownership cannot be established.

Reports and appeals go to erafield-reports. Decisions, account actions, staff changes and badge awards/revocations go to erafield-log. With community_discord_names.sql, new private decisions show the affected erafield username and the acting staff username. Manual administrator changes show Supabase. Appeals omit all usernames.

## Private report cards

Deploy the worker, then apply `community-services/database/access/community_discord_reports.sql` once after `community_discord_reasons.sql`. The bridge adds a fixed category, the reported title, version where applicable and the current creator username. World titles use the last listing edit for the reported version at report time, falling back to that version's original title. Reviews show the world and review author. Flag packs use the title captured with the report. Reporter account fields, appeal explanations, review bodies and evidence stay out of the card. It keeps the case ID and event number for lookup.

For reporter comments, deploy the compatible worker first and apply `community-services/database/access/community_discord_report_comments.sql` once after `community_discord_reports.sql`. Then apply `community_discord_report_uuid_redaction.sql` once to mask whole account IDs before filtering phone numbers. This also filters earlier reports when read again. It leaves the original reports and existing Discord posts unchanged. Only new report notifications in the private reports channel display the filtered explanation. The bridge masks the current reporter username, common links, email addresses, mentions, long IDs and phone-like numbers. The worker disables mentions, treats markup as text and splits long comments across fields. Free text can still identify someone through names or context. Keep the channel restricted to staff. Never copy comments into decision reasons.

Older bridges and missing details still produce a generic card. This change adds no bot privileges and does not replay messages. Preserve the existing cursor when deploying or rolling back. The previous worker ignores the additional fields.

Nonces and a durable pending marker protect retries. For an ambiguous response the worker checks up to 100 recent messages in the pinned private destination, using the bot author and event marker. If it cannot establish a safe retry because history is inaccessible or truncated, review the pending event before resuming. Delivery cannot be guaranteed exactly once across provider failures.

## Private decision reasons

Deploy the updated worker first. After the optional `community_discord_editorial.sql` and `community_discord_titles.sql` migrations, apply `community-services/database/access/community_discord_reasons.sql` once as the database operator. The migration checks the existing functions and reader grants. It leaves prior events and previously delivered messages unchanged.

Only **erafield-log** receives the staff decision reason. The worker displays **No reason recorded** for older events or missing reasons. **erafield-reports** never receives this field. Do not put reporter names, private evidence, credentials, personal details, or the text of a report or appeal in a decision reason. The worker disables mentions, treats markup as text and masks common links and identifiers. It cannot reliably identify sensitive information typed in free text.

### Manual administrator changes

In the Supabase SQL editor as `postgres`, verify the account ID and username before proceeding. Use one transaction per account. Replace the placeholders and supply a short reason safe for the private staff log. The optional `SET LOCAL erafield.admin_reason` line applies to this transaction only. Omit it to keep the reason empty.

```sql
BEGIN;
SET LOCAL ROLE erafield_migration_owner;
SET LOCAL erafield.admin_reason = 'Approved by the moderation team';
UPDATE erafield_private.accounts
 SET role = 'administrator'
 WHERE account_id = '<account-uuid>' AND username = '<username>'
   AND status = 'active' AND role IN ('player','moderator')
   AND (publishing_restricted_until IS NULL OR publishing_restricted_until <= now())
 RETURNING username, role;
COMMIT;
```

To remove an administrator, use the same transaction with an appropriate reason and replace the entire `UPDATE` statement with the following.

```sql
UPDATE erafield_private.accounts
 SET role = 'player'
 WHERE account_id = '<account-uuid>' AND username = '<username>'
   AND role = 'administrator'
 RETURNING username, role;
```

Expect one matching row. The database protects the last active administrator. The audit history records the operator's reason and the private log identifies the change as **Supabase**. The bot cannot appoint or remove an administrator.

## Offline validation

Run `node --test --test-concurrency=1 tests/communityDiscordBot.test.mjs community-services/tests/communityDiscord.test.mjs` from the game repository root. The suite uses a local PostgreSQL fixture and synthetic Discord requests. It requires no secrets or external network.

Official references for maintainers

- [Discord channel permissions and role hierarchy](https://docs.discord.com/developers/topics/permissions)
- [Guild member role endpoints](https://docs.discord.com/developers/resources/guild)
- [Messages and nonces](https://docs.discord.com/developers/resources/message)
- [Rate limits](https://docs.discord.com/developers/topics/rate-limits)
- [Gateway sessions and heartbeats](https://docs.discord.com/developers/events/gateway)
- [Guild command registration](https://docs.discord.com/developers/interactions/application-commands)
- [Interaction responses](https://docs.discord.com/developers/interactions/receiving-and-responding)
