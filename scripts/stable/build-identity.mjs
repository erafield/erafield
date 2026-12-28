import assert from "node:assert/strict";
import {normalizeGameBuildIdentity,versionOrder} from "../../src/runtime/erafieldVersion.js";
import {validateInstallImageInventory} from "../erafield-payload-stage.mjs";

const asarName="resources/app.asar";

export function desktopIdentity(expected,build){
  assert.match(build,/^[1-9]\d{12}$/,"Use the 13-digit web build ID");
  assert.equal(expected.channel,"stable");
  const {gameVersion,sourceCommit}=expected;
  const identity={schemaVersion:1,gameVersion,channel:"stable",stage:"stable",platform:"desktop",build,
    sourceState:"clean",sourceCommit,baseCommit:sourceCommit};
  assert.deepEqual(normalizeGameBuildIdentity(identity),identity);
  return identity;
}

export function previousStable(state,identity){
  const {predecessor,archiveSha256}=state;
  if(predecessor===null){
    assert.equal(archiveSha256,null,"Unexpected prior archive");
    return null;
  }
  assert.deepEqual(Object.keys(predecessor).sort(),["identity","rows"]);
  const old=normalizeGameBuildIdentity(predecessor.identity);
  assert(old&&old.sourceState==="clean"&&old.channel==="stable"&&old.platform==="desktop"&&
    versionOrder(identity.gameVersion,old.gameVersion)>0,"Expected an older stable desktop release");
  assert.deepEqual(old,predecessor.identity);
  validateInstallImageInventory(predecessor.rows);
  for(const name of ["erafield.exe",asarName,"uninstall.exe"]){
    const entry=predecessor.rows.find(r=>r.path===name);
    assert(entry?.bytes>0,"Incomplete prior installation");
    if(name===asarName)assert.equal(archiveSha256,entry.sha256,"Prior platform archives differ");
  }
  return predecessor;
}
