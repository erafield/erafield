/*! erafield - explicit non-party ballot inputs. AGPL-3.0-or-later. */
import {sameOfficeholder} from "./politicalActors.js";
import {visiblePoliticalObservation} from "./politicalVisibility.js";

export function candidateBallot(settings) {
  return settings?.nominees?.[0]?.weight !== undefined;
}

// A candidate estimate is a relative strength, never party influence or
// a certified vote. Incumbency applies only to the same person in this office.
export function candidateModel(settings,row,government) {
  const office=row.kind==="head-of-state" ? "headOfState" : "headOfGovernment";
  const holder=government[office];
  const approval=government.approval;
  const canAdjust=government.status!=="caretaker" && holder && visiblePoliticalObservation(holder,row.latestDate)
    && Number.isFinite(approval) && approval>=0 && approval<=100;
  let adjusted=false;
  const weighted=[];
  for (const {id,name,weight} of settings.nominees) {
    const leader={id,name};
    const incumbent=canAdjust && sameOfficeholder(holder,leader);
    const change=incumbent ? approval-(settings.openingApproval ?? 50) : 0;
    if (change) adjusted=true;
    weighted.push({id,weight:weight*(1+Math.max(-50,Math.min(50,change))*0.005)});
  }
  return {weighted,signals:adjusted ? "candidate estimates, changes in approval" : "candidate estimates",
    factors:[],adjusted};
}
