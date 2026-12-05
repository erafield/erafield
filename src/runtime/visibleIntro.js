// Hidden windows must not consume the player's entrance.
export const INTRO_VISIBLE_MS = 1400;
export function scheduleVisibleIntro({ document: doc, requestFrame, cancelFrame, setTimer, clearTimer, onVisible, onComplete }) {
  let frame = null, timer = null, completed = false, disposed = false;
  function cancel() {
    if (frame !== null) cancelFrame(frame);
    if (timer !== null) clearTimer(timer);
    frame = timer = null;
  }
  function reconcile() {
    if (disposed || completed) return;
    cancel();
    onVisible(false);
    if (doc.visibilityState !== "visible") return;
    frame = requestFrame(() => {
      frame = requestFrame(() => {
        frame = null;
        if (disposed || doc.visibilityState !== "visible") return;
        onVisible(true);
        timer = setTimer(() => {
          timer = null;
          if (disposed || doc.visibilityState !== "visible") return;
          completed = true;
          doc.removeEventListener("visibilitychange", reconcile);
          onComplete();
        }, INTRO_VISIBLE_MS);
      });
    });
  }
  doc.addEventListener("visibilitychange", reconcile);
  reconcile();
  return () => {
    disposed = true;
    cancel();
    doc.removeEventListener("visibilitychange", reconcile);
  };
}
