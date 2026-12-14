import { GAME_LOADING_LOGO_URL } from "./erafieldVersion.js";
import React, { useEffect, useRef, useState } from "react";
import { translateNow } from "./translator.js";
import { reduceMotionEnabled } from "./mapSettings.js";
import { scheduleVisibleIntro } from "./visibleIntro.js";
import "./livingMosaicStartup.css";

// Presentation and library readiness are separate.
export default function LivingMosaicStartup({ libraryReady, onComplete }) {
  const [visible, setVisible] = useState(false);
  const identityRef=useRef(null);
  const [still] = useState(reduceMotionEnabled);
  useEffect(() => scheduleVisibleIntro({
    document,
    requestFrame: cb => window.requestAnimationFrame(cb),
    cancelFrame: id => window.cancelAnimationFrame(id),
    isPresented: () => {
      const identity=identityRef.current,logo=identity?.querySelector("img"),wordmark=identity?.querySelector(".ef-wordmark");
      if(!identity||!logo?.complete||!wordmark)return false;
      const style=window.getComputedStyle(identity);
      if(style.visibility!=="visible"||Number(style.opacity)<.98)return false;
      const foreground=element=>{
        const r=element.getBoundingClientRect();
        if(!r.width||!r.height)return false;
        return identity.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2));
      };
      // A broken local artwork must not strand startup; the wordmark is the
      // fallback. The admitted package must still verify the actual logo.
      return foreground(wordmark)&&(logo.naturalWidth===0||foreground(logo));
    },
    onVisible: setVisible,
    onComplete,
  }), [onComplete]);

  return (
    <div className="ef-startup" data-startup-screen="" data-no-translate=""
      data-intro-visible={visible ? "" : undefined} data-reduced-motion={still ? "" : undefined}>
      <div ref={identityRef} className="ef-startup-identity">
        <img src={GAME_LOADING_LOGO_URL} alt="" width="128" height="128" />
        <div className="ef-wordmark">erafield</div>
      </div>
      {!libraryReady && <div className="ef-startup-status" role="status" aria-live="polite">
        {translateNow("Preparing the campaign library…")}
      </div>}
    </div>
  );
}
