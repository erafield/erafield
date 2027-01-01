// The hint is part of the existing self read. An older API rejects the
// optional field or omits it. Never replay a mutation or infer a staff role.
export async function getCommunitySelf(request, includeBadges = false) {
  if (includeBadges) {
    const result = await request({operation:"self", staffSetup:true, badgeCatalog:true});
    if (result.ok || !["invalid_input","INVALID_BODY","COMMUNITY_INVALID"].includes(result.code)) return result;
  }
  const reply = await request({operation:"self", staffSetup:true});
  if (!reply.ok && ["invalid_input","INVALID_BODY","COMMUNITY_INVALID"].includes(reply.code)) {
    return request({operation:"self"});
  }
  return reply;
}

// A setup prompt alone can never initiate sign-out. This is called only
// after the user separately confirms the handoff to the native window.
export async function beginStaffSetup(controller, lifecycle, epoch) {
  if (!epoch || !lifecycle || !controller.eventDriven || controller.getPresentationEpoch() !== epoch) return false;
  // Drain a queued account-change notification before signing out. Native
  // presentation is a local snapshot, without an additional provider call.
  await controller.refreshPresentation();
  const before = controller.getSnapshot();
  if (controller.getPresentationEpoch() !== epoch ||
      before.phase !== "verified" || before.assurance?.mfaSatisfied !== false ||
      !before.assurance.emailVerified || !before.assurance.profileComplete) return false;
  // The trusted host checks the linked methods and signs out as one operation.
  const opened = await lifecycle.openSignIn("staff_setup");
  await controller.refreshPresentation();
  return ["signed_in_unverified","signed_in_session_only","cancelled"].includes(opened?.phase);
}
