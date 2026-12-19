/*! erafield | World Designer. Test choices live only in this component. AGPL-3.0-or-later. */
import React,{useMemo,useState} from "react";
import { upsertScenarioInstitution } from "../../runtime/institutionAuthoring.js";
import { PoliticsFlag } from "./DesignerPoliticsPrimitives.jsx";
import { sampleBallot } from "./institutionSampleBallot.js";

const percent = n => Number((100*n).toFixed(2))+"%";

export default function SampleBallot({draft, world, edit, resolvePolityOption, flagFor}) {
  const [choices,setChoices] = useState(new Map());
  const {institution,error} = useMemo(()=>upsertScenarioInstitution(world,draft),[world,draft]);
  const result = sampleBallot(institution,choices);
  if (!result) return <p role="status">{error || "Choose a decision rule and add eligible members to test a vote."}</p>;
  const {rows,tally,total,weighted} = result;
  const share = weighted?tally.yesWeightShare:tally.yesShare;
  const rule = draft.charter.votingRule;
  const change = patch=>edit("charter",{...draft.charter,votingRule:{...rule,...patch}});
  const setWeight = (polity,weight) => {
    if (!Number.isFinite(weight) || weight<=0 || weight>1000000) return;
    const key = Object.keys(rule.weightsByPolity).find(k=>k.toLowerCase()===polity.toLowerCase()) || polity;
    change({weightsByPolity:{...rule.weightsByPolity,[key]:weight}});
  };
  return <section className="ef-ia-vote">
    <div className="ef-ia-voters">
      <table>
        <thead><tr><th>Member</th>{weighted && <><th>Weight</th><th>Share</th></>}<th>Veto</th><th>Example vote</th></tr></thead>
        <tbody>{rows.map(({polity,veto,weight,choice})=>{
          const option = resolvePolityOption(polity);
          const direct = rule.vetoPolities.some(p=>p.toLowerCase()===polity.toLowerCase());
          const byRole = rule.vetoRoles.includes(institution.members.find(m=>m.polity===polity)?.role);
          return <tr key={polity}>
            <th data-no-translate scope="row">{option && <PoliticsFlag url={flagFor(option.polityKey)}/>} {option?.label || polity}</th>
            {weighted && <><td><input aria-label={"Voting weight: "+polity} type="number" step="any" min="0" max="1000000"
              key={weight} defaultValue={weight} onBlur={e=>{setWeight(polity,e.target.valueAsNumber);e.target.value=String(weight);}}
              onKeyDown={e=>{if(e.key==="Enter")e.currentTarget.blur();}}/></td><td>{percent(weight/total)}</td></>}
            <td><label className="ef-ia-veto"><span>Veto</span><input aria-label={"Veto: "+polity} type="checkbox" checked={veto} disabled={byRole}
              title={byRole?"Granted by role":undefined} onChange={()=>change({vetoPolities:direct
                ?rule.vetoPolities.filter(p=>p.toLowerCase()!==polity.toLowerCase()):[...rule.vetoPolities,polity]})}/></label></td>
            <td><select aria-label={"Example vote: "+polity} value={choice}
              onChange={e=>setChoices(new Map(choices).set(polity,e.target.value))}>
              <option value="yes">Yes</option><option value="no">No</option>
              <option value="abstain">Abstain</option><option value="absent">Absent</option>
              {veto && <option value="veto">Veto</option>}
            </select></td>
          </tr>;
        })}</tbody>
        <tfoot><tr><th>Total</th>{weighted && <><td>{Number(total.toFixed(5))}</td><td>100%</td></>}<td colSpan={2}>{rows.length} eligible</td></tr></tfoot>
      </table>
    </div>
    <aside className="oh-pwp-score" aria-live="polite">
      <small>Example ballot</small>
      <h3>{tally.status==="passed"?"Motion passes":tally.status==="vetoed"?"Motion vetoed":!tally.quorumMet?"No quorum":"Motion fails"}</h3>
      <meter min="0" max="1" value={share} aria-label="Share in favour"/>
      <p>{percent(share)} in favour · {tally.participating} present · {tally.quorumRequired} required</p>
      {weighted && <p>Support must exceed {percent(rule.threshold)} of the counted weight.</p>}
      <p>Weights and veto rights change the charter. Example votes are never saved.</p>
      <button type="button" onClick={()=>setChoices(new Map())}>Reset votes</button>
    </aside>
  </section>;
}
