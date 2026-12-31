import AtlasNumberInput from "../../runtime/AtlasNumberInput.jsx";
import React, { useState } from "react";
import { confirmHorizon, horizonChoice } from "./horizonChoice.js";
import AtlasIcon from "./AtlasIcon.jsx";
import "./horizon.css";
import { historyCostLabel } from "../AI/historyJump.js";

export default function HorizonChooser({ options, validDate = true, blocked, customValue, customUnit, onValue, onUnit, landingLabel, historyEstimate, onJump, onAutoJump }) {
    const [selection, setSelection] = useState(null);
    const candidate = horizonChoice(selection, customValue, customUnit);
    const estimate = validDate && candidate && historyEstimate?.(candidate);
    const choice = estimate?.tooMany || estimate?.shared ? null : candidate;
    const target = validDate && choice?.mode === "jump" ? landingLabel(choice.days) : "";
    const confirm = () => {
        if (!choice) return;
        if (confirmHorizon({ selection, customValue, customUnit, blocked, onJump, onAutoJump })) setSelection(null);
    };
    return (
        <section className="ef-horizon-chooser" aria-label="Choose a duration">
            <div className="ef-horizon-presets">
                {options.map(opt => (
                    <button key={opt.days} type="button" className="ef-button ef-horizon-preset"
                        aria-pressed={selection === opt.days} disabled={blocked}
                        onClick={() => setSelection(opt.days)}>
                        <strong>{opt.label}</strong>
                        {validDate && <span className="ef-caption" data-no-translate="">{opt.sublabel}</span>}
                    </button>
                ))}
            </div>
            <div className="ef-horizon-custom">
                <label className="ef-caption" htmlFor="ef-horizon-duration">Custom duration</label>
                <div className="ef-horizon-custom-inputs">
                    <AtlasNumberInput id="ef-horizon-duration" type="number" min="0" step="any" value={customValue}
                        disabled={blocked} placeholder="Custom"
                        onChange={event => { onValue(event.target.value); setSelection("custom"); }} />
                    <select aria-label="Duration unit" value={customUnit} disabled={blocked}
                        onChange={event => { onUnit(event.target.value); setSelection("custom"); }}>
                        <option value="hours">hours</option>
                        <option value="days">days</option>
                        <option value="weeks">weeks</option>
                        <option value="months">months</option>
                        <option value="years">years</option>
                    </select>
                    <button type="button" className="ef-button" aria-pressed={selection === "custom"}
                        disabled={blocked} onClick={() => setSelection("custom")}>Select</button>
                </div>
            </div>
            <button type="button" className="ef-button ef-horizon-auto" aria-pressed={selection === "auto"}
                disabled={blocked} onClick={() => setSelection("auto")}>
                <span>Auto-jump</span><AtlasIcon name="chevron" />
            </button>
            <div className="ef-horizon-confirmation">
                <div aria-live="polite">
                    {!validDate ? <span>Current date is unavailable.</span> : target ? <><div className="ef-caption">Lands on</div><strong data-no-translate="">{target}</strong></>
                        : selection === "auto" ? <span>Landing date is determined during Auto-jump.</span>
                        : <span className="ef-caption">Choose a duration</span>}
                    {estimate?.active && <div style={{fontSize:"0.74rem", lineHeight:1.35}}>{historyCostLabel(estimate)}</div>}
                </div>
                <button type="button" className="ef-button" data-variant="primary" disabled={blocked || !choice} onClick={confirm}>
                    Advance time
                </button>
            </div>
        </section>
    );
}
