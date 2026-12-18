# Windows setup artwork and verification

Windows Setup and the desktop updater each choose one of 20 local city illustrations at random when they open. Both use the roster in build-erafield/atlas/cities.txt. The chosen city stays in view through completion or refusal. No profile setting, location lookup or network access is involved. A repeat on the next launch is possible.

## Original welcome examples

| Riga | Paris | Washington, DC |
| --- | --- | --- |
| ![Riga](riga.png) | ![Paris](paris.png) | ![Washington](washington.png) |

## Installation

![Stage 3, copying game files](progress.png)

## Verification refused

![Failed preflight](refused.png)

## Stable channel

![Stable welcome](stable.png)
![Stable completion preview](stable-finish.png)

The previews use the Windows presentation code with sample build labels. The failure test used a verifier fixture that always refuses. The completion fixture simulated the stage notifications without installing anything. These images do not certify a signed build.

## Release checks

- Build the GUI shell from the reviewed AtlasSetup.cs, the city roster, twenty city SVGs, two title SVGs and the pinned project logo. Keep the installer engine and the shell together. The shell is temporary and should never be distributed as a separate download.
- In an interactive run check that closing before Install returns 1 without starting verification. After consent, the engine owns verification, staging, rollback and registration. The status bar indicates the current step out of five. Test a refusal with missing maps on a fresh machine, then a successful run with the matching parts.
- Check that /S bypasses the presentation layer and runs the same validation. Confirm an upgrade preserves profiles, restarts on the new version and retains rollback files.
- Test the Windows display scale and keyboard navigation on another machine before signing off a candidate. The existing private beta still uses local map parts for first installation.

## Artwork

The city drawings are original vector scenes for erafield, including the Daugava, the Seine and the US Capitol. They are illustrative cityscapes, not playable maps. The title shapes are outlines of the approved Playfair Display concept. Text and controls use Windows fonts. The wordmark and original mosaic identify the game. The beta channel adds a separate label.
