/*! OpenHistoria - native source receipt links to existing Council message IDs.
 * No duplicate transcript, model-authored linkage, or new request.
 */
import { diffGameDays } from "./gameDates.js";
import { consideredInstitutionAgenda, institutionAgendaSourceKey } from "./institutionAgendaLedger.js";

const list = value => Array.isArray(value) ? value : [];
const clean = value => String(value ?? "").replace(/\s+/g, " ").trim();
const lower = value => clean(value).toLocaleLowerCase();
export const MAX_COUNCIL_DIALOGUE_MESSAGES = 12;
const MAX_DIALOGUE_TURNS = 3;
const MAX_DIALOGUE_AGE_DAYS = 90;

// An explicitly present but damaged link must not fall back to legacy
// positional inference. IDs are opaque and case-sensitive.
export const normalizeCouncilDialogueIds = value =>
  Array.isArray(value) && value.length > 0 && value.length <= MAX_COUNCIL_DIALOGUE_MESSAGES
  && value.every(id => typeof id === "string" && id.length <= 160 && id === id.trim() && id.length > 0)
  && new Set(value).size === value.length ? [...value] : [];

const currentMember = (institution, speaker, standing) => list(institution.members).some(member =>
  lower(member.polity) === lower(speaker) && lower(member.status || "member") !== "suspended"
  && (!standing || lower(member.status || "member") === "member"));
const usable = message => ["user","leader"].includes(lower(message?.role)) && clean(message.speaker) && clean(message.text);

export const readCouncilDialogueFloor = ({institution, channel, humans, date}) => {
  if (!institution || lower(institution.status || "active") !== "active"
    || !channel || lower(channel.status || "open") !== "open") return null;
  const root = consideredInstitutionAgenda(institution).at(-1);
  if (!root || root.decision !== "discussed" || root.dialogueStatus !== "open" || !institutionAgendaSourceKey(root)) return null;
  const turns = Number(root.dialogueTurns), count = Number(root.dialogueMessageCount);
  const age = diffGameDays(root.dialogueLastDate || root.date,date);
  if (!Number.isInteger(turns) || turns < 0 || turns >= MAX_DIALOGUE_TURNS
    || !Number.isInteger(count) || count < 2 || age === null || age < 0 || age > MAX_DIALOGUE_AGE_DAYS) return null;
  const messages = list(channel.messages);
  let start, linked;
  if (Object.hasOwn(root,"dialogueMessageIds")) {
    linked = normalizeCouncilDialogueIds(root.dialogueMessageIds);
    if (!linked.length) return null;
    start = messages.findIndex(message => message.id === linked[0]);
    if (start < 0 || linked.some((id,i) => messages[start+i]?.id !== id)) return null;
  } else {
    // Only the original, exact NPC suffix can establish a legacy floor.
    // Do not guess which historic messages an interrupted legacy receipt owned.
    if (count !== messages.length) return null;
    start = count - turns - 1;
    const legacy = messages.slice(start,count);
    if (start < 0 || legacy.length !== turns+1 || legacy.some(message=>lower(message.role)!=="leader")) return null;
    linked = normalizeCouncilDialogueIds(legacy.map(message=>message.id));
    if (!linked.length) return null;
  }
  const thread = messages.slice(start);
  const ids = normalizeCouncilDialogueIds(thread.map(message=>message.id));
  if (!ids.length || ids.length >= MAX_COUNCIL_DIALOGUE_MESSAGES || thread.some(message=>!usable(message))
    || lower(thread[0].role)!=="leader"
    || (root.actorPolity && lower(thread[0].speaker)!==lower(root.actorPolity))) return null;
  const unique = new Set(ids);
  if (messages.filter(message=>unique.has(message.id)).length !== ids.length) return null;
  // New HUMAN lines may intervene on the current floor. Unlinked NPC speech,
  // formal notices, or other subjects cannot be adopted by adjacency.
  const standing = Boolean(root.sourceIssueRef);
  if (thread.slice(linked.length).some(message=>lower(message.role)!=="user"
    || !humans.has(lower(message.speaker)) || !currentMember(institution,message.speaker,standing))) return null;
  if (!currentMember(institution,thread.at(-1).speaker,standing)) return null;
  return {root,thread,ids};
};

// Native interactive request token, kept outside the provider contract.
// Exact message contents, not just equal counts or repeated wording.
export const councilDialogueFloorToken = (channel,floor) => floor ? {
  channelId: channel.id,
  sourceKey: institutionAgendaSourceKey(floor.root),
  turns: Number(floor.root.dialogueTurns),
  lines: floor.thread.map(message=>[message.id,message.role,message.speaker,message.time,message.text]),
} : null;

export const matchesCouncilInteractiveFloor = ({institution,channel,humans,date,token}) => {
  const floor = readCouncilDialogueFloor({institution,channel,humans,date});
  return Boolean(floor && lower(floor.thread.at(-1).role) === "user"
    && JSON.stringify(councilDialogueFloorToken(channel,floor)) === JSON.stringify(token));
};

export const captureCouncilInteractiveFloor = ({institution,channel,humans,date,player,playerMessage}) => {
  if (!clean(playerMessage)) return null;
  const floor = readCouncilDialogueFloor({institution,channel,humans,date});
  const last = floor?.thread.at(-1);
  if (!last || lower(last.role)!=="user" || lower(last.speaker)!==lower(player)
    || !humans.has(lower(player)) || clean(last.text)!==clean(playerMessage)) return null;
  return councilDialogueFloorToken(channel,floor);
};

// Called only in the existing native interactive batch writer after its
// accepted speech is persisted. It does not claim semantic agreement or
// bind any unlinked proposal, change a vote, or extend the autonomous cap.
export const linkCouncilInteractiveReplies = ({institution, before, after, humans, date, token, chatEvents}) => {
  if (!token || !before || before.id!==after?.id) return institution;
  const floor = readCouncilDialogueFloor({institution,channel:before,humans,date});
  if (!floor || JSON.stringify(councilDialogueFloorToken(before,floor))!==JSON.stringify(token)
    || lower(floor.thread.at(-1).role)!=="user") return institution;
  const messages = list(after.messages);
  // Retention may remove older, unrelated history. The exact linked floor
  // must still survive contiguously and unmodified, with only this reply after it.
  const at = messages.findIndex(message=>message.id===floor.ids[0]);
  if (at < 0 || floor.thread.some((message,i)=>{
    const actual=messages[at+i];
    return !actual || [actual.id,actual.role,actual.speaker,actual.time,actual.text].some((value,j)=>value!==token.lines[i][j]);
  })) return institution;
  const appended = messages.slice(at+floor.ids.length);
  const expected = list(chatEvents).filter(event=>event.kind==="message").map(event=>event.id);
  if (!appended.length || JSON.stringify(appended.map(message=>message.id))!==JSON.stringify(expected)
    || appended.some(message=>!usable(message) || lower(message.role)!=="leader"
      || humans.has(lower(message.speaker)) || !currentMember(institution,message.speaker,Boolean(floor.root.sourceIssueRef)))) return institution;
  const ids = normalizeCouncilDialogueIds([...floor.ids,...expected]);
  if (!ids.length) return institution;
  return {...institution,agendaConsiderations:list(institution.agendaConsiderations).map(entry=>entry===floor.root
    ? {...entry,dialogueMessageIds:ids,dialogueMessageCount:messages.length,
      ...(ids.length === MAX_COUNCIL_DIALOGUE_MESSAGES ? {dialogueStatus:"closed"} : {})} : entry)};
};
