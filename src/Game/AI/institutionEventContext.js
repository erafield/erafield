// Public facts for the ordinary skip, independent of the selected Council
// issue. A mention selects context only. Prose never executes an operation.
import { applyInstitutionLifecycleImpactBatchCore } from "../../runtime/institutionLifecycleCore.js";

const rows = value => Array.isArray(value) ? value : [];
const line = value => String(value ?? "").replace(/\s+/g, " ").trim();
const words = value => " " + line(value).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim() + " ";
const mentions = (text, name) => {
  const token = words(name);
  return token.length > 3 && text.includes(token);
};

// Never cut a government name, case reference or institution ID in half.
// Pending human replies are reserved for the player's own diplomatic thread.
export const institutionEventContext = ({ world = {}, actions, events, scriptedBeats, people = [] } = {}) => {
  const institutions = Object.values(world.institutions?.byId || {}).filter(item => item?.id && item.status !== "dissolved");
  if (!institutions.length) return "";
  const humans = new Set(people.map(name => line(name).toLowerCase()));
  const human = name => humans.has(line(name).toLowerCase());
  const focus = words([
    ...rows(actions).filter(a => !a?.status || a.status === "planned").flatMap(a => [a?.title, a?.text, a?.rawInput]),
    ...rows(scriptedBeats).flatMap(b => [b?.parentText, b?.text]),
  ].join(" "));
  const background = words([world.simulationRules, ...rows(events).slice(-8).map(e => e?.title)].join(" "));
  // A private negotiation must never become news because an invitation
  // happens to exist. Only reference offers already recorded by an event.
  const offered = new Set();
  for (const event of rows(events)) {
    for (const op of rows(event?.impacts?.institutionLifecycleOps)) {
      if (op.op === "invite") offered.add(JSON.stringify([event.date, op.institutionId, op.actorPolity, op.targetPolity]));
      if (op.op === "found") for (const target of rows(op.invitees)) {
        offered.add(JSON.stringify([event.date, op.name, op.actorPolity, target]));
      }
    }
  }
  const ranked = institutions.map(item => {
    const names = [item.id, item.name, item.shortName, ...rows(item.aliases)];
    const members = rows(item.members);
    const cases = Object.values(item.lifecycleCases || {}).filter(c =>
      c?.status === "pending" && !c.chatId && !human(c.polity) && !human(c.initiatedBy)
      && ["invitation", "founding-invitation"].includes(c.kind)
      && offered.has(JSON.stringify([c.createdDate, c.kind === "invitation" ? item.id : item.name, c.initiatedBy, c.polity])));
    const score = (names.some(name => mentions(focus, name)) ? 16 : 0)
      + (names.some(name => mentions(background, name)) ? 8 : 0)
      + (cases.length ? 4 : 0) + (members.some(m => human(m.polity)) ? 2 : 0);
    return { item, members, cases, score };
  }).sort((a, b) => b.score - a.score || (b.item.priority || 0) - (a.item.priority || 0) || a.item.id.localeCompare(b.item.id));

  const lines = [
    "INSTITUTIONS (current data, partial list, separate from Council agenda). Use exact institutionId. No player decisions, assumed votes or private negotiations in the news.",
  ];
  let remaining = 4200 - lines[0].length;
  for (const { item, members, cases } of ranked) {
    const charter = item.charter || {};
    const law = charter.lifecycle || {};
    const vote = charter.votingRule?.type || "unspecified";
    const accession = charter.proposalRules?.accession?.type || vote;
    const reform = charter.proposalRules?.["charter-amendment"] || charter.votingRule;
    const priority = m => human(m.polity) || rows(item.leaders).includes(m.polity) || mentions(focus, m.polity);
    const seats = members.length > 12 ? [...members.filter(priority), ...members.filter(m => !priority(m))].slice(0, 12) : members;
    const details = {
      institutionId: item.id, name: item.name, shortName: item.shortName || undefined, status: item.status,
      accession: law.accession?.mode || "approval", statuses: law.accession?.allowedStatuses,
      accessionVote: accession === "unspecified" ? law.approvalRule?.type || accession : accession,
      withdrawal: law.withdrawal?.mode, expulsion: law.expulsion?.mode, dissolution: law.dissolution?.mode,
      reformVote: reform?.type || "unspecified", eligible: reform?.eligibleStatuses,
      purpose: line(rows(law.purpose).join(", ")).slice(0, 140) || undefined,
      ...(cases.length ? { invitations: cases.slice(0, 4).map(c => ({
        target: c.polity, status: c.requestedStatus,
        caseId: c.id,
      })) } : {}),
    };
    const roll = seats.map(m => m.polity + (m.status === "member" ? "" : " (" + m.status + ")"));
    let entry;
    const limit = Math.min(1400, remaining - 1);
    for (;;) {
      entry = JSON.stringify({ ...details, [roll.length < members.length ? "partialRoll" : "roll"]: roll });
      if (entry.length <= limit) break;
      if (roll.length > 1) roll.pop();
      else if (details.invitations?.length) details.invitations.pop();
      else break;
    }
    if (entry.length > limit) continue;
    lines.push(entry);
    remaining -= entry.length + 1;
    if (remaining < 200) break;
  }
  return lines.join("\n");
};

// A newly created lifecycle thread belongs to this one event. Carry the
// message-level reference too, in case the inbox later folds the opener.
export const linkInstitutionInvitation = (chat, eventId) => ({
  ...chat, linkedEventId: eventId,
  messages: rows(chat.messages).map(message => ({ ...message, eventId })),
});

// Preview only. Final application starts from the original world and owns all
// chats, receipts and saved effects. A later segment can now answer an earlier
// invitation or see a provisional institution without founding it twice.
export const previewInstitutionEvents = (world, events, playerCountry, people) => {
  let preview = world;
  for (const event of rows(events)) {
    const ops = rows(event?.impacts?.institutionLifecycleOps);
    if (!ops.length) continue;
    const result = applyInstitutionLifecycleImpactBatchCore({ world: preview, ops, date: event.date, playerCountry, people });
    if (result.applied.length) preview = { ...preview, institutions: result.world.institutions };
  }
  return preview;
};
