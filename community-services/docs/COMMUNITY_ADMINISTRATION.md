# Community administration and badges

The private /13 release adds Community operations to the authenticated Workshop action route. The service, browser session gateway, Play gate and clients need matching versions. Keep access private through acceptance. The existing /12 service has no Community administration capability.

## Prepare offline

Use Node 22.22.x and locked dependencies in community-services. Run these commands from that directory in the source checkout. Choose a new output file.

```sh
node --test --test-concurrency=2 tests/communityBridge*.test.mjs tests/communityContent.test.mjs tests/communityGovernance.test.mjs tests/communityRestoreIntegration.test.mjs tests/mfaChallenge.test.mjs browser/community*.test.mjs
node deploy/prepareCommunityAdministration.mjs ../community-administration.sql
```

The assembler reads the three SQL files under database/access. It opens no connection. Review and retain the output digest. The single transaction runs content, governance and the service bridge in order, resets each role, checks grants and leaves the new login disabled. The integration test checks the upgrade, forced rollback, replay refusal and the service on a disposable predecessor.

## Activate only after approval

1. Confirm the target database, backups, restore procedure, owner approval, maintenance window, current application version and retained /12 configuration. Inspect recovery separately. A database missing public_flag_packs or flag_catalogue.pack_memberships needs its own migration review. Never substitute flag_pack_versions.
2. Require the numbered migrations through 032, ordinary Workshop with the finalizer grant, presentation, artwork, discovery, downloads, transfer totals, portable cloud, flag publishing, flag discovery and flag collections. Rehearse on an isolated copy with equivalent grants. Verify managed database permissions for session and MFA reads. The disposable tests use a superuser for the managed postgres role.
3. Run the reviewed SQL once as the approved postgres migration operator with stop-on-error. Use a fresh connection with no enclosing transaction. If a check fails, roll back and investigate. Keep the older staff_moderation_candidate.sql path disabled.
4. Separately provision the password and login capability of erafield_community_login using the operator's secret channel. Keep erafield_community_operator as a non-login group. Its sole entry point is erafield_community_bridge.perform_action. Keep existing credentials and add the db-community systemd credential using deploy/community-administration.conf.example. Keep passwords, authentication codes and provider secrets out of JSON, logs and source.
5. On the managed Linux host, install locked production dependencies for that platform. Stage a versioned immutable service tree including the existing pinned public PostgreSQL CA. Keep all reviewed /12 config values, change schema to erafield-production-deployment/13 and add communityAdministration set to true. Require community-full mode, accountManagement, socialOnboarding, savedScenarios, ordinaryWorkshop, portableSaves and flagPublishing enabled. Keep staffModeration false and admission null. Verify configuration and credential custody, reload unit definitions, restart the approved service and require all startup role probes to pass. Check existing sessions, catalogue, Workshop downloads, cloud and flags.
6. Coordinate the browser gateway and Play gate with matching private web and desktop builds. Preserve origin, cookie, secret, release and signing controls. A compile check does not create an installer.

## Trusted staff and policy

Use stable account IDs. Staff actions require an active staff role and a verified MFA session. Discord is optional for everyone. Linking, guild membership, roles and outages cannot grant or remove game authority. The old staff observation path is unused here.

Administrators can appoint or revoke moderators, impose permanent bans and award or revoke Developer, Verified Designer and Closed Beta Tester for other players. No game, API or bot operation appoints or removes administrators. The first appointment is separate from the migration. Keep real bans out of a pilot. Plan independent review and account recovery before testing sanctions.

### Account tools and staff setup in 0.4.1

After the editorial upgrade, apply `database/access/community_directory.sql` and then `database/access/community_staff_setup.sql` with the approved migration operator. Both check their predecessors and preserve the existing grants. The second requires read access to verified factor status. Deploy the matching Workshop service and browser gateway before shipping clients. The optional Discord upgrade has its own order below.

Apply `database/access/community_staff_player_access.sql` once after staff setup. This lets active moderators and administrators keep ordinary account access, including My Workshop and publishing updates to their own worlds. It preserves the session, account revision and ownership checks. Staff actions still require two-factor authentication. No account edits or client restart are required. If My Workshop previously failed to load, choose **Try again**.

