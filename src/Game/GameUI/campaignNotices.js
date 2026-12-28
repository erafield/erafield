/*! erafield | Campaign notification projection. AGPL-3.0-or-later. */
import { institutionsForPolity } from "../../runtime/institutions.js";
import { buildInstitutionDiplomacyView } from "../../runtime/institutionalDiplomacyView.js";
import { isPrivateCouncilChat } from "../../runtime/institutionChatVisibility.js";
import { buildInstitutionCommandBriefing, isActionableInstitutionLifecycleCase } from "./institutionCommandBriefing.js";

const key = value => String(value ?? "").trim().toLowerCase();
const badge = ({id,name,shortName,badgeKey,logoUrl,logoAsset}) => ({id,name,shortName,badgeKey,logoUrl,logoAsset});
const hidden = (record, unseen) => record?.sourceEventIds?.some(id=>unseen.has(id)) ||
    (record?.sourceIssueRef?.startsWith("event:") && unseen.has(record.sourceIssueRef.slice(6)));

// Use the same membership, voter and recipient checks as the briefing. Neither
// raw ballots nor the text of private correspondence belong in a notice.
export function institutionNotices(world, playerCountry, cases, unseen = new Set()) {
    const rows = [], badges = new Map();
    if (!playerCountry || !world?.institutions) return {rows, badges};
    const memberships = institutionsForPolity(world,playerCountry,{includeSuspended:false});
    function add(institution,kind,section,ref,preview,date,outcome) {
        const id = JSON.stringify([institution.id,kind,ref]);
        rows.push({id,source:"institution",workspace:"institutions",kind,
            institutionId:institution.id,emblem:badge(institution),sender:institution.name || institution.id,
            section,issueRef:ref,preview,outcome,gameDate:date || ""});
    }
    for (const {institution,member} of memberships) {
        if (!member || member.status==="suspended" || institution.status==="dissolved") continue;
        badges.set(institution.id,badge(institution));
        if (!Object.keys(institution.proposals || {}).length) continue;
        const view=buildInstitutionDiplomacyView({world,institutionId:institution.id,playerCountry});
        if (!view?.canParticipate) continue;
        for (const p of view.activeProposals) {
            if (hidden(institution.proposals[p.id],unseen)) continue;
            const ballot=p.status==="voting" && p.playerEligible && !p.playerBallot;
            if (ballot || p.amendmentItems.some(a=>a.playerCanResolve)) {
                add(institution,ballot?"vote":"amendment","council","proposal:"+p.id,p.title,p.lastUpdatedDate);
            }
        }
        for (const p of view.decisionHistory) {
            if (p.outcome && !hidden(institution.proposals[p.id],unseen)) {
                add(institution,"result","decisions","proposal:"+p.id,p.title,p.lastUpdatedDate,p.outcome.status || p.status);
            }
        }
    }
    for (const {institution,case:entry} of cases || []) {
        if (!institution?.id || !entry?.id || institution.status==="dissolved" ||
            !isActionableInstitutionLifecycleCase(entry,playerCountry) || hidden(entry,unseen)) continue;
        add(institution,"invitation","members",entry.id,entry.initiatedBy,entry.createdDate);
    }
    const {ownAgenda}=buildInstitutionCommandBriefing({memberRows:memberships,unseen});
    for (const item of ownAgenda) {
        const institution=badges.get(item.institutionId);
        if (institution && item.status==="queued" && !hidden({sourceIssueRef:item.issueRef},unseen)) {
            add(institution,"agenda","agenda",item.issueRef,item.focus,item.date);
        }
    }
    return {rows,badges};
}

export function messageIdentity(chat,message,badges) {
    const speaker=message?.speaker || chat?.countries?.[0]?.name;
    const country=chat?.countries?.find(c=>key(c.name)===key(speaker));
    const flag=country ? {name:country.name,code:country.code} : speaker ? {name:speaker} : null;
    return isPrivateCouncilChat(chat)
        ? {kind:"council",flag,emblem:badges.get(chat.institutionId)}
        : {kind:"letter",flag};
}

// Baseline historical results silently. Pending tasks still belong in the
// inbox on first load. Persist IDs only, scoped to this save and government.
export function reconcileNotices(rows,previous,gameKey,country) {
    const scope=JSON.stringify([gameKey,country]);
    const old=previous?.scope===scope ? previous : null;
    const known=new Set(old?.ids), read=new Set(old?.read);
    const fresh=[],unread=[],ids=[],seen=[];
    for (const row of rows) {
        ids.push(row.id);
        if (read.has(row.id) || (row.kind==="result" && !old)) {
            seen.push(row.id);
            continue;
        }
        const item={...row,gameKey,scope};
        unread.push(item);
        if (old && !known.has(row.id)) fresh.push(item);
    }
    return {state:{scope,ids,read:seen},fresh,unread};
}

export function markNoticesRead(previous,items) {
    if (!previous) return previous;
    const read=new Set(previous.read);
    for(const item of items) {
        if (item.scope===previous.scope && previous.ids.includes(item.id)) read.add(item.id);
    }
    return {...previous,read:[...read]};
}

export function stackNotice(stack,item) {
    const others=stack.filter(row=>item.chatId ? row.chatId!==item.chatId : row.id!==item.id);
    return [...others,item].slice(-4);
}
