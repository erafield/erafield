/*! erafield | Staff proposals use named map objectives. AGPL-3.0-or-later (see LICENSE). */
import {commandTitle} from "../../runtime/fronts/command.js";
import {reserveOf} from "../../runtime/fronts/armyRoster.js";
import {armyPlansOf,previewArmyPlan} from "../../runtime/fronts/armyPlans.js";
import {personalTroopsOf} from "../../runtime/fronts/warHandover.js";
import {armyPlanChoice} from "./armyLineStatus.js";

const fold=text=>String(text??"").toLowerCase().normalize("NFD").replace(/\p{M}/gu,"").replace(/[^\p{L}\d]+/gu," ").trim();
export const requestsProposal=text=>/\b(?:draft|propose|prepare|draw up|make a plan|plan (?:an?|for|toward|against)|do not (?:attack|advance|initiate|execute)|don['’]t (?:attack|advance|initiate|execute))\b/i.test(text);
// A shortcut may be used with the roster closed. Require an explicit
// choice if there is more than one plan or the old slot disappeared.
export function shortcutPlanChoice(plans,g,selected,manual,slot) {
  const choice=armyPlanChoice(plans,g,selected,manual,slot);
  if (!choice.error && (slot==null ? choice.rows.length>1 : choice.options.slot!==slot)) {
    return {error:"Choose a plan in Your armies first."};
  }
  return choice;
}

export function staffPlan({record,side,player,generals,selected,said,cities,orders,planCommand,planSlot}) {
  const available=generals.filter(g=>g.command!==reserveOf(record,side));
  const message=" "+fold(said)+" ";
  const contains=text=>!!fold(text) && message.includes(" "+fold(text)+" ");
  const request=available.find(g=>[g.name,g.army,commandTitle(g.command)].some(contains));
  const picked=available.find(g=>selected.length && selected.every(i=>g.troops.includes(i)));
  const match=orders?.find(o=>available.some(g=>g.command===o.command) && o.objective);
  const focused=!selected.length && available.find(g=>g.command===planCommand);
  const g=request || picked || focused || available.find(g=>g.command===match?.command) || available[0];
  if (!g) return {error:"Assign divisions to an army first."};
  // A named army can differ from the one selected on the map. Do not
  // borrow its slot or guess which of several attacks should be redrawn.
  const plans=armyPlansOf(record,side,player);
  const slot=planCommand===g.command && (!selected.length || picked===g) ? planSlot : null;
  const manual=new Set(personalTroopsOf(record,side,player));
  const choice=shortcutPlanChoice(plans,g,picked===g ? selected : [],manual,slot);
  if (choice.error) return {error:choice.error,who:g.command};
  const named=cities.filter(c=>contains(c.name)).sort((a,b)=>b.name.length-a.name.length);
  const target=fold(match?.objective?.replace(/^city:\s*/i,""));
  const goals=named.length?named:cities.filter(c=>target && fold(c.name)===target);
  const kind=/spearhead|breakthrough/i.test(said)?"spearhead":"offensive";
  let error="Name a city on this map to request a proposal.";
  for(const city of goals){
    const op={op:"armyPlan",battlefield:record.name,kind,command:g.command,...choice.options,way:[[Number(city.lng),Number(city.lat)]]};
    const result=previewArmyPlan(record,side,player,op);
    if(result.plan)return {op,plan:result.plan,staff:true,location:city.name,who:g.command};
    error=result.error;
  }
  return {error,who:g.command};
}
