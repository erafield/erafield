import React, { useId } from "react";
import { ECONOMIC_DISPLAY_CURRENCIES } from "../../runtime/economicDisplayCurrency.js";
import "./economicCurrencyChoices.css";

export default function EconomicCurrencyChoices({ value, onChoose, disabled = false }) {
  const name = useId();
  return (
    <fieldset className="ef-currency" disabled={disabled}>
      <legend>GDP display currency</legend>
      <div>
        {ECONOMIC_DISPLAY_CURRENCIES.map(({ code, name: label, symbol }) => (
          <label key={code}>
            <input type="radio" name={name} value={code} checked={value === code} onChange={() => onChoose(code)} />
            <strong data-no-translate>{code} {symbol}</strong>
            <span>{label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
