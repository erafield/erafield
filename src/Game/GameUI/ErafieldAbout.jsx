import { GAME_BRAND } from "../../runtime/erafieldVersion.js";
import React from "react";
import AtlasIcon from "./AtlasIcon.jsx";
import { ErafieldVersionDetails } from "./ErafieldVersion.jsx";

// Product identity is distinct from source attribution and distribution approval.
export default function ErafieldAbout() {
  return (
    <section className="ef-panel ef-about" aria-label="About erafield">
      <div className="ef-about-brand">
        <img src={GAME_BRAND.logoUrl} alt="" width="44" height="44" />
        <div>
          <div className="ef-wordmark" data-no-translate="">{GAME_BRAND.name}</div>
          <div className="ef-caption">A living world across time.</div>
        </div>
        <AtlasIcon name="info" />
      </div>
      <p>Independent historical and alternate-history strategy project.</p>
      <ErafieldVersionDetails/>
      <p className="ef-caption">
        Based on Open Historia by Nicholas Krol and contributors. Source code is licensed under AGPL-3.0-or-later; other materials retain their own licenses.
      </p>
      <p className="ef-caption">Google, Gemini and the Gemini logo are trademarks of Google LLC.</p>
    </section>
  );
}
