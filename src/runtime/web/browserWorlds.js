import {unzipBundle} from "../bundleZip.js";
import {unpackScenarioBundle} from "../hubPosts.js";
import {installBrowserScenario} from "./libraryStore.js";
import {refreshLibraryCatalog} from "../library.js";

// Bounded Workshop ZIP, already inspected by the same-origin service and
// matched against the selected immutable version by the archive reader.
export async function installBrowserWorld(blob,current) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const zip = await unzipBundle(bytes);
  const notice = await zip.text("LICENSE.txt");
  const bundle = await unpackScenarioBundle(bytes);
  delete bundle.hubOrigin;
  if (!current()) return {phase:"selection_changed"};
  await installBrowserScenario(bundle,notice);
  await refreshLibraryCatalog({force:true});
  return {phase:"installed"};
}
