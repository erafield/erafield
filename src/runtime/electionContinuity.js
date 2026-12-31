/*! erafield - protect political control from optional model interpretations. AGPL-3.0-or-later. */
const band = (seats,size) => seats*3>=size*2 ? 3 : seats*2>size ? 2 : seats*2===size ? 1 : 0;
const sorted = ids => JSON.stringify([...ids].sort());

// Compare resolved counts, including electoral thresholds and district rules,
// never the raw weights. Polls, approval changes and lawful campaigns have
// already entered both counts. Only the optional interpretation differs.
export function sameElectionControl(before,after,government) {
  if (!before || !after || before.kind!==after.kind || before.status!==after.status) return false;
  if (before.kind!=="legislative") {
    return before.winnerId===after.winnerId && sorted(before.finalists ?? [])===sorted(after.finalists ?? []);
  }
  const size=before.legislatureSeats;
  if (!size || after.legislatureSeats!==size) return false;
  const cabinet=new Set([...(government.rulingPartyIds ?? []),...(government.coalitionPartyIds ?? [])]);
  const key = ({results}) => {
    const lead=Math.max(...results.map(x=>x.seats));
    const bloc=results.reduce((n,x)=>n+(cabinet.has(x.partyId) ? x.seats : 0),0);
    return sorted([
      ...results.map(({partyId,seats})=>JSON.stringify([partyId,seats===lead,seats>0,band(seats,size)])),
      band(bloc,size),
    ]);
  };
  return key(before)===key(after);
}
