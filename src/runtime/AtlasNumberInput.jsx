import React, { useRef } from "react";
import { PRIVATE_BUILD } from "./privateBuild.js";
import { uiString } from "./translator.js";
import { stepNativeNumber } from "./stepNativeNumber.js";

// Opt-in, native number input. No draft or canonical value ownership here.
export default function AtlasNumberInput({ compact = false, onKeyDown, ...props }) {
    const inputRef = useRef(null);
    const inputProps = {...props, type:"number", onKeyDown};
    if (!PRIVATE_BUILD) return <input {...inputProps}/>;
    const blocked = Boolean(props.disabled || props.readOnly);
    const step = (event, direction) => {
        event.preventDefault();
        event.stopPropagation();
        const input = inputRef.current;
        if (!input || blocked || input.matches(":disabled")) return;
        input.focus({preventScroll:true});
        stepNativeNumber(input, direction);
    };
    const keyDown = event => {
        onKeyDown?.(event);
        // Native ArrowUp/Down already handle finite steps. The unrestricted
        // precision contract needs explicit one-unit stepping in all browsers.
        if (event.defaultPrevented || props.step !== "any" || event.altKey || event.ctrlKey || event.metaKey ||
            !["ArrowUp","ArrowDown"].includes(event.key) || blocked) return;
        event.preventDefault();
        stepNativeNumber(event.currentTarget, event.key === "ArrowUp" ? 1 : -1);
    };
    return <span className="ef-number-stepper" data-compact={compact || undefined} data-disabled={blocked || undefined}>
        <input {...inputProps} ref={inputRef} onKeyDown={keyDown}/>
        <span className="ef-number-stepper-arrows">
            {[1,-1].map(direction=><button key={direction} type="button" className="ef-number-step"
                aria-label={uiString(direction===1?"Increase":"Decrease")} title={uiString(direction===1?"Increase":"Decrease")}
                tabIndex={-1} disabled={blocked} data-direction={direction===1?"up":"down"}
                onPointerDown={event=>event.preventDefault()} onClick={event=>step(event,direction)}>
                <svg viewBox="0 0 16 10" width="14" height="9" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                    <path d={direction===1?"M3 7l5-5 5 5":"M3 3l5 5 5-5"}/>
                </svg>
            </button>)}
        </span>
    </span>;
}
