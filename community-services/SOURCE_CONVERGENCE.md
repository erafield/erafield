# Community Services source consolidation

This subtree is the canonical private development home for erafield Community Services. The original standalone workspace and all migration bytes were preserved. R6 and the trusted Auth wire are source-only proposals, not deployed or accepted. The package lock remains independent of the shared game version. Do not run deployment, migration, or provider operations from a PR without separate approval.

## Provenance

- R6 source manifest SHA-256: 70349b159cbbf53f5e8270787f28ba9555af87a8c5c98ab5cfa0d5c26f6d5de4.
- Auth wire proposal SHA-256: 6285f9f37b017b508e0cf73c5a267bce627608a834e64957b83a30c451f32bfc.
- Trusted runtime closure SHA-256: 114d67960c567cb51c947a74d8c22b743cdc2daa10333fea41a9954c101e48fc. The closure file retains exact reviewed source/SDK file pins and package notice references; it is not an admission receipt. Install locked dependencies in an isolated workspace; reconstruct and independently verify the stage before any connected build is admitted. No node_modules, actual credentials, database backup, or private QA scenario archives are committed.
- Original 32 migrations and eight candidate access SQL files are retained; candidate SQL is not proof of actual application.

The repository includes the public CA certificate used by the reviewed R6 package, not its private key. Some historical integration tests require separately reviewed local QA fixtures. Do not replace missing fixture evidence with an automatic skip or relaxed assertion.

## Native Auth header correction (2026-12-13)

The original closure inventory above is historical. The matching Node/Electron Auth transport correction re-pins exactly one runtime module; all other source/dependency rows and package notices are unchanged. Current source closure inventory SHA-256: e76f5953180d7fec9738243731604a6d018c727f49c648b81b1e2ad02b3f51ec. Closure file SHA-256: 0b6808d9442e8edf6da6973305d6825f04b1b19e71a49d8c64b150997c4c8299. Source re-pin receipt SHA-256: 0cce1bb6d0f9e7edb4c72c69e6b5a22b43ecde9eb2f197941bc75f892fe6c73e. These are source-only pins, not native launch or successful account acceptance. Reconstruct the stage using the new reviewed closure digest; the previously installed client is unchanged.

## Admitted signup response deadline correction (2026-12-13)

The observed provider signup completed in 10.4106 seconds, exceeding both client deadlines. Only the exact production signup route receives bounded 29.5-second transport and 30-second wrapper deadlines; cancellation and all other deadlines remain. Two runtime rows are re-pinned, with all other closure inputs and notices unchanged. Current source closure inventory SHA-256: 2da3ab26faa8e80e21130f50165ffc05103b75d51ae74d4075cf05b9d4423b70. Closure file SHA-256: 7d9e95c64584b9356b55094419022043dc6bd60839d3353129b11e09a596dc68. Source re-pin receipt SHA-256: 719960a4681474b35d2c8064d0475ec6d2e145833c5aded42c1966587db55a5c. Source/test reconstruction only; not production account or installer acceptance.

## Native Auth diagnostic response stages (2026-12-13)

The real signup and email verification succeeded at the provider but native acknowledgement did not. The closed-alpha diagnostic-only proposal adds fixed operation/stage labels and a bounded asynchronous owner-local file sink, preserving all response, request and session fences. Three trusted runtime rows are re-pinned; all other source/dependency rows, generated manifest and notices are unchanged. Current source closure inventory SHA-256: 3575c1a6311b70d6892fa3dea49b733381b0dfd992d9f851fc237c73d6090d72. Closure file SHA-256: a37e9b292955126305bb63686c812e87ac61e75d28458997f7008dceac7ac63c. Source re-pin receipt SHA-256: ba88fba9f8c80a3aec6afb3e29a077cc31127a51ff4da96cd04941a3d2a3e1fa. Source/test reconstruction only; not installed-client, provider session revocation or account lifecycle acceptance.

## Native Auth cookie isolation (2026-12-13)

Actual packaged diagnostic capture identified the first rejected response predicate as Set-Cookie presence on a successful provider password sign-in. Ordinary production Auth is a JSON-token channel, not a cookie client. Discard Set-Cookie lines before reading or copying their values on the five exact admitted production routes, retaining the existing rejection outside that scope and all other request, response, session and identity checks. One trusted runtime row re-pinned; remaining inputs, dependencies and notices unchanged. Inventory SHA-256: 8c71480c6024ea1bfe2f38591f2679212d72146b34f04820071125cb473c4a84. Closure SHA-256: b7db3368a288cb20fd7f4cc877963f67de04827f35f2c6a285eced88c3947bc7. Source re-pin receipt SHA-256: af7c23a9a55edca62de12472180b381d8739ea6503ead8a204266d64cd0b9e06. Final focused tests 61/61, negative control fails on original transport. Source/test reconstruction only; no installed correction or actual sign-in acceptance.

## Recovery and OAuth transport readiness (2026-12-13)

Ordinary native password login, canonical profile and logout are established on PR #12. Separately admitted recovery and OAuth JSON channels now discard inbound Set-Cookie lines without accessing values after exact single-use request admission; existing bounded native sink accepts fixed operation labels for those channels. No route, provider, credential storage, session authorization or content permission added. Four trusted runtime rows re-pinned; remaining inputs, dependencies and notices unchanged. Inventory SHA-256: be7baa2db9ced4a6f628102052f1e078a788599987beba9f024f828648f905ad. Closure SHA-256: 4eccd14ea10c993d5b481f0d8addfb6d31a32d987cb44ed1cf5783289b2f1aca. Source re-pin receipt SHA-256: 370ddf636fa519b5bd266a5084b8edc89cfbac33316b7f4ff3fe95e69d99d2b8. Final focused tests 93/93, six new regressions; negative control fails on original transport/sink. Local synthetic and loopback tests only; actual provider recovery, OAuth, installed activation and account management remain pending.

## Account management, closed Google and remembered session (2026-12-13)

Source candidate against PR #13. 5 runtime rows re-pinned and 3 new trusted modules; all remaining inputs and dependency notices verified unchanged. Inventory SHA-256: 252a11e586639ab795a9be73e2d839b7bcda9a06f99db12b476593792db0d7ad. Closure SHA-256: 515d0bdd999f4a353ef76416c52de74dac61e3e86df79577e99b99ba7da8450c. Source re-pin receipt SHA-256: d156f023a478ba68b9a64c2bda516e4a5199d6069f7d986cab6037d71256bcaf. Focused tests 115/115. Additive migration and new private Windows vault are not admitted or deployed; native integration and provider activation require separate reviewed acceptance. See docs/ACCOUNT_MANAGEMENT_SESSION_CONTINUITY_CONTRACT.md.
