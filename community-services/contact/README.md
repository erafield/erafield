# Erafield email preferences

The first-party entry point is `https://api.erafield.net/contact/` when explicitly enabled. It accepts two separate choices for an optional email address. The confirmation link shows the submitted choices in the email and asks the recipient to confirm in the browser. Opening the link alone leaves preferences intact. The form also handles updates and opting out of both kinds of email.

The Discord application can link to the generic page. Contact inputs, verification links and confirmation state stay in the Erafield web flow. The service uses a private Supabase/PostgreSQL schema and has no integration with Discord or `auth.users`. The writer can only execute the two purpose-built functions. The QA and announcement reader roles can see the address and confirmation timestamp only for their respective purpose. Hosted activation provisions reader memberships and enables the scoped writer login separately.

The mail transport sends only preference confirmations. A bounded database admission (one request per address per ten minutes and up to thirty per hour) limits provider use. Pending links expire after an hour. The next intake request removes expired pending rows, and a confirmation deletes its pending row. The read roles can only access confirmed choices.

## Run synthetic acceptance

Use the locked Community Services dependencies with Node 22.22 or newer in the supported Node 22 series.

```sh
cd community-services
npm ci --ignore-scripts
node --test tests/contactPreferences.test.mjs
```

The tests use a disposable PGlite database, reserved `.test` addresses and a fake mail provider. They exercise the same HTTPS ingress handler as the deployment candidate.

## Hosted activation

Activate only after review of `database/access/contact_preferences_candidate.sql` against the hosted baseline. The explicit production setting is `"contactPreferences": true`. It requires two individually scoped systemd credentials, `db-contact-preferences` for the dedicated PostgreSQL writer login and `contact-resend-key` for a sending-only key for the verified Erafield domain. The sender is `contact@erafield.net`. Keep email link tracking disabled for confirmation mail. Verify that the deployed database role can execute the contact procedures and lacks direct access to contact and account data, then verify the live browser flow with a synthetic address.

Before sending announcements, connect the announcement read role to an approved sender with its own unsubscribe handling. Outreach and campaign delivery are separate from confirmation mail.
