/*! erafield | World Tools navigation. AGPL-3.0-or-later. */
const synonyms={
    "master-ai":"freeform gm ask preview intervention correction",
    "edit-country":"change flag economy money colour color government population rename",
    ratings:"military power land air naval readiness troop quality spending technology",
    modifiers:"buff debuff temporary permanent land attack defence defense unit speed reinforcement logistics",
    supply:"manpower reserves recruitment mobilisation mobilization war weariness resources",
    equipment:"stockpile artillery tanks damaged spares repair ground",
    forces:"army armies navy fleet troops soldiers units reinforce deployment disband transfer",
    "roll-back-turn":"undo rewind restore rollback",
    reminders:"memory remember instructions",
    "history-document":"history document memory summary",
    "edit-feature":"clear cities delete features manage layers default cities markers ports rename",
    "add-feature":"build place port city landmark military base",
    "your-country":"switch nation control",
    regions:"occupation claims sovereignty",
};
export const PREFERENCE_KEY="ef.world-tools.shortcuts.v1";
export function matchesTool(entry,group,query,translate=s=>s){
    const words=[entry.title,entry.subtitle,group.title];
    const haystack=[...words,...words.map(s=>translate(s)),synonyms[entry.id]].join(" ").toLocaleLowerCase();
    return query.toLocaleLowerCase().trim().split(/\s+/).every(word=>haystack.includes(word));
}
export function normalizeShortcuts(value,ids){
    const list=a=>Array.isArray(a)?[...new Set(a.filter(id=>ids.includes(id)))]:[];
    const pins=list(value?.pins).slice(0,4);
    return {pins,recent:list(value?.recent).filter(id=>!pins.includes(id)).slice(0,3)};
}
export function updateShortcuts(state,id,ids,pin=false){
    const {pins,recent}=normalizeShortcuts(state,ids);
    if(!pin)return normalizeShortcuts({pins,recent:[id,...recent]},ids);
    return normalizeShortcuts({pins:pins.includes(id)?pins.filter(k=>k!==id):[...pins,id],recent},ids);
}
