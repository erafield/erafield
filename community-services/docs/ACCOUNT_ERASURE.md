# Closing an erafield account

Private operator procedure for a confirmed deletion request. This candidate has no game control, public route, scheduled cleanup or production activation. It requires the separately reviewed `database/access/account_erasure_candidate.sql` migration and a server-side maintenance operator. The erafield team receives requests at contact@erafield.net.

## Before touching an account

1. Open a restricted support case with a random request UUID, received time, assigned operator and review date. Record the scope in the player's words. Offer export before closure. Explain the effect on all synced revisions, the profile, login and published work. For a request about just one save or an external sign-in, keep this procedure closed.
2. Verify control through the existing authenticated account or an independently verified recovery channel. Confirm the player actually wants account closure. Match the private account UUID to the provider subject UUID from that verified session. A sender address, username, screenshot or pasted identifier alone is insufficient. Never request a password, token, API key, recovery phrase or one-time sign-in code.
3. Check account roles, disputes, appeals, legal preservation, ownership of shared work, attribution and licenses. Check the provider project and linked sign-ins, alternate accounts, storage owned by Auth, dispatch queues and support records. Inspect any identifying text in immutable versions, reviews and evidence separately. Document the reason, reviewer, scope and next review for each exception. Pause an unresolved case for individual handling. No automatic closure based on inactivity.
4. Track receipt and verification dates separately. Aim to finish ordinary verified requests within 30 days internally. Use the actual applicable deadline for each case. Escalate unresolved holds and overdue work. This target does not set a backup expiry date or a public guarantee.

## Prepare a maintenance window

- Rehearse on an isolated recovery copy with disposable users. Match the deployed identity, session, cloud, Workshop, flag, moderation and access migrations. Review permissions and run the candidate SQL separately as the authorized migration operator. It adds a private case ledger and one invoker-only completion function. It neither grants runtime access nor changes Auth tables.
- Keep the live service and writers quiescent throughout any approved execution. Stop uploads, retries, delayed workers, dispatch, login and cached access. Revoke sessions through supported administration. Account for issued access tokens until expiry or independently enforce revocation on every reader. Keep access closed after a failure until the disabled account and any remaining sessions have been checked.
- Use one dedicated PostgreSQL client connected directly to the intended database with permission to set the migration owner role. Supply the trusted server-side Supabase client for that same project and the canonical absolute `storage.privateRoot` from the matching service configuration. Validate the actual mounted volume and complete inventory independently. Use exclusive access under the store owner. The Linux path requires private file and directory modes and directory sync. No client input may select a database, service key, endpoint, path or adapter.
- Use a secure operator process with redacted logging. No credentials in arguments, game configuration, tickets or logs. Keep request identifiers and review fingerprints inside the protected case. Never expose this module to a client, upload raw previews to issue trackers or treat the operator attestations as public authentication.

## Review and execute

Import from `community-services/admin/accountErasure.mjs`. The following bindings are supplied by the approved server-side environment. Only the preview runs during review.

```js
import {previewErasure, executeErasure, verifyErasure} from './admin/accountErasure.mjs';

const ctx = {db, supabase, privateRoot};
const request = {requestId, accountId, subject};
const plan = await previewErasure(ctx, request);
```

Read all counts, the profile disposition and every referenced table. Review the current save and publication inventory against the request. Store the approved `plan.review` with the case outside the database being maintained. A changed preview requires review again. Review covers multiple campaigns, including prior, conflicted and queued revisions. It checks linked rows, active leases, file names, lengths and digests. The preview does not contact the Auth provider.

Only during a separately authorized execution, supply the operator's recorded evidence in the following form. Use the original stored fingerprint. Never derive approval automatically from a fresh preview.

```js
const approval = {
  confirm: typedConfirmation,
  review: caseRecord.approvedReview,
  verifiedAt: caseRecord.operatorCheckTimeMs,
  ownershipVerified, exportOffered, retentionReviewed,
  noHold, writersDrained, sessionsControlled
};
const receipt = await executeErasure(ctx, request, approval);
const checked = await verifyErasure(ctx, request, approval.review);
```

The operator types `ERASE <account UUID> FOR <request UUID>`. Each attestation must be true. The operator's final checks must be less than 15 minutes old when starting or resuming. No attestation replaces the underlying evidence.

## What happens and how to resume

1. The first transaction locks the account, matches one exact issuer and subject, recomputes the plan, confirms the Auth identity and records a durable case. It withdraws published scenarios, scenario packs, public collections and flags through existing owner functions. It queues all campaigns, replaces the username when references require history and disables the profile. A failed transaction here leaves the account unchanged. Check the ledger after any lost commit acknowledgement.
2. Only a committed, disabled case can enter the second transaction. It checks the frozen dependencies, exact directory and revision inventory before unlinking, verifies absence and settles outstanding reclamations. Existing triggers remove presentation copies. It then requests hard deletion of the bound Supabase Auth user and requires an explicit user-missing response. It removes the binding, applicable session markers, bookmarks, ratings and flag activity. A profile with no remaining dependencies is deleted. Otherwise the disabled pseudonymous row remains.
3. The second commit follows checks of the profile, bindings, visible content, Auth absence and storage. External actions cannot roll back with SQL. If interrupted, inspect the case, stop competing work and retry the **same request and approved fingerprint** after renewed checks. Missing files under the original committed case and a definitively missing Auth user can be reconciled. A timeout, ambiguous error, wrong volume, unexpected link, changed dependency, unrelated object or missing evidence requires investigation. Never re-enable an account to finish reclamation, disable guards, invent absence receipts or delete by directory prefix.
4. Staff, extra identity bindings, unresolved holds, active uploads, unknown dependencies and some older flag schemas require separate review. A recent rename can block masking under the existing cooldown. Escalate promptly. An error is never evidence of erasure.

## Finish the support case

A successful receipt says `application-removed-external-review-required`. It reports the profile disposition, number of verified absent revisions and remaining direct references. It does not certify destruction of all copies. A pseudonym, case UUID, account UUID, timestamps, fingerprints and linked records can still identify a player. Limit access and review continued need.

- Check public search, creator labels, downloads, review feeds, other users' content, flag attributions, support correspondence, Discord messages, operational logs, processor copies, signed evidence and backup inventories. Previously obtained downloads and local device files are outside this operation. Explain to the player what changed and which categories remain, why, and when they will be reviewed.
- Record an owner, evidence and next action for every remaining copy or exception. Restrict recovery media and confirm expiry from actual backup inventory. Keep enough protected evidence outside the restored database to prevent undoing a deletion. Review and minimize the case ledger and external evidence once the recovery and review needs expire. No automated purge is installed.
- Before a restore returns to service, reconcile every affected case against that independent register in quarantine. Run the read-only verifier against the recorded target and approved review. A missing ledger, replaced volume, restored file, identity or profile requires reconciliation. An older restore or changed volume needs a new reviewed inventory and authorized recovery plan. Do not copy success markers or replay destructive operations blindly. Verify again and record the result before reopening access.

## Local checks

Run `node --test tests/accountErasure.test.mjs` from `community-services` with locked dependencies. Tests use disposable PostgreSQL-compatible databases and real temporary files. The Supabase SDK uses an isolated synthetic transport. A real provider project, deployed schema, Linux volume, production sessions, mailbox and external retention still need separate acceptance.

See [Managing users](https://supabase.com/docs/guides/auth/managing-user-data), [Admin lookup](https://supabase.com/docs/reference/javascript/auth-admin-getuserbyid) and [Admin deletion](https://supabase.com/docs/reference/javascript/auth-admin-deleteuser).
