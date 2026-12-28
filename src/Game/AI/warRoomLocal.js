/*! erafield | Local staff reports for a game without a chat model. AGPL-3.0-or-later (see LICENSE). */
import { commandTitle, generalsOf } from "../../runtime/fronts/command.js";
import { delegationOf, personalTroopsOf } from "../../runtime/fronts/warHandover.js";
import { commandOfSpeaker, doingText } from "./warRoomContext.js";

const count = n => n === 1 ? "1 formation" : n + " formations";
const title = general => general.army || commandTitle(general.command);
const location = army => army.at ? " near " + army.at.replace(/^(city|region):\s*/i, "") : "";
const supply = armies => {
  const reported = armies.filter(g => g.reported);
  if (!reported.length) return "We have no supply report for these formations yet.";
  const cut = reported.reduce((n, army) => n + army.cut, 0);
  if (cut) return count(cut) + (cut === 1 ? " is" : " are") + " cut off. Check Supply for the affected ground.";
  if (reported.length < armies.length) return "No encirclements reported so far. Some units have yet to report.";
  return "No units reported cut off. Open Supply to check for stretched lines.";
};

// No network and no natural-language orders. An offline question can only
// read an existing contingent. The normal talk operation persists the reply.
export function localStaffReply({ record, side, player, message }) {
  const words = String(message ?? "").trim().toLowerCase();
  const generals = generalsOf(record, side, { member: player });
  if (!player || !generals.length) throw new Error("No general commands your troops here.");
  const number = words.match(/\b(?:army\s*\d+|\d+(?:st|nd|rd|th)?\s+army|(?:first|second|third|fourth|fifth)\s+army)\b/i);
  const named = generals.find(g => [g.army, g.name].some(value => value && words.includes(value.toLowerCase())));
  const target = named || (number && generals.find(g => g.command === commandOfSpeaker(number[0], generals)));
  const reply = text => ({ lines: [{ who: (target || generals[0]).command, text }], names: [], orders: [] });
  if (number && !target) return reply("That army is outside our command here. See Your armies for the units on this front.");
  const roster = (target ? [target] : generals).map(g => ({
    ...g, reported: Number.isFinite(record.brief?.commands?.[side]?.[g.command]?.cut),
  }));
  const total = roster.reduce((n, g) => n + g.n, 0);
  const mean = Math.round(roster.reduce((n, g) => n + g.pct * g.n, 0) / total);
  if (/\b(command|control|ai|hybrid|manual|delegate|take over|hand (back|over)|in charge|automati\w*)\b/.test(words)) {
    const mode = delegationOf(record, side, player);
    const personal = new Set(personalTroopsOf(record, side, player));
    const direct = roster.reduce((n, g) => n + g.troops.filter(id => personal.has(id)).length, 0);
    const scope = target ? title(target) : "This front";
    if (mode === "generals") return reply(scope + " is under Full AI. We direct all " + count(total) + ". A personal order switches the front to Hybrid.");
    if (mode === "hybrid") {
      const remaining = direct < total ? " We handle the rest." : "";
      return reply(scope + " is under Hybrid command. You direct " + direct + " of " + total + "." + remaining + " Choose Full AI to hand back all your troops.");
    }
    return reply("You have manual command. In Front command, choose Hybrid to keep your personal orders or Full AI to give us the whole front.");
  }
  if (/\b(suppl\w*|logistics|cut off|isolated|encircled)\b/.test(words)) return reply(supply(roster));
  if (/\b(attack|move|assault|advance|hold|fortify|order|withdraw|retreat|deploy|push|flank|march|capture|defend)\b/.test(words)) {
    return reply("No order issued. Local staff can report on our forces. Select troops on the map to give orders, or use Front command to put us in charge.");
  }
  if (target) {
    const state = target.doing ? " " + title(target) + " is " + doingText(target.doing) + "." : "";
    return reply("We have " + count(target.n) + location(target) + " at " + target.pct + "% strength." + state);
  }
  const status = "We have " + count(total) + " on this front at about " + mean + "% strength.";
  if (/\b(where|positions?|location|stationed)\b/.test(words)) {
    const places = roster.filter(g => g.at).slice(0, 4).map(g => title(g) + location(g)).join(", ");
    return reply(places ? "Our latest positions are " + places + "." : "No army has reported a location yet.");
  }
  if (/\b(report|front|strength|status|situation|troops|forces|men|formations|armies|how are)\b/.test(words)) {
    const weakest = roster.reduce((a, b) => a.pct <= b.pct ? a : b);
    if (weakest.pct < mean) return reply(status + " " + title(weakest) + location(weakest) + " is weakest at " + weakest.pct + "%.");
    return reply(status + " " + supply(roster));
  }
  return reply(status + " Ask about a specific army, supply or command. Use the map for orders.");
}
