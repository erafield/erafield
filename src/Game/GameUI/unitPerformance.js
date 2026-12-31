/*! erafield | Scenario unit comparisons. AGPL-3.0-or-later (see LICENSE). */
import { isLandUnitType, unitFigures } from "../../runtime/unitTypes.js";
import { DEFAULT_PATROL_RADIUS_KM, eraOf, kmPerDay } from "../../runtime/unitMotion.js";
import { normalizeEra } from "../../runtime/warSettings.js";
import { divisionRatings } from "../../runtime/fronts/recruitment.js";
import { AIR_REACH_KM, ownTypeReach } from "../../runtime/fronts/air.js";
import { NAVAL_REACH_KM } from "../../runtime/naval/engine.js";
import { FITTING_OUT_DAYS } from "../../runtime/naval/fleetRegistry.js";

// Compare an ordinary class and its variants under the same conditions.
// Class movement is the map order pace, without sea crossings or terrain.
export function unitPerformance(type, gameDate, settings) {
  const { base, id } = type;
  const types = id ? [type] : [];
  const era = eraOf(gameDate, normalizeEra(settings?.era));
  const move = (speed, posture) => Number((kmPerDay(base, gameDate, { era, posture, seaShare: 0 }) * speed).toFixed(2));
  if (isLandUnitType(type)) {
    const draft = { base, specialty: "line", support: "none", ...(id ? { unitType: id } : {}) };
    const { plan, attack, defence, speed } = divisionRatings(draft, types);
    return { attack, defence, days: plan.days, reserve: plan.reserve, advance: move(speed, "assaulting"), travel: move(speed) };
  }

  // Aircraft and fleets fight by strength and combat weight. There is no
  // equivalent of a land division's absolute Attack and Defence ratings.
  const figures = unitFigures(types, { unitType: id });
  const stats = { travel: move(figures.speed), patrol: DEFAULT_PATROL_RADIUS_KM[base] };
  return base === "naval"
    ? { ...stats, reach: NAVAL_REACH_KM[era], fitting: FITTING_OUT_DAYS }
    : { ...stats, reach: id ? ownTypeReach(era) : AIR_REACH_KM[era] };
}
