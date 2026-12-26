import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = name => readFileSync(new URL("../" + name, import.meta.url), "utf8");

test("trusted desktop shell forwards the same optional QA controller to the native library and Cabinet", () => {
  const app = source("src/App.jsx");
  const main = source("src/Game/GameUI/main.jsx");
  const library = source("src/Game/GameUI/libraryBar.jsx");
  assert.match(app, /function App\(\{ qaCommunityController = null, accountController = null \} = \{\}\)/);
  assert.match(app, /<GameApp qaCommunityController=\{PRIVATE_DESKTOP_BUILD && !accountController \? qaCommunityController : null\} accountController=\{\(PRIVATE_DESKTOP_BUILD \|\| CONNECTED_WEB\) && !qaCommunityController \? accountController : null\} \/>/);
  assert.match(app, /function GameApp\(\{ qaCommunityController = null, accountController = null \}\)/);
  assert.match(app, /<UI\b[\s\S]*?qaCommunityController=\{qaCommunityController\}[\s\S]*?\/>/);
  assert.match(main, /qaCommunityController = null,/);
  assert.match(main, /<LibraryTopBar qaCommunityController=\{qaCommunityController\}/);
  assert.match(library, /const cloudController=PRIVATE_BUILD&&!accountController\?qaCommunityController:null/);
  assert.match(library, /<ErafieldCommunityPanel qaController=\{cloudController\}/);
  assert.match(library, /<ErafieldCommunityWorkbench[^>]*controller=\{cloudController\} cabinetOnly/);
});

test("native account status follows the separate trusted path and is mutually exclusive with QA", () => {
  const app = source("src/App.jsx");
  const main = source("src/Game/GameUI/main.jsx");
  const library = source("src/Game/GameUI/libraryBar.jsx");
  const panel = source("src/Game/GameUI/ErafieldCommunityPanel.jsx");
  assert.match(app, /<UI\b[\s\S]*?qaCommunityController=\{qaCommunityController\} accountController=\{accountController\}[\s\S]*?\/>/);
  assert.match(main, /qaCommunityController = null, accountController = null,/);
  assert.match(main, /<LibraryTopBar qaCommunityController=\{qaCommunityController\} accountController=\{accountController\}/);
  assert.match(library, /const LibraryTopBar = \(\{[^}]*qaCommunityController=null, accountController=null \}\)/);
  assert.match(library, /<ErafieldCommunityPanel qaController=\{cloudController\}[^>]*accountController=\{PRIVATE_BUILD&&!qaCommunityController\?accountController:null\}/);
  assert.match(panel, /return qaController&&!accountController \? <ErafieldCommunityWorkbench controller=\{qaController\}/);
  assert.match(panel, /<ClosedCommunityPanel[^>]*accountController=\{qaController\?null:accountController\}/);
  assert.match(library, /!qaCommunityController&&isErafieldAccountController\(accountController\)\?<AccountStatus controller=\{accountController\}/);
  assert.doesNotMatch(panel, /<AccountStatus controller=/);
});

test("entry separates native assurance and opt-in browser presentation without exposing credentials", () => {
  const entry = source("src/main.jsx");
  assert.match(entry, /PRIVATE_DESKTOP_BUILD \? createNativeAccountPresentation\([\s\S]*?bridge: window\.erafieldAccountStatus,[\s\S]*?\}\) : connectBrowser\(\)/);
  assert.match(source("src/runtime/web/browserServices.js"), /if \(!CONNECTED_WEB\) return null;/);
  assert.match(source("src/runtime/privateBuild.js"), /VITE_ERAFIELD_CONNECTED_PREVIEW === true &&\s*PRIVATE_BUILD && !PRIVATE_DESKTOP_BUILD/);
  assert.match(entry, /<App accountController=\{accountController\} \/>/);
  assert.match(entry, /pagehide[\s\S]*?accountController\.dispose\(\)/);
  assert.doesNotMatch(entry, /qaCommunityController|createQaCommunityPortal|createCommunityWorkbench|createErafieldAccountController|createAccountSessionClient|access_token|refresh_token/);
  const app = source("src/App.jsx");
  assert.doesNotMatch(app, /createQaCommunityPortal|createCommunityWorkbench|createErafieldAccountController|createAccountSessionClient/);
  const server = source("server/server.js");
  assert.match(server, /if \(PRIVATE_ERAFIELD\) app\.use\(COMMUNITY_ROOT, closedCommunityMiddleware\)/);
  assert.doesNotMatch(server, /createQaCommunityRequestDispatcher|createQaNativeCommunityGateway|createAlphaFetchHandler|createAlphaDirectReadRuntime/);
});
