/*! erafield | Temporary movement detail in the War Room. AGPL-3.0-or-later (see LICENSE). */
// Alt is a peek, never a saved layer or a change to the selected formation.
// A tab switch, lost focus or closing the room can swallow the keyup.
export function listenRouteDetail(win, set) {
  const doc = win.document;
  let active = false;
  const show = value => {
    if (active === value) return;
    active = value;
    set(value);
  };
  const reset = () => show(false);
  const down = event => {
    if (event.key !== "Alt" || event.repeat || event.ctrlKey || event.metaKey ||
        event.target?.isContentEditable || event.target?.closest?.("input,textarea,select")) return;
    show(true);
  };
  const up = event => { if (event.key === "Alt" || !event.altKey) reset(); };
  win.addEventListener("keydown", down);
  win.addEventListener("keyup", up);
  win.addEventListener("blur", reset);
  doc.addEventListener("visibilitychange", reset);
  return () => {
    win.removeEventListener("keydown", down);
    win.removeEventListener("keyup", up);
    win.removeEventListener("blur", reset);
    doc.removeEventListener("visibilitychange", reset);
    reset();
  };
}
