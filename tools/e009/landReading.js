// Offline ordinary caller boundary for the 011 disposable sector test.
// Grants are exercise inputs owned by the test. No political output on the map.
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { contactPin, readContact } from "./landContact.js";
import { diplomaticRequest } from "../../src/runtime/warDiplomacy/diplomaticRequest.js";

export function ordinaryReading(store, caller, requestId, { observed=true, delivered=false, collective=false }={}) {
  const {sample,current,read}=store;
  if (!["direct","idle"].includes(caller)) throw Error("Unknown caller");
  const s=current(), p=contactPin(s), {date,revision,receipt}=p;
  const [listener,viewer,third]=sample.parties;
  const {campaignId,region,war,parties,contract}=sample;
  const {objective}=readContact(s,sample,p,{viewer,observed}).report;
  const regionId=region.id, warId=war.id, threadId="exercise-pair";
  const pin={campaignId,warId,viewer,roleEpoch:s.game.playerControl.revision,date,revision,receipt};
  const audience={viewer,caller,threadId,listeners:[listener],bilateralOnly:true};
  const scope={contract,campaignId,warId,regionId,label:region.label,parties,subject:listener,viewer,shared:false,date,revision};
  const reports=(observed?["controller","sovereign"]:["sovereign"]).map(field=>({
    field,value:objective[field],campaignId,warId,regionId,revision,receipt,knownOn:date,observedOn:date,
    sourceId:"observed-"+revision+"-"+field,audience:field==="controller"?[viewer,listener]:"public" }));
  const profile={...pin,caller,threadId,listener,state:"active",regionId};
  const owner={...pin,listener,threadId,parties,source:"exchange",war:s.world.wars[0],
    region:{id:regionId,controller:objective.controller,sovereign:objective.sovereign},
    recognition:s.world.landProof.opening.recognition,exchange:s.world.landProof.exchange,pendingOffer:s.world.pendingOffer};
  const history=[{date,revision,receipt}];
  const snapshot={owner,pin,audience,profile,battlefield:{scope,reports,history}};
  const route=collective?{...audience,caller:"council",threadId:"collective",listeners:[listener,third],bilateralOnly:false}:audience;
  const now={...pin,regionId,requestId,route,agenda:"The postal convention is due for review.",access:"public",reportIds:reports.map(r=>r.sourceId)};
  const letters=s.chat.filter(m=>m.id===sample.message.id && m.visibility==="bilateral" && m.text===sample.message.text);
  if (letters.length===1) {
    const m=letters[0];
    const source=read("snapshots").find(row=>row.fromDate===m.date);
    if (source) {
      const prior=contactPin(source.state);
      history.unshift({date:prior.date,receipt:prior.receipt,revision:prior.revision});
      snapshot.chat={id:threadId,player:listener,countries:[{name:viewer}],messages:[m]};
      snapshot.historyGrant={...profile,sourceReceipt:prior.receipt,messageId:m.id,body:m.text};
    }
  }
  const offer=owner.pendingOffer;
  const delivery=owner.exchange?.letters.at(-1);
  // This exercise grants delivery only for the fixture's original message A.
  // Never infer another delivery from the latest pending slot.
  if(delivered===true && observed && delivery?.promptId==="prompt-a"
    && isDeepStrictEqual(offer,sample.offer) && isDeepStrictEqual(delivery.offer,offer)) {
    snapshot.delivery={...profile,promptId:delivery.promptId,offer};
    now.reviewGrant={...profile,promptId:delivery.promptId,offerId:offer.id,version:offer.version};
  }
  return {snapshot,current:now};
}

// The label may be reused by an ordinary caller. The dispatch identity is
// private, single-use, and independent of labels, orders and model text.
// Never reopen a pending review by attaching an old packet to a new read.
const active = new WeakMap();
export function pendingReading(store, caller, label, options) {
  if (typeof label !== "string" || !label.trim()) return null;
  const requestId = randomUUID();
  const key = JSON.stringify([caller,label]);
  if (!active.has(store)) active.set(store,new Map());
  const slots = active.get(store);
  slots.delete(key);
  const input = ordinaryReading(store,caller,requestId,options);
  const pending = diplomaticRequest(input);
  if (!pending) return null;
  const pin = contactPin(store.current());
  if (!isDeepStrictEqual(input.snapshot.pin.receipt,pin.receipt)) return null;
  const dispatch = {};
  slots.set(key,dispatch);
  function close() {
    if (slots.get(key)===dispatch) slots.delete(key);
  }
  function stillCurrent(fresh) {
    if (slots.get(key)!==dispatch) return false;
    if (fresh?.current?.requestId!==requestId || !isDeepStrictEqual(contactPin(store.current()),pin)
      || !pending.stillCurrent(fresh)) {
      close();
      return false;
    }
    return true;
  }
  return {
    requestId, sections:pending.sections, stillCurrent, close,
    review(fresh,packet) {
      // A packet from a different dispatch cannot consume the active one.
      if (packet?.requestId!==requestId || !stillCurrent(fresh)) return null;
      close();
      return pending.review(fresh,packet);
    },
  };
}
