import React from "react";
import { GAME_BUILD, normalizeGameBuildIdentity } from "../../runtime/erafieldVersion.js";
import "./browserSource.css";

const REPOSITORY = "https://github.com/erafield/erafield-public";

export default function BrowserSource({ placement, identity = GAME_BUILD }) {
  const build = normalizeGameBuildIdentity(identity);
  const revision = build?.platform === "web" && build.stage === "stable" &&
    build.sourceState === "clean" ? build.sourceCommit : null;

  return <div className="ef-browser-source" data-placement={placement}>
    <a href={REPOSITORY} rel="noopener noreferrer" target="_blank">
      <span>Source code</span>
      <small data-no-translate="">AGPL-3.0</small>
      <span aria-hidden="true">↗</span>
    </a>
    {revision && <a href={`${REPOSITORY}/tree/source-${revision}`} rel="noopener noreferrer" target="_blank">
      <span>Source for this build</span>
      <span aria-hidden="true">↗</span>
    </a>}
  </div>;
}
