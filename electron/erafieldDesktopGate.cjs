// Private erafield checkout: fail closed until the independent desktop boot
// path is implemented and accepted. No environment or channel override.
function assertDesktopBootAllowed() {
  throw new Error("erafield desktop boot is quarantined: independent runtime and geographic acceptance are pending.");
}
module.exports = { assertDesktopBootAllowed };
