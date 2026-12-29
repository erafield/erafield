/*! Open Historia - same-round multiplayer seat publication contract. */
// Separate from Undo: the reservation and its private documents are one
// generation, not a new game round or an operation on the restore archive.
import { validateCanonicalTurnSourceIfMatch } from "./canonicalTurnSourceIfMatch.js";
import { assertRuntimeAssetIfMatch, isRuntimeAssetEtag } from "./runtimeAssetEtags.js";
import { nameKey } from "./nameKey.js";

export const SEAT_TRANSITION_DOCUMENTS = Object.freeze(["shared", "advisor", "intercepts"]);
const object = value => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const own = (value,key) => Object.hasOwn(value,key);
const exact = (value,keys) => object(value) && Object.keys(value).length === keys.length && keys.every(key=>own(value,key));
const fail = message => { throw new Error(message); };
const text = (value,max) => typeof value === "string" && value.trim() === value && value.length > 0 && value.length <= max;
const date = game => game?.gameDate || game?.startDate || "";
const round = game => Number(game?.round || 1);

// Stats-preview PAC-01 uses a separate persisted solo actor epoch. Do not
// admit a solo-controlled campaign into a shared reservation transaction
// until the actor and multiplayer authority contracts are reconciled.
export const assertSharedControlCompatible = game => {
  if (object(game) && own(game,"playerControl")) fail("Campaigns with a country-control history cannot be hosted as shared games.");
};

// The storage boundary owns campaign/host identity and reservation integrity.
// The host additionally validates the full versioned protocol session schema
// before submission. Never import client modules into the packaged server.
const assertReservation = (record,gameId) => {
  if (!object(record) || record.v !== 1 || record.campaign !== gameId
    || !text(record.hostDevice,64) || typeof record.started !== "boolean"
    || !Number.isSafeInteger(record.round) || record.round < 0 || record.round > 1000000
    || !Array.isArray(record.seats) || record.seats.length > 128) fail("Invalid seat session identity or shape.");
  if (own(record,"parked") && record.parked !== true) fail("Invalid parked seat session marker.");
  if (own(record,"pendingFollow") && (!exact(record.pendingFollow,["round","date"])
    || !Number.isSafeInteger(record.pendingFollow.round) || record.pendingFollow.round<1
    || record.pendingFollow.round>1000000 || !text(record.pendingFollow.date,40))) fail("Invalid pending seat succession boundary.");
  const countries=new Set(), devices=new Set();
  for (const seat of record.seats) {
    if (!object(seat) || !text(seat.country,200) || !nameKey(seat.country)
      || typeof seat.name !== "string" || seat.name.length > 40
      || !["human","away","ai","watching"].includes(seat.status)
      || (seat.device !== null && !text(seat.device,64))
      || (["human","away"].includes(seat.status) && !seat.device)
      || countries.has(nameKey(seat.country)) || (seat.device && devices.has(seat.device))) fail("Invalid or duplicate seat reservation.");
    countries.add(nameKey(seat.country));
    if (seat.device) devices.add(seat.device);
  }
};
const validValue = (key,value) => key==="advisor" ? Array.isArray(value) : object(value);
const parked = record => record?.parked === true;
// A genuinely missing optional asset has its own source ETag. Null or a
// malformed record is not an empty session.
const emptySession = record => record===undefined || (object(record) && Object.keys(record).length===0);
const boundaryMatches = (pending,game) => !pending || (pending.round===round(game) && pending.date===date(game));

// Lifecycle operations do not create a second reservation format. The same
// record is retained when parked; its status no longer controls Game.
const lifecycleMembers = record => {
  const members=new Map();
  for(const seat of record.seats){
    if(!seat.device) continue;
    members.set(seat.device,{country:seat.country,status:seat.status});
  }
  const watching=record.watching??[];
  if(!Array.isArray(watching)||watching.length>128) fail("Invalid lifecycle watchers.");
  for(const watcher of watching){
    if(!object(watcher)||!text(watcher.device,64)||!text(watcher.was,200)||members.has(watcher.device)) fail("Invalid or duplicate lifecycle watcher.");
    members.set(watcher.device,{country:watcher.was,status:"watching"});
  }
  return members;
};
const membersKey = record => JSON.stringify([...lifecycleMembers(record)].sort(([a],[b])=>a.localeCompare(b)));
const sameMembers = (left,right) => {
  const a=lifecycleMembers(left),b=lifecycleMembers(right);
  return a.size===b.size&&[...a.keys()].every(device=>b.has(device));
};
const reservationKey = record => JSON.stringify(record.seats.map(seat=>[seat.country,seat.device,seat.status]).sort((a,b)=>a[0].localeCompare(b[0])));
const retainedIntent = record => JSON.stringify([record.banned??[],record.released??[],record.changes??[],record.followed??""]);


