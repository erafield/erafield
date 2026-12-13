# Creator submission contract — CP68D (2026-12-07)

This is an isolated QA-only workflow. No production service entitlement, verified rights or external publication is conferred.

## Native source identity

New local scenario creation records a UUID in an exclusive private creator-source.json sidecar. Ordinary edits do not replace the identity. Same-ID trash restore retains it; a new creation after deletion has a different UUID. Renamed restore requires relink. Imported bundles, derived scenarios, bundle replacement, inherited hub provenance and legacy sources without an identity are held. Native built-in-seed origin is a candidate for declaration, not a rights clearance. Sidecars are not portable export metadata or renderer authority. Replacement holds are written before bundle replacement. Existing records are not automatically adopted.

Migration 030 adds immutable native_source_id (nullable for older bindings) and owner-scoped uniqueness; a known source cannot be silently bound to another profile or adopted under a reused slug. Separate submission evidence and legacy reviewed evidence are mutually exclusive. Existing reviewed QA fixtures retain their distinct path. No new grants.

## Submission

Explicit trusted QA composition enables six private operations: sources, describe, prepare, confirm, cancel, stop. The caller must pass the existing account/profile/session gate. Source descriptors are not leases; prepare recaptures current native content and verifies credit-slot completeness. Capture is synchronous with bounded file reads, JSON validation and before/after hashes; not a cross-process file lock.

Listing metadata, attribution, categories, tags and per-slot credits are declarative only. Seed cannot be claimed as own. Embedded slots require exact credit entries. Unresolved declarations can be previewed but not confirmed. Own contributions use CC BY 4.0; third-party terms are recorded separately. Existing upstream license notices are not changed. Default runtime dependencies and underlying rights require independent review.

Prepare freezes actual native package bytes and generated LICENSE.txt, checks native projection and notice/declaration hashes, and binds exact identities and version pointer into submission evidence. Preview and cancel allocate no remote reservation. Confirm accepts exact request, package hash, submission evidence hash and explicit public-workshop acknowledgement. First confirmation rechecks source identity and eligibility. Later edits do not replace frozen bytes. Reservation and immutable evidence are written through the existing creator binding transaction. Existing independent policy, admission and storage verification remain authoritative. No renderer-supplied approval, bytes, UUID, scope or rights assertion can bypass them.

Same-session retry uses the same package and reservation. Stop ceases retry without rollback; unknown acceptance stays unknown. New submission preview bytes are currently memory-resident, so exact recovery across gateway recreation or database restart is not established. No automatic rebind/recovery or production enablement. Source identity is local creation evidence, not proof of legal ownership or a cross-device credential.

## Remaining work

Durable sealed submission/recovery state, exact fresh-source description/version consent refinement, reviewed migration/relink for existing and imported sources, real asset-level provenance, authenticated provider and storage, full native shell acceptance, and release gates. CP68D tests use synthetic geography and independent refusal; the positive native-source SQL path uses explicitly reviewed synthetic fixtures, not a self-issued declaration.
