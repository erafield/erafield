/*! erafield - open a battle directly from the campaign Dispatch. AGPL-3.0-or-later. */
import React, { useMemo, useSyncExternalStore } from "react";
import { formatGameDateShort } from "../../runtime/gameDates.js";
import { useRuntimeState } from "../../runtime/useRuntimeState.js";
import { latestCampaignContact, readCampaignDays, watchCampaignDays } from "../Map/frontCampaignReport.js";
import { playerFronts } from "./warRoomData.js";
import { useTurnRunning } from "./useTurnRunning.js";
import { isSimulationBusy } from "../AI/simulationStatus.js";
import { placeOf } from "./warReport.js";
import { ContactLosses } from "./warReportLosses.jsx";
import { WarIcon } from "./WarAtlasKit.jsx";
import "./warAtlasDispatch.css";

const selectFields = w => w?.battlefields;
const selectWars = w => w?.wars;

export default function WarAtlasDispatch({ country, date, openReport }) {
  const days = useSyncExternalStore(watchCampaignDays, readCampaignDays, readCampaignDays);
  const fields = useRuntimeState("world", selectFields);
  const wars = useRuntimeState("world", selectWars);
  const running = useTurnRunning();
  const report = useMemo(() => !running && country && date && fields?.length ?
    latestCampaignContact(days, playerFronts(fields, country, wars), fields, country, date) : null,
  [days, fields, wars, country, date, running]);
  if (!report) return null;
  const { event, name, warId } = report;
  const opponents = event.ours === "attacker" ? event.defender.members : event.attacker.members;
  return <button type="button" className="ef-campaign-report" data-ef-campaign-report={event.id}
    onClick={() => {
      if (!isSimulationBusy() && readCampaignDays() === days) {
        openReport({ country, date, name, warId, id: event.id, day: event.day });
      }
    }}>
    <WarIcon name="sword" color="#e2c680" size="1.55em"/>
    <span>
      <span className="ef-campaign-line"><strong data-no-translate>{placeOf(event)}</strong>
        <span data-no-translate>{formatGameDateShort(event.date)}</span></span>
      <span className="ef-campaign-line"><span data-no-translate>{opponents.join(", ")}</span>
        <b data-favourable={(event.ours === "attacker") === event.advanced}>
          {event.ours === "attacker" ? event.advanced ? "We advanced" : "Our attack stalled"
            : event.advanced ? "Enemy advanced" : "Our line held"}
        </b>
      </span>
      <ContactLosses entry={event} />
    </span>
    <WarIcon name="chevron" color="#e2c680" size="1.16em"/>
  </button>;
}
