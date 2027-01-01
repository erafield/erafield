import {useId, useLayoutEffect, useRef, useState} from "react";
import {createPortal} from "react-dom";
import {getNativeAccountLifecycle} from "../../runtime/erafieldNativeAccountPresentation.js";
import {beginStaffSetup} from "../../runtime/staffSetupPrompt.js";
import "./staffSetupPrompt.css";

export {getCommunitySelf} from "../../runtime/staffSetupPrompt.js";

// Remember dismissal for this signed-in account in this renderer only.
// Reopening the menu should not interrupt the same player a second time.
const dismissed = new WeakMap();

export function StaffSetupPrompt(props) {
  return <SetupDialog {...props}/>;
}

// Account is available to every signed-in player. It does not depend on the
// Community self request or remember a dismissal of the automatic staff offer.
export function AccountSetupButton({controller, disabled}) {
  const [confirming, setConfirming] = useState(false);
  return <>
    <button type="button" className="ef-button" data-variant="primary" aria-haspopup="dialog"
      disabled={disabled} onClick={() => setConfirming(true)}>Set up authenticator</button>
    {confirming && <SetupDialog controller={controller} active onManualClose={() => setConfirming(false)}/>}
  </>;
}

function SetupDialog({controller, active, session, opening, onManualClose}) {
  const title = useId();
  const dialog = useRef(null);
  const starting = useRef(false);
  const [step, setStep] = useState(null);
  const lifecycle = getNativeAccountLifecycle(controller);
  const epoch = controller?.getPresentationEpoch?.();
  const key = epoch || session;
  const manual = Boolean(onManualClose);
  const visible = Boolean(active && controller && key && (manual || dismissed.get(controller) !== key));
  const stage = step?.key === key ? step.stage : manual ? "confirm" : "offer";
  const busy = stage === "working";

  useLayoutEffect(() => {
    if (!visible) return;
    const element = dialog.current;
    if (opening) opening.current = true;
    try {element.showModal();}
    finally {if (opening) opening.current = false;}
    return () => element.close();
  }, [visible, key, opening]);

  if (!visible) return null;
  function dismiss() {
    if (busy) return;
    if (manual) return onManualClose();
    dismissed.set(controller, key);
    setStep({key,stage:"later"});
  }
  async function begin() {
    if (starting.current || (stage !== "confirm" && !(manual && stage === "failed")) || !lifecycle) return;
    starting.current = true;
    setStep({key,stage:"working"});
    try {
      if (!await beginStaffSetup(controller, lifecycle, epoch)) setStep({key,stage:"failed"});
      else onManualClose?.();
    } catch {setStep({key,stage:"failed"});}
    finally {starting.current = false;}
  }
  const confirm = manual || stage === "confirm" || busy;
  return createPortal(
    <dialog ref={dialog} className="ef-staff-setup" aria-labelledby={title}
      onCancel={event => {event.preventDefault(); dismiss();}}>
      <div className="ef-staff-setup-kicker">{manual ? "Two-factor authentication" : "Community staff"}</div>
      <h2 className="ef-heading" id={title}>{confirm ? "Sign out to continue?" : "Protect your staff account"}</h2>
      {!confirm && <>
        <p>Staff tools require two-factor authentication. Pair an authenticator app on your phone to unlock them.</p>
        {!lifecycle && <p>In the desktop game, open Account and choose Set up authenticator.</p>}
      </>}
      {confirm && <p>Save your game first. Confirm your account with a linked sign-in method, scan the QR code with your phone, then sign in again with a fresh six-digit code.</p>}
      {stage === "failed" && <p role="alert">Couldn't open setup. Check your linked sign-in methods in Account and try again.</p>}
      <div className="ef-staff-setup-buttons">
        <button type="button" className="ef-button" disabled={busy} onClick={dismiss}>{confirm ? "Cancel" : "Later"}</button>
        {lifecycle && <button type="button" className="ef-button" data-variant="primary" disabled={busy}
          onClick={confirm ? begin : () => setStep({key,stage:"confirm"})}>
          {busy ? "Opening setup..." : confirm ? "Sign out and set up" : "Set up authenticator"}
        </button>}
      </div>
    </dialog>,document.body
  );
}
