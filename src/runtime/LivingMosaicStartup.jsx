import React, { useEffect, useState } from "react";
import { translateNow } from "./translator.js";
import { reduceMotionEnabled } from "./mapSettings.js";
import { scheduleVisibleIntro } from "./visibleIntro.js";
import "./livingMosaicStartup.css";

// Presentation and library readiness are separate.
export default function LivingMosaicStartup({ libraryReady, onComplete }) {
  const [visible, setVisible] = useState(false);
  const [still] = useState(reduceMotionEnabled);
  useEffect(() => scheduleVisibleIntro({
    document,
    requestFrame: cb => window.requestAnimationFrame(cb),
    cancelFrame: id => window.cancelAnimationFrame(id),
    setTimer: (cb, ms) => window.setTimeout(cb, ms),
    clearTimer: id => window.clearTimeout(id),
    onVisible: setVisible,
    onComplete,
  }), [onComplete]);

  return (
    <div className="ef-startup" data-startup-screen="" data-no-translate=""
      data-intro-visible={visible ? "" : undefined} data-reduced-motion={still ? "" : undefined}>
      <div className="ef-startup-identity">
        <img src="/logo.png" alt="" width="128" height="128" />
        <div className="ef-wordmark">erafield</div>
      </div>
      {!libraryReady && <div className="ef-startup-status" role="status" aria-live="polite">
        {translateNow("Preparing the campaign library…")}
      </div>}
    </div>
  );
}
