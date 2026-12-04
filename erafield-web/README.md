# Erafield website development

EWI-01 v0.1 / WP-01. Baseline: `befdbb51827783f515640418ba05ebaa4121e859`.

This directory is development source only. The existing `erafield-site/index.html` remains the production artifact. Neither production workflow nor game source is part of this work.

## Layout

- `assets/`, `styles/`: recovered visual assets and shared styles (WP-02).
- `components/`, `templates/`, `content/actions/`, `interactions/`: modular website source (WP-03/04).
- `scripts/`, `tests/`: website-only build and verification (WP-05).
- `dist/`: reserved local generated output, ignored by Git.

No game dependencies, game builds, credentials, external app installations or deployment changes are required for this initial scaffold. Production remains manual and main-only. Do not upload this source directory. Hosted previews and live submissions are separate work packages requiring their own configuration.

## Status

WP-01 establishes the directory boundary only. No functional site generator or preview is implemented yet. Follow repository conventions and communicate material scope changes in the existing Dev–Ops discussion. No visual change.
