// The hint is part of the existing self read. An older API rejects the
// optional field or omits it. Never replay a mutation or infer a staff role.
export async function getCommunitySelf(request) {
  const reply = await request({operation:"self", staffSetup:true});
  if (!reply.ok && ["invalid_input","INVALID_BODY","COMMUNITY_INVALID"].includes(reply.code)) {
    return request({operation:"self"});
  }
  return reply;
}

// A setup prompt alone can never initiate sign-out. This is called only
// after the user separately confirms the handoff to the native window.
export async function beginStaffSetup(controller, lifecycle, epoch) {
  if (!epoch || !lifecycle || controller.getPresentationEpoch() !== epoch) return false;
  // Drain a queued account-change notification before signing out. Native
  // presentation is a local snapshot, without an additional provider call.
  if (controller.eventDriven) await controller.refreshPresentation();
  const before = controller.getSnapshot();
  if (controller.getPresentationEpoch() !== epoch ||
      before.phase !== "verified" || before.assurance?.mfaSatisfied !== false ||
      !before.assurance.emailVerified || !before.assurance.profileComplete) return false;
  const refresh = () => controller.eventDriven
    ? controller.refreshPresentation()
    : controller.verify({quiet:true});
  const result = await lifecycle.signOut();
  if (result?.phase !== "signed_out") return false;
  const signedOut = await refresh();
  if (signedOut.phase !== "signed_out" || controller.getSnapshot().phase !== "signed_out") return false;
  const opened = await lifecycle.openSignIn("staff_setup");
  await refresh();
  return ["signed_in_unverified","signed_in_session_only","cancelled"].includes(opened?.phase);
}
