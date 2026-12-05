// Independent release entrypoint. Quarantine is unconditional.
require("./erafieldDesktopGate.cjs").assertDesktopBootAllowed();
void require("./erafieldDesktopRuntime.cjs").runDesktop();
