// The source checkout is not an approved installer assembly workspace.
// A future reviewed packaging runner must use a distinct, verified stage.
// Do not use the builder CLI directly: it can perform setup before this hook.
module.exports = async function refuseSourcePackaging() {
  throw new Error("erafield source packaging is quarantined. Reviewed installer assembly is not implemented.");
};
