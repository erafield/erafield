// Retain the browser's numeric stepping and the caller's existing input event contract.
export function stepNativeNumber(input, direction) {
    if (!input || input.type !== "number" || input.disabled || input.readOnly ||
        input.matches(":disabled") || input.validity.badInput || ![1,-1].includes(direction)) return false;
    const probe = input.cloneNode(false);
    probe.value = input.value;
    if (input.step === "any") {
        // Unrestricted precision fields use a one-unit arrow increment, without
        // converting their current fractional value to an integer step grid.
        probe.step = "1";
        if (input.value !== "") {
            probe.removeAttribute("min");
            probe.removeAttribute("max");
            probe.setAttribute("value", input.value);
            probe.value = input.value;
        }
    }
    try {
        if (direction === 1) probe.stepUp();
        else probe.stepDown();
    } catch { return false; }
    const next = probe.value, number = probe.valueAsNumber;
    if (next === input.value || !Number.isFinite(number)) return false;
    if (input.min !== "" && Number.isFinite(Number(input.min)) && number < Number(input.min)) return false;
    if (input.max !== "" && Number.isFinite(Number(input.max)) && number > Number(input.max)) return false;
    const win = input.ownerDocument.defaultView;
    // Bypass React's value tracker setter, then send its normal bubbling input
    // event. The canonical owner may accept or reject the change as before.
    const setter = Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, "value").set;
    setter.call(input, next);
    input.dispatchEvent(new win.Event("input", { bubbles:true }));
    return true;
}
