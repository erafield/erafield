# erafield physical vector basemap — private candidate

Pinned upstream: Overture Maps release 2026-11-18.0, Base inspection PMTiles. Derivative tile compilation retains MVT geometry commands, selects physical land, ocean, significant inland water, major river lines, and natural cover; drops other layers, modern land use, names, IDs, tags and feature metadata. Retain the source archive, compiler, per-tile audit and receipts locally. The inspection archives are not guaranteed production basemaps by Overture. Direct GeoParquet source compilation and distribution review remain separate work.

- Overture Maps Base theme: ODbL 1.0. https://docs.overturemaps.org/attribution/ and https://opendatacommons.org/licenses/odbl/1-0/
- © OpenStreetMap contributors. https://www.openstreetmap.org/copyright
- Daylight Map Distribution.
- © ESA WorldCover project 2020 / Contains modified Copernicus Sentinel data (2020) processed by ESA WorldCover consortium. CC BY 4.0. https://esa-worldcover.org/en/data-access and https://creativecommons.org/licenses/by/4.0/
- NOAA NCEI ETOPO 2022 remains separate CC0-1.0 elevation and bathymetry. DOI 10.25921/fd45-gt74.
- Contemporary natural cover is a cartographic reference, not historically simulated land use. No modern infrastructure, roads, buildings or settlements are sourced from this archive.
- Scenario regions remain authoritative, byte-for-byte unchanged. No clipping against visual land or water.

Private local engineering only. No rights/notice completion, public distribution, production release, provider access or installer approval is implied.
