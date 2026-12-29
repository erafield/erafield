/*! erafield | Division designs and army colours. AGPL-3.0-or-later (see LICENSE). */
import { mayFieldUnitType, unitTypeOf, unitTypeSlug } from "../unitTypes.js";
export const ARMS = ["infantry", "armor", "artillery", "garrison"];
export const ROLES = ["line", "breakthrough", "defensive"];
export const SUPPORTS = ["none", "engineers", "recon"];
export const KITS = ["light", "standard", "reinforced"];
export const COLOURS = ["#ecc870", "#f39880", "#d9a8f3", "#94b6ff", "#64ddce", "#b3d988", "#fff4d7"];
export const INSIGNIA = ["★", "◆", "▲", "✚", "●", "⚑", "✦"];
export const DESIGN_LIMIT = 32;

export function armyStyle(value) {
  if (!COLOURS.includes(value?.colour) || !INSIGNIA.includes(value?.insignia)) return null;
  return { colour: value.colour, insignia: value.insignia };
}
export function readStyles(raw, limit) {
  return [0,1].map(side => Array.isArray(raw?.[side]) ? Array.from(raw[side].slice(0,limit),armyStyle) : []);
}
export const kitScale = raw => raw?.kit === "light" ? 0.75 : raw?.kit === "reinforced" ? 1.25 : 1;
export const validPattern = raw => ARMS.includes(raw?.base) && ROLES.includes(raw.specialty)
  && (raw.unitType === undefined || (typeof raw.unitType === "string" && !!raw.unitType && unitTypeSlug(raw.unitType) === raw.unitType))
  && SUPPORTS.includes(raw.support) && (raw.kit === undefined || KITS.includes(raw.kit));
export const designTitle = value => typeof value === "string" ? Array.from(value.normalize("NFC")
  .replace(/[\p{Cc}\p{Cf}<>]/gu, " ").replace(/\s+/gu," ").trim()).slice(0,40).join("").trim() : "";
export function pattern(raw) {
  if (!validPattern(raw)) return null;
  const { base, specialty, support, kit } = raw;
  const design = designTitle(raw.design);
  return { base, specialty, support, ...(raw.unitType ? {unitType:raw.unitType} : {}), ...(kit && kit !== "standard" ? { kit } : {}), ...(design ? { design } : {}) };
}

// Scenario patterns are public. Campaign designs are private to the recruiting country.
export function designList(raw, campaign = false) {
  const result = [], seen = new Map();
  if (!Array.isArray(raw)) return result;
  for (const row of raw) {
    const item = pattern(row);
    if (!item?.design) continue;
    const owner = campaign ? row.owner : "";
    if (campaign && (typeof owner !== "string" || !owner.trim())) continue;
    if (!seen.has(owner)) seen.set(owner, new Set());
    const names = seen.get(owner), key = item.design.toLowerCase();
    if (names.has(key) || names.size >= DESIGN_LIMIT) continue;
    names.add(key);
    result.push(campaign ? { owner, ...item } : item);
  }
  return result;
}
export function editDesign(rows, original, choice) {
  const list = [...rows];
  const index = original == null ? -1 : list.findIndex(row => row.design === original);
  if (original != null && index < 0) throw new Error("Reopen the designer and select the template again.");
  if (choice === null && index >= 0) return list.filter((_, i) => i !== index);
  const next = pattern(choice);
  if (!next?.design) throw new Error("Give this design a name.");
  if (list.some((item,i) => i !== index && item.design.toLowerCase() === next.design.toLowerCase()))
    throw new Error("A design already uses this name.");
  if (index >= 0) list[index] = next;
  else if (list.length >= DESIGN_LIMIT) throw new Error("Remove a design before adding another.");
  else list.push(next);
  return list;
}
export function typeForDesign(types, choice, owner) {
  const type = choice?.unitType && unitTypeOf(types,choice);
  return type && type.base === choice.base && (!owner || mayFieldUnitType(type,owner)) ? type : null;
}
export function availableDesign(world, choice, owner) {
  if (!validPattern(choice) || (world.allowedUnitTypes?.length && !world.allowedUnitTypes.includes(choice.base))) return false;
  if (choice.unitType && !typeForDesign(world.unitTypes, choice, owner)) return false;
  if (world.warSettings?.presetDivisionsOnly !== true) return true;
  return designList(world.warSettings.divisionPatterns).some(row =>
    row.unitType === choice.unitType && row.base === choice.base && row.specialty === choice.specialty && row.support === choice.support &&
    (row.kit ?? "standard") === (choice.kit ?? "standard"));
}
export function campaignDesigns(world, owner) {
  return designList(world.formationDesigns, true).filter(row => row.owner === owner).map(pattern);
}
export function changeLibrary(world, owner, expected, original, choice) {
  const own = campaignDesigns(world, owner);
  if (JSON.stringify(own) !== JSON.stringify(expected)) throw new Error("The design list changed. Reopen the designer.");
  if (choice !== null && !availableDesign(world,choice,owner)) throw new Error("This design is unavailable in this scenario.");
  const others = designList(world.formationDesigns,true).filter(row => row.owner !== owner);
  const edited = editDesign(own,original,choice);
  return { ...world, formationDesigns: [...others,...edited.map(row => ({owner,...row}))] };
}
