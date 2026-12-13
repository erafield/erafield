// A private solo command uses the same native ownership rules as host orders.
// Validate only player-visible fields, never disclose a hidden turned status.
import { normalizeSpies } from "../../runtime/spycraft.js";
import { agentOrderFor } from "../../multiplayer/host/agents.js";
const same=(a,b)=>String(a??"").trim().toLowerCase()===String(b??"").trim().toLowerCase();
export function applyBureauCommand(world,fields,{viewer,date,known,expected}){
  if(fields.op!=="deploy"){
    const rows=normalizeSpies(world?.spies).filter(spy=>spy.id===fields.spy);
    const current=rows[0];
    if(rows.length!==1||!expected||!same(current.target,expected.target)||!same(current.owner,expected.owner)||current.deployedAt!==expected.deployedAt)
      throw new Error("The intelligence record changed. Review it before ordering again.");
    const own=!current.owner||same(current.owner,viewer);
    // A turned agent remains live to its owner; comparing that hidden status
    // would itself reveal the turn. Counterintelligence can compare known status.
    if(!own&&current.status!==expected.status)throw new Error("The intelligence record changed. Review it before ordering again.");
    if(fields.op==="mission"&&JSON.stringify(current.mission??null)!==JSON.stringify(expected.mission??null))
      throw new Error("The pending mission changed. Review it before ordering again.");
    if(fields.op==="focus"&&(current.focus||"diplomacy")!==(expected.focus||"diplomacy"))
      throw new Error("The collection focus changed. Review it before ordering again.");
    if(fields.op==="story"&&current.coverStory!==expected.coverStory)
      throw new Error("The cover story changed. Review it before ordering again.");
  }
  const result=agentOrderFor(world,world.projects,viewer,fields,{host:viewer,date,known});
  if(result.error)throw new Error(result.error);
  return {...result.world,projects:result.board};
}
