// Retired save fields only. Keep the recorded public debt and project progress.
// Mutate a new world object, never the scenario or original save.
export function discardLegacyLedgers(world) {
  if (!world || typeof world !== "object") return;
  delete world.nationalTreasury;
  delete world.projectFinance;
  delete world.projectFinanceDebt;
}

export function withoutLegacyLedgers(world) {
  if (!world || !["nationalTreasury", "projectFinance", "projectFinanceDebt"].some(key => Object.hasOwn(world, key))) return world;
  const copy = { ...world };
  discardLegacyLedgers(copy);
  return copy;
}
