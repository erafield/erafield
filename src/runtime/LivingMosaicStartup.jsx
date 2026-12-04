import React from "react";
import { translateNow } from "./translator.js";
import "./livingMosaicStartup.css";

// A cosmetic entrance only. The owner unmounts it as soon as the library
// is ready (or its existing recovery ceiling expires); no animation gates.
export default function LivingMosaicStartup() {
  return (
    <div className="ef-startup" data-startup-screen="" data-no-translate="">
      <div className="ef-startup-identity">
        <img src="/logo.png" alt="" width="128" height="128" />
        <div className="ef-wordmark">erafield</div>
      </div>
      <div className="ef-startup-status" role="status" aria-live="polite">
        {translateNow("Preparing the campaign library…")}
      </div>
    </div>
  );
}
