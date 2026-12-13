/*! Open Historia — portions (custom-region owner labels) © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
import { loadNativeGeography } from "./nativeGeography.js";

// Complete canonical authored geometry; no overview-tile omissions.
export const loadRegionLabelGeometry=async()=>{
  try{return (await loadNativeGeography()).collection;}
  catch(error){console.error("Native label geometry unavailable",error);return {type:"FeatureCollection",features:[]};}
};
