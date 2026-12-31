/*! Open Historia — the major updates' own banners © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Each major update's banners may have a look of their own (notes.js says how
// one is added). A theme is named here with two things:
//
//   Page     its banners, given { banner, update }: loaded only when one of
//            them is shown (the notice draws the way between pages)
//   chrome   how that way between them is dressed (UpdateNotice.jsx reads it
//            at once): { button, arrow, dot: { on, off, radius }, skip }, each
//            a style laid over the plain one; or (banner) => that, for a theme
//            that dresses each banner in its own palette (chronicleChrome.js). "everything to do with it should
//            be themed" (the owner, 2026-10-15): nothing of a theme's notice is
//            the game's own blue.
//
// A banner naming a theme that is not here is shown in the decorated default
// (UpdateNotice.jsx DefaultBanner), its way between pages in its palette.

import { lazy } from "react";

import { AI_OVERHAUL_CHROME } from "./aiOverhaulChrome.js";
import { AIR_RAID_CHROME } from "./airRaidChrome.js";
import { BACK_CHANNELS_CHROME } from "./backChannelsChrome.js";
import { CHRONICLE_CHROME } from "./chronicleChrome.js";
import { DIPLOMATIC_ATLAS_CHROME } from "./diplomaticAtlasChrome.js";
import { ESPIONAGE_2_CHROME } from "./espionage2Chrome.js";
import { MUSIC_CHROME } from "./musicChrome.js";
import { MAP_EDITOR_V2_CHROME } from "./mapEditorV2Chrome.js";
import { CAMPAIGN_RECORDS_CHROME } from "./campaignRecordsChrome.js";
import { PROJECTS_CHROME } from "./projectsChrome.js";
import { ROSTRA_CHROME } from "./rostraChrome.js";
import { SEASONS_CHROME } from "./seasonsChrome.js";
import { SHARED_WORLDS_CHROME } from "./sharedWorldsChrome.js";
import { SWARMS_CHROME } from "./swarmsChrome.js";
import { THEMES_CHROME } from "./themesChrome.js";
import { WARS_AND_FRONTS_2_CHROME } from "./warsAndFronts2Chrome.js";

const COUNCIL_CHROME = Object.freeze({
  button: { background: "#e7bb72", color: "#162d32", borderRadius: "4px", fontWeight: 700 },
  arrow: { background: "#17383b", color: "#ffe7bc", border: "1px solid #638381", borderRadius: "4px" },
  dot: { on: "#e7bb72", off: "#526e70", radius: "2px" },
  skip: { color: "#d1dfd9" },
});

const DISPATCH_CHROME = Object.freeze({
      button: { background: "#f6ca74", color: "#152128", borderRadius: "3px", fontWeight: 800 },
      arrow: { background: "#16272d", color: "#ffe2a9", border: "1px solid #63797b", borderRadius: "3px" },
      dot: { on: "#f6ca74", off: "#607579", radius: "1px" }, skip: { color: "#e5ded2" },
});

const BROWSER_CHROME = Object.freeze({
  button: { background: "#d4b46a", color: "#162c32", borderRadius: "4px", fontWeight: 700 },
  arrow: { background: "#183438", color: "#e9e1d2", border: "1px solid #68867e", borderRadius: "4px" },
  dot: { on: "#d4b46a", off: "#68867e", radius: "2px" },
  skip: { color: "#d1dfd9" },
});

const DEPLOYMENT_CHROME=Object.freeze({
  button:{background:"#e1c47e",color:"#142a30",borderRadius:"3px"},
  arrow:{background:"#1b383b",color:"#edd8a3",border:"1px solid #496566"},
  dot:{on:"#e2c482",off:"#465e5e",radius:"1px"},skip:{color:"#c8dcd8"},
});
const HISTORY_CHROME = Object.freeze({
  button: { background: "#ffd295", color: "#122927", borderRadius: "5px", fontWeight: 700 },
  arrow: { background: "#143632", color: "#ffe0ae", border: "1px solid #649584", borderRadius: "5px" },
  dot: { on: "#ffd295", off: "#588176", radius: "50%" },
  skip: { color: "#cee1dc" },
});
const POLITICAL_WORLD_CHROME = Object.freeze({
  button: { background: "#edbc67", color: "#10272b", borderRadius: "3px", fontWeight: 700 },
  arrow: { background: "#285153", color: "#f3e5bf", border: "1px solid #c3a369", borderRadius: "3px" },
  dot: { on: "#edbc67", off: "#6caeaa", radius: "2px" },
  skip: { color: "#f3e5bf" },
});

const LIVING_ATLAS_CHROME = Object.freeze({
  button: { background: "#f4ce81", color: "#10272c", borderRadius: "3px", fontWeight: 700 },
  arrow: { background: "#10272c", color: "#f4ce81", border: "1px solid #ad966b", borderRadius: "3px" },
  dot: { on: "#f4ce81", off: "#54817f", radius: "50%" },
  skip: { color: "#ebddc1" },
});

export const THEMES = Object.freeze({
  politicalWorld: { Page: lazy(() => import("./PoliticalWorld.jsx")), chrome: POLITICAL_WORLD_CHROME },
  livingAtlas: { Page: lazy(() => import("./LivingAtlas.jsx")), chrome: LIVING_ATLAS_CHROME },
  campaignHistory: { Page: lazy(() => import("./History.jsx")), chrome: HISTORY_CHROME },
  deployment: { Page: lazy(() => import("./Deployment.jsx")), chrome: DEPLOYMENT_CHROME },
  warDispatch: { Page: lazy(() => import("./WarDispatch.jsx")), chrome: DISPATCH_CHROME },
  browser: { Page: lazy(() => import("./Browser.jsx")), chrome: BROWSER_CHROME },
  council: { Page: lazy(() => import("./Council.jsx")), chrome: COUNCIL_CHROME },
  mapEditorV2: { Page: lazy(() => import("./MapEditorV2.jsx")), chrome: MAP_EDITOR_V2_CHROME },
  campaignRecords: { Page: lazy(() => import("./CampaignRecords.jsx")), chrome: CAMPAIGN_RECORDS_CHROME },
  backChannels: { Page: lazy(() => import("./BackChannels.jsx")), chrome: BACK_CHANNELS_CHROME },
  sharedWorlds: { Page: lazy(() => import("./SharedWorlds.jsx")), chrome: SHARED_WORLDS_CHROME },
  diplomaticAtlas: { Page: lazy(() => import("./DiplomaticAtlas.jsx")), chrome: DIPLOMATIC_ATLAS_CHROME },
  projects: { Page: lazy(() => import("./Projects.jsx")), chrome: PROJECTS_CHROME },
  aiOverhaul: { Page: lazy(() => import("./AiOverhaul.jsx")), chrome: AI_OVERHAUL_CHROME },
  themes: { Page: lazy(() => import("./Themes.jsx")), chrome: THEMES_CHROME },
  rostra: { Page: lazy(() => import("./Rostra.jsx")), chrome: ROSTRA_CHROME },
  airRaid: { Page: lazy(() => import("./AirRaid.jsx")), chrome: AIR_RAID_CHROME },
  espionage2: { Page: lazy(() => import("./Espionage2.jsx")), chrome: ESPIONAGE_2_CHROME },
  swarms: { Page: lazy(() => import("./Swarms.jsx")), chrome: SWARMS_CHROME },
  warsAndFronts2: { Page: lazy(() => import("./WarsAndFronts2.jsx")), chrome: WARS_AND_FRONTS_2_CHROME },
  seasonsAndWeather: { Page: lazy(() => import("./SeasonsAndWeather.jsx")), chrome: SEASONS_CHROME },
  music: { Page: lazy(() => import("./Music.jsx")), chrome: MUSIC_CHROME },
  chronicle: { Page: lazy(() => import("./Chronicle.jsx")), chrome: CHRONICLE_CHROME },
});
