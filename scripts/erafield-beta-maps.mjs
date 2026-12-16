// Extend a verified desktop release with the installer geography. Sign the
// resulting manifest separately using the private release authority.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {checkTree,describeGeography,verifySignedReleaseManifest} from './erafield-release-delivery.mjs';

export async function addBetaMaps({manifestBytes,signature,publicKey,expectedKeySha256,expected,firstInstall,mapManifest}) {
 const release=verifySignedReleaseManifest({manifestBytes,signature,publicKey,expectedKeySha256,expected});
 if(release.schema!=='erafield-release-delivery/1'||release.channel!=='beta')throw Error('Expected base desktop beta');
 const geography=await describeGeography(mapManifest,firstInstall);
 await checkTree(firstInstall,[release.desktop.installer,...geography.parts]);
 release.schema='erafield-release-delivery/2';
 release.desktop.geography=geography;
 return Buffer.from(JSON.stringify(release,null,2)+'\n');
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const [version,sourceCommit,assets,firstInstall,key,output,...extra]=process.argv.slice(2);
 if(extra.length||![assets,firstInstall,key,output].every(p=>p&&path.isAbsolute(p)))throw Error('Expected version commit assets firstInstall publicKey output');
 const data=await addBetaMaps({
  expected:{channel:'beta',gameVersion:version,sourceCommit},
  manifestBytes:fs.readFileSync(path.join(assets,'release-manifest.json')),
  signature:fs.readFileSync(path.join(assets,'release-manifest.sig')),
  publicKey:fs.readFileSync(key),expectedKeySha256:process.env.ERAFIELD_RELEASE_KEY_SHA256,
  firstInstall,mapManifest:fs.readFileSync(new URL('./map-assets.json',import.meta.url))
 });
 fs.writeFileSync(output,data,{flag:'wx'});
}