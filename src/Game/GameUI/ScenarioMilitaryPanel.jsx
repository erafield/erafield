/*! Legacy entry point: use the same staged assessment studio. */
import React from "react";
import { PRIVATE_BUILD } from "../../runtime/privateBuild.js";
export default function ScenarioMilitaryPanel({onOpenAdvanced}){
 return <section data-oh-scenario-military="" className="oh-ad-card">
  <h2>Countries' military figures</h2>
  <p>{PRIVATE_BUILD?"Assess military capabilities in the World Designer. Review generated figures before applying them to the world.":"Assess military capabilities in the Advanced Scenario Designer. Review generated figures before applying them to the scenario."}</p>
  <button type="button" onClick={onOpenAdvanced} disabled={!onOpenAdvanced}>Open Advanced Designer</button>
 </section>;
}
