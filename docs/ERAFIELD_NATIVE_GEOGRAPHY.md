# erafield native geography

Architecture decision (owner, 2026-12-07): Modern Day is the sole canonical stock political geography. No GADM provider or fallback. Legacy region IDs and gid0 are opaque compatibility identifiers, not a claim about geometry origin or sovereignty. Scenario-owned historical or custom geometry remains authoritative for that scenario.

Version: erafield-modern-day-2026-12-07-v1
Source SHA-256: 34ce5561b5a9a8de69619b98ce8ada89c39457cf3ae7a65b8a28121e19a27c4a

Owner states the map was hand-drawn by them and disputes inherited Git attribution. Exact recovered blob identity, references, contributions and commercial rights remain to be verified. No release approval. City and physical basemap independence are separate.

Generation: run node scripts/generate-native-geography.mjs <absolute source> <absolute isolated output> against the pinned Modern Day bytes and installed lockfile dependencies. The script refuses changed source or different existing output bytes, writes four candidate files and exhaustively decodes both archives. Country polygons are geographic groups, not sovereign owners. Two antimeridian clips affect tile input only.

Native local asset manifest entries must never be acquired from remote hosting. Desktop and web use the same hashes; web default-regions.geojson is an alias of the editor seed. Existing desktop and web acceptance records remain blocked pending review. Do not install over an existing profile.

Integration phase 1: asset contracts and source generation. Catalogues, rendering authority, compatibility migration, and end-to-end acceptance are separate gates; no claim of completion until those pass.