Open Account to copy your ID or open Notices & badges. Under Community → Staff → Accounts, search by all or part of a username or paste an exact account ID. Select Manage to load current details. Check the username and ID before confirming an action. Reasons can appear in the private staff log. Keep personal information and evidence out of them.

On launch or sign-in the current account check includes staff appointed before this update. It also picks up changes on the next account check. A staff member without a verified authenticator can choose Set up authenticator and confirm sign-out on desktop. Later leaves the player signed in and offers setup again on a future launch. If already paired, sign in with a fresh code to unlock Staff. Older clients receive the original account response.

Any signed-in player with a complete profile and verified email can open **Account > Two-factor authentication > Set up authenticator** in the desktop game. The button also works after choosing **Later** or if the staff prompt never appeared. Confirm sign-out only after saving. Use the private setup window to pair an authenticator, then sign in again with a fresh code. Account shows **Verified for this sign-in** when the current session used two-factor authentication. Browser players can check this status and use the desktop game for setup.

### Account refresh

Reopening the menu, using a file picker or briefly switching windows keeps the current Community view. Returning after at least five minutes away refreshes roles and notices once. To pick up a new role immediately, use **Account > Check account** on desktop. Sign-in, sign-out, credential changes and access denials still take effect independently.

The desktop game normally checks its session every 15 minutes or sooner near expiry. Authenticated Workshop reads can use the current verified credential until that check is due. The server validates each request. A refusal requires another identity check, and writes retain their separate checks.

### Changing an administrator in Supabase

Use the approved database operator in the private SQL editor. Confirm the account ID, username, active status, current role and governance revision. Never choose by username alone. Replace the three placeholders below. For removal, swap the expected and new roles and check that another active administrator remains. To promote a moderator, change the expected role accordingly. The guard blocks removal of the final active administrator.

```sql
BEGIN;
SET LOCAL ROLE erafield_migration_owner;
-- Optional after the Discord reasons upgrade. Replace or omit this line.
SET LOCAL erafield.admin_reason = 'Approved by the moderation team';
SELECT pg_advisory_xact_lock(41013,61013);
DO $staff$
DECLARE changed uuid;
BEGIN
 UPDATE erafield_private.accounts SET role='administrator'
 WHERE account_id='<confirmed UUID>'::uuid AND username='<confirmed username>'
   AND governance_revision='<current revision>'::bigint AND role='player' AND status='active'
 RETURNING account_id INTO STRICT changed;
END;$staff$;
COMMIT;
```

Check the updated governance revision, matching community_admin_history event and effective access with a fresh session. The Discord Trustee role is managed by hand.

On desktop, sign in and open Account > Set up authenticator. The game checks linked sign-in methods before signing out. If the check fails or no supported method is linked, stay signed in and retry from Account. In the setup window, choose one of the linked methods shown. For Discord or Google, use the same account in your browser. The password option appears only when email sign-in is linked. Scan the private QR code, verify it, then sign in again with a fresh six-digit code. For Discord and Google, enter the code in the desktop window after the browser returns. First-time setup never replaces an existing or unfinished factor. Recovery stays with the trusted provider. A fresh password or authenticator session within five minutes is required to appeal a temporary publishing restriction. A banned account cannot use the ordinary session for recovery. Permanent-ban reversal requires independent session revocation evidence and stays closed through this interface. Exclude real permanent bans from a pilot.

## Optional Discord worker

