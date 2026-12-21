# Private campaign backups for desktop beta 0.2.1

Games > Cloud saves uses a verified account. The same view opens from Back up campaign in the campaign details. Load cloud saves first. Review the selected game and confirm the native dialog. A restore writes a separate campaign and scenario, preserving the current selection. Each installation chooses when to restore. The client never replaces a local game in the background.

Automatic backup is off by default. It checks one selected campaign every five minutes during the current session. A pending turn defers the check. Sign-out, session changes, a conflict, or a failed transfer stop the subscription. Refresh history to check an uncertain response. A retry of the same pending bytes reuses the request ID. Two devices can start from the same revision. The first update becomes current and the other stays in history as a separate copy.

The existing 50,000,000-byte account limit includes retained revisions and unreclaimed reservations. Each changed backup includes the scenario, so large maps can fill it quickly. The client does not prune history. Keep a local export for oversized saves. History displays up to 1,000 recent revisions. Cloud backup includes saved messages and restore points. It excludes shared games and settings. Credential field checks cannot detect secrets typed into free text. Stock assets and external tile services still depend on the receiving installation.

## Coordinated release

This source change does not activate a service. The ordinary Workshop deployment (/10) stays closed to these saves. The desktop admission (/12) and the beta signing worker each pin the same reviewed desktop plan. The worker is deployed separately. An old signer will reject the new desktop plan.

1. Prepare the matching community service with the existing ordinary Workshop roles, private root and settings. Use deployment schema erafield-production-deployment/11 with portableSaves true. Verify private storage capacity and the database and storage recovery point together.
2. With the shared API stopped, apply database/access/portable_cloud_candidate.sql as the migration operator. Start the matching service. The writer checks an exact set of grants and fails closed on mixed versions.
3. Check account login and Workshop delivery, then a disposable campaign upload, list and restore from another profile. Verify another account cannot read it. Confirm the live signer matches the desktop admission before building the beta installers.
4. For rollback, stop the service, apply database/access/portable_cloud_rollback.sql after a committed migration, restore the previous service and /10 configuration and check login and Workshop again. This retains all cloud data. Restore the paired signer version if reverting the build plan.

No public Workshop publication, guest cloud access, web sync or automatic local replacement is included.
