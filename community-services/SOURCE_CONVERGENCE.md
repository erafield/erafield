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