1. After /13, apply database/access/community_discord.sql once. Apply database/access/community_discord_names.sql once after that. Both use the same operator as the first migration. The second keeps prior events immutable and adds username snapshots only for new private log events. Verify role isolation and delivery with the communityDiscord and communityDiscordBot tests.
2. Run the separate deploy/erafield-discord.service with deploy/discord-service.mjs, productionCredentialCustody.mjs, deploy/discord-bot, the pinned CA and platform dependencies. Provision only the erafield_discord_login reader and separate bot-token and db-discord credentials. Keep passwords and tokens out of settings, URLs and logs. Verify file permissions, systemd credential ACLs and host connectivity before enabling delivery.
3. Match exact IDs against the intended guild, two private text channels and four roles. Require Manage Roles with all three automatic roles below the bot. Keep Trustee higher and Administrator disabled. Follow deploy/discord-bot/README.md for permissions, dry run and command behavior. Run check under the same service isolation before serve. Use a single worker. Preserve its private StateDirectory on upgrades and rollback.
4. Verified follows an eligible account link. Moderator follows the game moderator role. QA Tester follows an earned Closed Beta Tester badge even when hidden. The worker removes only assignments it owns. The reports channel receives case references for reports and appeals. With the optional [report cards](../deploy/discord-bot/README.md#private-report-cards) upgrade after `community_discord_reasons.sql`, reports also show the target title, version when applicable, creator or review author and a fixed category. The log shows affected usernames and staff names or Supabase for administrator changes. Keep both channels private. After `community_discord_report_comments.sql`, only the private reports channel receives a filtered reporter comment with each report. Apply `community_discord_report_uuid_redaction.sql` next to mask whole account IDs in comments. Free text may still identify its author by context. Keep reporter account data, appeal text, evidence, email addresses and provider identifiers out of both channels.
5. Check Gateway readiness, managed role counts, event cursor and pending state. Reconcile projection failures against the native ledger. A failed delivery does not undo game operations. Do not clear the cursor or resend cases blindly.

## Badge catalogue upgrade

Apply database/access/community_badge_catalog.sql after Community /13. If the Discord worker is installed, also apply database/access/community_discord_badges.sql after both the catalogue and community_discord_names.sql. Both migrations are transactional, check their predecessor and reject replay. The first retains all historic badge snapshots, including current display choices. The second keeps pre-upgrade award and revocation posts readable as Closed Beta Tester.

Use the matching API contract, desktop runtime, web gateway, game UI and bot before issuing any new awards. Older clients accept just Closed Beta Tester. Keep writes to the new catalogue closed until all readers are compatible. Restore service compatibility before rolling back clients on accounts with multiple badges. Retain the immutable history.

## Administrator badge management in 0.4.3

Open Community > Staff > Badges with an administrator account that has completed two-factor authentication for this session. The service checks the session and database role for management reads and writes. Moderators have no access to the editor, holder list, private badge history or assignment actions. The existing staff directory and activity log retain their staff access rules.

- Upload PNG, JPEG or WebP up to 5 MiB. Pan and zoom locally. Only the cropped 64 by 64 PNG is sent on confirmation. Enter a name, optional description, accent colour and priority. Higher numbers appear first after staff insignia.
- Manage up to 32 cosmetic badges including retired entries. Search holders or players by username or exact account ID. Select up to 25 accounts, review the list and enter a reason. The batch succeeds or fails together. Administrators cannot award or revoke their own badges. Banned accounts are unavailable.
- Players choose which earned badges to display under Account > Notices & badges. New awards start hidden. Revocation clears that selection. Retirement blocks new grants and preserves existing holders and display choices. Restore a retired badge to resume awards. Only retired custom badges can be deleted. Deletion removes the badge from all profiles, retains the audit history and cannot be undone.
- Administrator and Moderator follow account roles. Developer, Verified Designer and Closed Beta Tester retain permanent keys. Renaming them does not change their identity. Closed Beta Tester still controls the corresponding Discord tester role. Custom badges never confer permissions or provision Discord roles.
- Staff > Activity log searches the latest 50 actions locally. The server resolves current staff usernames and subjects in the same read. When an account is unavailable, the log keeps the staff ID under Technical details. Request IDs identify submissions across retries. The affected record is identified separately by type. The log does not look up reporters.

### Rollout and compatibility

1. Test against a backup with existing awards. Apply database/access/community_badge_manager.sql once after community_badge_catalog.sql and community_directory.sql. The migration checks the preceding bridge definition and backfills the holder index from the membership ledger.
2. Where the private Discord integration is enabled, upgrade its worker before new badge events are produced. Apply database/access/community_discord_badge_manager.sql after the manager migration and community_discord_report_uuid_redaction.sql. Verify the existing read-only bridge and event cursor.
3. Deploy the matching Community API and browser gateway, then release the matching desktop and web clients. The desktop admission pins must match the release. Test a non-staff account, a moderator, an administrator without an assured session and an assured administrator before normal use.
4. The current three-badge clients continue to receive their existing response shapes. Their display edits preserve unknown custom selections. New clients opt into catalogue data on the existing self request. They reuse public metadata by revision and cache only public images on disk. A successful edit changes the revision. Routine reads never download the original artwork.

For rollback, stop new management writes first. Retain the migrated ledger and a compatible API and bot while any newer clients or pending events remain. Do not replay old migrations over data containing custom keys.

## Featured scenarios and verification

Community opens on Featured. One of up to five eligible scenarios gets the large card for this launch. The other cards keep their slot order. Browse and filtered results still show the official labels. An empty selection leaves the full catalogue available.

With MFA, open a published scenario and choose **Manage scenario tags**. Administrators can manage Featured and Verified on any eligible scenario, including their own. Moderators can only manage other creators' scenarios. Pick the action, enter a private reason, review the target and confirm. The server checks the current publication and staff role again at submission.

- **Featured** uses the first free slot for 30 days. It follows the scenario across published versions. Remove a placement to free its slot immediately. A sixth pick is refused without replacing an earlier one.
- **Verified** records review of the exact published version. New versions need fresh review. Verification is independent of placement and of the creator's Verified Designer badge.
- Author-supplied tags never confer either status. Decisions and reasons appear in the private staff audit. The public response exposes only the two status flags and existing placement metadata.

### Upgrade order

1. After approval, back up and check the ordinary Workshop discovery and presentation migrations, Community /13 and `database/access/community_badge_catalog.sql`. Run `database/access/community_editorial.sql` once as the managed database operator. Then apply `database/access/community_editorial_admin.sql` once to allow administrators to manage their own scenarios. Both migrations preserve existing placements.
2. For the optional private Discord log, update the worker first. After both the editorial upgrade and `database/access/community_discord_badges.sql`, apply the remaining migrations once in order. `community_discord_editorial.sql` records new editorial actions, `community_discord_titles.sql` adds the public title and version when available, and `community_discord_reasons.sql` includes staff decision reasons in the private log. Keep reporter details, report text and evidence out of these reasons. The worker can be offline during moderation. See [operator instructions](../deploy/discord-bot/README.md#private-decision-reasons).
3. Deploy the matching API and gateway before the web and desktop clients. Verify the trusted runtime and authorize the reviewed beta signer separately. Requests with `editorial=1` return the two flags. Existing clients retain their original response shape. A typed unsupported-query response permits fallback to the old catalogue.
4. In a private test, fill five slots, try a sixth, remove one and refill it. Verify a scenario, publish a new version, then confirm that the placement remains while verification clears. Check that an administrator can manage both labels on their own work and a moderator cannot. Check guests, a staff session without MFA and a non-staff creator. Confirm retries produce a single receipt and optional log entry. Preserve all history during rollback.

## Private acceptance

- Use distinct player, creator, staff and independent reviewer accounts. Report an exact scenario version. Inspect the title, version, report and text preview. Record a rule and reason. Verify that owners, reporters, revoked staff and sessions missing MFA cannot decide it.
- Recheck discovery, Featured, saved results and a fresh download. Existing installed files and campaigns remain intact. Check the creator notice, independent appeal and validated restoration. Retry a lost reply using its original request ID. Confirm one decision and one audit receipt.
- Repeat with a flag, a public pack and a review. Hide a pack and check its individual flags. Hide a flag and check the pack and fresh copies. A previously cached thumbnail is insufficient. Pack checks compare membership and digests before storage. They provide no server lock across pages.
- Restoration checks stored bytes and recorded rights for ordinary-file scenarios and eligible original flags under CC BY 4.0 or CC0 1.0. Incompatible legacy material stays unavailable. A database record cannot establish external legal rights.
- Check moderator appointment and prompt revocation in an open session. Check notices, a temporary restriction, appeal, an independent review and the activity log. The activity panel shows the latest 50 entries. The account history and sanction queue are bounded to 16 per result.
- Award all three cosmetic badges to a test player. Select several in Notices & badges. Check the profile, scenario, flag, pack and review from another signed-in account. Rename the player, revoke one badge and verify its peers stay visible. Re-award it and confirm it stays hidden until selected. Refresh and sign out. No badge may open Staff. Signed-out viewers do not receive indicators.

## Rollback

Stop the optional Discord unit first and retain its state. Close access to the pilot and quiesce writes. Restore the prior service, gateway, gate and clients together, including the reviewed /12 configuration and credential set. Disable the new login and drain existing operator connections through the approved operator. Retain all removals, notices, evidence, receipts and audit history. Verify hidden content stays unavailable before reopening. Never drop moderation tables or overwrite later decisions to roll back a client. If the previous version cannot preserve a hold, keep that operation closed pending a forward repair.
