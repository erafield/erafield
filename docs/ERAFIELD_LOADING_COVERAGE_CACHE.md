# erafield — exact loading artwork coverage cache

Optional loading-only derivative of the authored Modern Day 2026 geography. No gameplay geometry, canonical region identity, ownership data, or city data is altered. See server/seed/default/MODERN_DAY_SOURCE.json and LICENSE.txt for underlying source and license. No new geographic acquisition or distribution clearance is implied.

The offline compiler uses the original scanline coverage path and native worker metadata. It records per-polygon spans before owner colouring, allowing current context ownership to be resolved with the original player-last, owner/id/shift order. The shared finishing routine derives visible adjacency, palette and engraving from live ownership.

The cache is optional and exact: source geometry SHA-256, canonical owner, target IDs, candidate seats, raster dimensions and algorithm version must match. The worker verifies source bytes independently of the old native archive identity; inline/unverified geometry does not use shipped caches. Asset reads are same-origin, bounded, hash-verified and cancellable. Misses use the existing bounded native renderer. Neither cache nor native artwork is a gameplay readiness condition.

The initial cache set covers 235 of 238 owner identities at 925 x 861, and five benchmark countries at 926 x 861 and 2236 x 1440. France, Denmark and the Netherlands did not pass existing offline geometry guards at the first pane; arbitrary other sizes, changed target membership and custom geometry are not guaranteed hits. No resizing or simplification is substituted.

Regenerate explicitly with node scripts/compile-loading-coverage-cache.mjs <new-output-directory>. The compiler writes a new directory only. Review its generation receipt and exact-output regression evidence before replacing coverage-cache-manifest.json, coverageCacheManifest.js and coverage-cache-data/ together. The Vite build verifies code pins, index and every asset byte; stale or missing generated inputs refuse compilation rather than ship unverified cache. Rebuild and separately accept runtime. No automatic download, generation or release action.

Runtime 360 ms CPU / 12 s wall and original geometry guards are unchanged. Offline compilation has a separate 5 s CPU ceiling for capture; 1 MiB compressed / 4 MiB decoded per asset, 64 MiB total, bounded span/fill counts. The loader makes one optional fetch, with bounded wait. Cache assets are static build derivatives, not a growing user-profile cache.
