/*! erafield | Campaign edits for the Military section of World Tools. AGPL-3.0-or-later. */
import { PRIVATE_BUILD } from "./privateBuild.js";
import { JSON_URLS } from "./assets.js";
import { getLibraryState } from "./library.js";
import { readGameData, readWorldState, mutateWorldState, normalizeWorldState } from "./gameState.js";
import { playerWriteOptions } from "./playerControlActions.js";
import { assertActorStamp } from "../../server/runtimeActorTransition.js";
import { isSharedMultiplayerSession } from "../multiplayer/client/sharedGameBridge.js";
import { isSharedGame } from "./humanPolities.js";
import { isSimulationBusy, beginSimulation, endSimulation } from "../Game/AI/simulationStatus.js";
import { unseenEvents } from "./unseenEvents.js";
import { isDissolvedPolity } from "./ownerNames.js";
import { recordGmChange } from "./gmChanges.js";
import { previewMilitaryModifier } from "./adminMilitaryModifiers.js";
import { previewMilitaryNational } from "./adminMilitaryNational.js";

const stale = () => new Error("Campaign data changed. Reload Military and review your changes again.");
// Include the source of each preview and the ledgers it may replace. Unrelated
// edits (map notes, reminders, etc.) are retained from the live document.
const dependencies = [
    "ownerCodes", "polityOverrides", "regionOwnershipOverrides", "countryStats", "warSettings",
    "warResources", "warWeariness", "groundEquipment", "nationalRosters", "battlefields",
    "units", "unitTypes", "militaryModifierStartDate", "militaryModifierChanges",
];
const signature = world => JSON.stringify(dependencies.map(key => world[key]));

function plan(world, game, owner, view, draft) {
    const input = structuredClone(draft);
    const copy = structuredClone(world);
    if (view === "modifiers") return previewMilitaryModifier(copy, game, owner, input);
    if (["ratings", "supply", "equipment"].includes(view)) return previewMilitaryNational(copy, game, owner, view, input);
    throw new Error("Choose a military tool.");
}

export function createMilitaryToolsService({
    allowed = () => PRIVATE_BUILD, shared = isSharedMultiplayerSession,
    busy = isSimulationBusy, begin = beginSimulation, end = endSimulation,
    library = getLibraryState, endpoints = JSON_URLS, gameRead = readGameData, worldRead = readWorldState,
    mutate = mutateWorldState, unseen = world => unseenEvents.unseenFor(world), loadPolities,
}) {
    const sessions = new WeakMap();
    const reviews = new WeakMap();
    const admit = game => {
        if (!allowed() || shared() || (game && isSharedGame(game))) {
            throw new Error("Military editing is only available in private single-player campaigns.");
        }
    };
    const idle = () => {
        admit();
        if (busy()) throw new Error("Finish the current turn before editing the military.");
    };
    const revealed = world => {
        if (unseen(world).size) throw new Error("Reveal the remaining events before editing the military.");
    };
    const check = ctx => {
        admit();
        if (!ctx?.id || !ctx.url || ctx.id !== library()?.activeGameId || ctx.url !== endpoints.game) throw stale();
    };
    const liveGame = async ctx => {
        check(ctx);
        const game = await gameRead({ force: true, strict: true });
        check(ctx);
        admit(game);
        if (ctx.options) assertActorStamp(ctx.options.expectedActor, game);
        return game;
    };
    const load = async () => {
        idle();
        const ctx = { id: library()?.activeGameId, url: endpoints.game };
        const game = await liveGame(ctx);
        ctx.options = playerWriteOptions(game, ctx.id);
        const world = await worldRead({ force: true, strict: true });
        const { polities } = await loadPolities(world);
        const owners = polities.filter(({ code }) => code && !isDissolvedPolity(world, code));
        const session = { game: await liveGame(ctx), world, polities: owners };
        idle();
        revealed(world);
        sessions.set(session, { ...ctx, source: signature(world), owners: new Map(owners.map(p => [p.code, p.name])) });
        return session;
    };
    const review = (session, owner, view, draft) => {
        idle();
        const ctx = sessions.get(session);
        check(ctx);
        if (!ctx.owners.has(owner) || ctx.source !== signature(session.world)) throw stale();
        const { world, ...summary } = plan(session.world, session.game, owner, view, draft);
        // Use the same key ordering, numeric defaults and identity projection as a save.
        const result = signature(normalizeWorldState(world));
        if (result === ctx.source) throw new Error("No military values have changed.");
        reviews.set(summary, { ctx, owner, view, draft: structuredClone(draft), result, display: JSON.stringify(summary) });
        return summary;
    };
    const apply = async summary => {
        idle();
        const reviewed = reviews.get(summary);
        if (!reviewed || reviewed.display !== JSON.stringify(summary)) throw stale();
        const { ctx, owner, view, draft, result, display } = reviewed;
        reviews.delete(summary);
        begin();
        try {
            await liveGame(ctx);
            const saved = await mutate(async current => {
                const game = await liveGame(ctx);
                revealed(current);
                if (ctx.source !== signature(current) || isDissolvedPolity(current, owner)) throw stale();
                const { world, ...fresh } = plan(current, game, owner, view, draft);
                if (result !== signature(normalizeWorldState(world)) || display !== JSON.stringify(fresh)) throw stale();
                const details = fresh.rows.map(r => r.label + " " + r.before + " → " + r.after).join(", ");
                return recordGmChange(world, {
                    kind: "stats", summary: ctx.owners.get(owner) + " - " + fresh.title
                        + (view === "modifiers" ? " (" + fresh.description + ")" : "") + ". " + details,
                    round: ctx.options.expectedActor.round, date: game.gameDate,
                });
            }, { strictRead: true, matchWorld: true, ...ctx.options });
            if (!saved || signature(saved) !== result) {
                throw new Error("Could not confirm all saved values. Reload Military before making further changes.");
            }
            return owner;
        } finally {
            end();
        }
    };
    return { load, review, apply };
}
