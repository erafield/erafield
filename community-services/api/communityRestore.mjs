// Private input only. Target comes from community_restore_target after the
// session check. No object keys, evidence or raw file data cross the client API.
import { createHash } from 'node:crypto';
import { inspectFlagPng } from '../validation/flagPng.mjs';
import { inspectOrdinaryWorkshopFile, workshopMediaType } from '../validation/ordinaryWorkshopFile.mjs';

const hash = data => createHash('sha256').update(data).digest('hex');
const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const uuid = value => typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);
const failure = () => Object.assign(Error('RESTORE_VALIDATION_REQUIRED'), {code:'RESTORE_VALIDATION_REQUIRED'});
function requireValid(value) {
 if (!value) throw failure();
}

export async function validateCommunityRestore({store, target, reason}) {
 // Public packs and reviews are relational. Their checks run under SQL locks.
 if (target === null) return null;
 try {
  const scenario = target.kind === 'scenario';
  requireValid(uuid(target.appealId) && uuid(target.actorId) && digest(target.sha256)
   && Number.isSafeInteger(target.bytes) && target.bytes > 0
   && typeof reason === 'string' && reason.trim() && reason.length <= 1000 && !/[\u0000-\u001f\u007f]/.test(reason));
  if (scenario) {
   requireValid(target.admission === 'ordinary-file' && uuid(target.scenarioId) && uuid(target.versionId)
    && workshopMediaType(target.mediaType) && target.bytes <= 50_000_000);
  } else {
   requireValid(target.kind === 'flag' && uuid(target.flagId) && target.mediaType === 'image/png'
    && target.bytes <= 2_000_000 && target.source === 'Original work'
    && ['CC BY 4.0','CC0 1.0'].includes(target.license) && digest(target.originalPolicy));
  }

  const {bytes,receipt} = await (scenario ? store.readScenario(target) : store.readFlag(target));
  requireValid(receipt?.schema === 'erafield-filesystem-object/1' && receipt.kind === 'public'
   && receipt.storageVerified === true && receipt.sha256 === target.sha256 && receipt.bytes === target.bytes
   && bytes instanceof Uint8Array && bytes.length === target.bytes && hash(bytes) === target.sha256);
  const technical = scenario ? await inspectOrdinaryWorkshopFile(bytes,target.mediaType) : inspectFlagPng(bytes);
  requireValid(technical.sha256 === target.sha256 && technical.bytes === target.bytes
   && technical.mediaType === target.mediaType && (scenario ||
    (technical.widthPx === target.widthPx && technical.heightPx === target.heightPx)));

  // Bind the independent staff decision to the exact original admission and
  // object. An ordinary publication's rights acknowledgement is not proof of
  // ownership. No legacy issuer approval or external license check is implied.
  const reasonDigest = hash(reason);
  const evidence = (lane,data) => hash(JSON.stringify({schema:'erafield-community-restore/1',target,lane,data}));
  return Object.freeze({content:target.sha256,reasonDigest,
   validation:evidence('technical',technical),storage:evidence('storage',receipt),
   policy:evidence('independent-review',{reasonDigest,policy:scenario?'ordinary-file':'original-public-flag/1'})});
 } catch {
  throw failure();
 }
}
