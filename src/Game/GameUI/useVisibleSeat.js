/*! erafield - the player's public seat during event reveal. AGPL-3.0-or-later. */
import { useEffect, useMemo, useState } from "react";
import { readEventsState, readGameData, viewAsSeen } from "../../runtime/gameState.js";
import { uiString } from "../../runtime/translator.js";
import { useUnseenEventIds } from "./useUnseenEvents.js";

// Labels only. The stored chat, player controls and actions keep their canonical
// seat. Resolve a renamed polity from the same prefix as the Politics panel.
export function useVisibleSeat(country, world, label = country) {
    const unseen = useUnseenEventIds();
    const [snapshot, setSnapshot] = useState(null);
    const renamed = country && Object.hasOwn(world?.politicalAuthority?.originalKeys || {}, country);
    const prefix = renamed && unseen.size ? JSON.stringify([...unseen]) : "";
    const request = useMemo(() => prefix ? { world, country, prefix, id: {} } : null,
        [world, country, prefix]);
    useEffect(() => {
        if (!request) return;
        let active = true;
        Promise.all([readGameData({ strict: true }), readEventsState({ strict: true })])
            .then(([game, events]) => {
                if (!active || game.country !== request.country) return;
                return viewAsSeen({ world: request.world, events, game }, { unseen: new Set(JSON.parse(request.prefix)) });
            })
            .then(seen => {
                if (active && seen?.game?.country && !seen.revealIncomplete)
                    setSnapshot({ id: request.id, name: seen.game.country });
            })
            .catch(() => {}); // Withhold the final name if the restore point is unavailable.
        return () => { active = false; };
    }, [request]);

    if (!country || (world && !prefix)) return label;
    if (!request || snapshot?.id !== request.id)
        return uiString("Your country");
    return snapshot.name === country ? label : snapshot.name;
}
