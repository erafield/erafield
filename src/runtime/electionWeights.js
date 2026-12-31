/*! erafield (deterministic election simulation) - AGPL-3.0-or-later (see LICENSE). */
import {visiblePoliticalObservation as visibleAt} from "./politicalVisibility.js";

const list = value => Array.isArray(value) ? value : [];
const percent = value => Number.isFinite(value) && value >= 0 && value <= 100;
const sum = values => values.reduce((a,b) => a+b,0);

// Only explicit simulation mode uses a seeded draw. Carried evidence and
// retries of a dynamic contest must not acquire an arbitrary swing.
function swing(seed, row, id) {
  const key = JSON.stringify([seed,row.polityKey,row.id,id]);
  let hash = 2166136261;
  for (let i=0; i<key.length; i++) hash = Math.imul(hash ^ key.charCodeAt(i),16777619);
  hash = Math.imul(hash ^ (hash >>> 16),0x45d9f3b);
  return ((hash >>> 0) / 0x100000000 - 0.5) * 0.08;
}

function reading(party, row, polls) {
  const {id,support:s,seats} = party;
  if (party.role === "banned") return {id,support:0,seats:0};
  const share = s?.percent ?? s;
  const observed = s?.basis === "campaign-derived";
  const valid = percent(share) && (typeof s === "number" || visibleAt(s,row.latestDate))
    && (!observed || polls.get(id)?.percent === share);
  return {id,support:valid ? share : null,seats:Number.isSafeInteger(seats) && seats >= 0 ? seats : 0,
    measured:observed && valid,generated:!valid || s?.basis === "generated-estimate"};
}

// Polls measure party support across the electorate. Preserve those shares
// before selecting candidates or applying district law. Redistribute only
// the unmeasured remainder, even when old estimates no longer add up to it.
function reconcilePolls(weighted, measured) {
  if (!measured.size) return true;
  const locked = sum(weighted.map(({id,weight}) => measured.has(id) ? weight : 0));
  const flexible = sum(weighted.map(({id,weight}) => measured.has(id) ? 0 : weight));
  // Complete returns can be rounded. If genuinely incompatible, leave the
  // contest open instead of manufacturing support or reviving explicit zeros.
  if (locked > 101) return false;
  if (!flexible) return locked >= 99;
  const remainder = Math.max(0,100-locked);
  for (const item of weighted) {
    if (!measured.has(item.id)) item.weight = item.weight/flexible*remainder;
  }
  return true;
}

export function weights(row, parties, government, seed, randomSwing, polls = new Map(), openingApproval = 50) {
  // Native responses are already represented in current support. Mentions,
  // endorsements and attacks alone establish no additional movement.
  const inputs = parties.map(party => reading(party,row,polls));
  const known = sum(inputs.map(item => item.support ?? 0));
  const missing = inputs.filter(item => item.support == null);
  const prior = sum(missing.map(item => item.seats));
  if (!known && !prior) return null;
  const remaining = Math.max(0,100-known);
  const cabinet = new Set([...list(government.rulingPartyIds),...list(government.coalitionPartyIds)]);
  const rating = government.status !== "caretaker" && percent(government.approval) ? government.approval : null;
  const factors = [], measured = new Set();
  let usedApproval = false;
  const weighted = inputs.map(({id,support,seats:held,measured:polled,generated}) => {
    const share = support ?? remaining * (prior ? held/prior : 1/missing.length);
    if (polled) measured.add(id);
    const approval = !polled && share > 0 && cabinet.has(id) ? rating : null;
    // Simulation parameters, not votes. A ten-point change in approval
    // moves estimates by 5% of weight, authored support by 1%. A small
    // coalition partner therefore cannot earn a flat party-sized bonus.
    const delta = approval == null ? 0 : Math.max(-50,Math.min(50,approval-openingApproval));
    const impact = delta*(generated ? 0.005 : 0.001);
    if (impact) usedApproval = true;
    const draw = !polled && randomSwing ? swing(seed,row,id) : 0;
    const usedSeats = support == null && remaining > 0 && prior > 0;
    if (factors.length < 12) factors.push({partyId:id,support,seats:usedSeats ? held : null,
      approval,swing:Math.round(draw*10000)/100});
    return {id,weight:share*(1+draw+impact)};
  });
  if (!reconcilePolls(weighted,measured)) return null;
  const signals = [known && "public support",(prior && remaining) && "prior seats",
    usedApproval && "government approval",randomSwing && "bounded swing"].filter(Boolean);
  return {weighted,signals:signals.join(", "),factors};
}