export const assertSeatTransitionSource = payload => {
  const operation=payload?.seatTransition;
  if (operation === undefined) return null;
  if (!text(payload.expectedGameId,160) || !Number.isSafeInteger(payload.baseRevision) || payload.baseRevision < 0
    || !validateCanonicalTurnSourceIfMatch(payload.ifMatch)
    || ["restorePoint","auxiliary","archiveIfMatch","scenarioGeometry","mapSource"].some(key=>payload[key]!==undefined)
    || !exact(operation,SEAT_TRANSITION_DOCUMENTS)) fail("Seat transition requires a complete, separate originating campaign source.");
  for (const key of SEAT_TRANSITION_DOCUMENTS) {
    const entry=operation[key], writes=object(entry)&&own(entry,"value");
    const mode=key==="shared"&&object(entry)&&own(entry,"mode");
    if (!exact(entry,writes?(mode?["ifMatch","value","mode"]:["ifMatch","value"]):["ifMatch"]) || !isRuntimeAssetEtag(entry.ifMatch)
      || (mode&&!["bootstrap","park"].includes(entry.mode))
      || (writes&&!validValue(key,entry.value)) || (key==="shared"&&!writes)) fail("Invalid seat document source or value: "+key);
  }
  assertReservation(operation.shared.value,payload.expectedGameId);
  return operation;
};

// Journal replay validates the accepted record without reinterpreting private
// documents or comparing the already partially replaced generation.
export const validateSeatDocuments = (documents,gameId,game) => {
  assertSharedControlCompatible(game);
  if (!object(documents) || !own(documents,"shared")
    || Object.keys(documents).some(key=>!SEAT_TRANSITION_DOCUMENTS.includes(key)||!validValue(key,documents[key]))) fail("Invalid accepted seat documents.");
  assertReservation(documents.shared,gameId);
  const pending=documents.shared.pendingFollow;
  if(parked(documents.shared)){
    lifecycleMembers(documents.shared);
    if(pending||own(game,"humanCountries")) fail("Parked seat session cannot retain pending succession or active Game human countries.");
    return;
  }
  if(!boundaryMatches(pending,game)) fail("Pending seat succession boundary disagrees with Game clock.");
  const humans=documents.shared.seats.filter(seat=>["human","away"].includes(seat.status)).map(seat=>nameKey(seat.country)).sort();
  if (!Array.isArray(game?.humanCountries) || JSON.stringify(game.humanCountries.map(nameKey).sort())!==JSON.stringify(humans)) fail("Seat reservations disagree with Game human countries.");
};

export const prepareSeatTransition = (payload,{gameId,currentGame,readStored}) => {
  const operation=assertSeatTransitionSource(payload);
  if (!operation) return null;
  assertSharedControlCompatible(currentGame);
  assertSharedControlCompatible(payload.game);
  if (payload.expectedGameId!==gameId || !Number.isSafeInteger(payload.game?.round) || payload.game.round<1 || round(payload.game)!==round(currentGame) || date(payload.game)!==date(currentGame)) fail("Seat transition must retain its campaign, round and date.");
  const accepted={};
  let previous;
  for (const key of SEAT_TRANSITION_DOCUMENTS) {
    const entry=operation[key],stored=readStored(key);
    assertRuntimeAssetIfMatch(key,entry.ifMatch,stored);
    if (key==="shared") previous=stored;
    if (own(entry,"value")) accepted[key]=entry.value;
  }
  const next=accepted.shared, mode=operation.shared.mode;
  if(mode==="bootstrap"&&emptySession(previous)){
    const members=lifecycleMembers(next);
    const host=members.get(next.hostDevice);
    const hasOldAuthority=own(currentGame,"humanCountries")&&(!Array.isArray(currentGame.humanCountries)||currentGame.humanCountries.length>0);
    if(parked(next)||next.started||next.round!==0||next.pendingFollow||hasOldAuthority
      ||members.size!==1||next.seats.length!==1||host?.status!=="human"||nameKey(host.country)!==nameKey(currentGame.country)
      ||nameKey(payload.game.country)!==nameKey(currentGame.country)
      ||["watching","changes","ownLines","banned","released","answers","gameMaster"].some(key=>own(next,key)&&(!Array.isArray(next[key])||next[key].length))) fail("Fresh seat bootstrap requires an empty session and exactly its host.");
  }else{
    assertReservation(previous,gameId);
    if(previous.hostDevice!==next.hostDevice) fail("Seat transition cannot change the host device.");
    if(mode==="park"){
      if(parked(previous)||!parked(next)||next.pendingFollow||!boundaryMatches(previous.pendingFollow,currentGame)
        ||nameKey(payload.game.country)!==nameKey(currentGame.country)||previous.started!==next.started
        ||reservationKey(previous)!==reservationKey(next)||membersKey(previous)!==membersKey(next)
        ||retainedIntent(previous)!==retainedIntent(next)) fail("Seat parking must preserve reservations and resolve the current boundary.");
    }else if(mode==="bootstrap"){
      if(parked(next)||previous.started!==next.started||!sameMembers(previous,next)
        ||!lifecycleMembers(next).has(next.hostDevice)) fail("Seat bootstrap must preserve existing device membership.");
    }else if(parked(previous)||parked(next)) fail("Parked seat sessions require an explicit bootstrap or park operation.");
  }
  validateSeatDocuments(accepted,gameId,payload.game);
  return accepted;
};
