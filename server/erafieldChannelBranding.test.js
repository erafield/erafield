import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";import path from "node:path";import os from "node:os";import {fileURLToPath} from "node:url";
import {createHash} from "node:crypto";
import {NtExecutable,NtExecutableResource} from "pe-library";import {Data,Resource} from "resedit";
import {parseGameVersion,gameBrandForIdentity,gameBrandForVersion} from "../src/runtime/erafieldVersion.js";
import {stampPrivateRendererHtml} from "../electron/erafieldRendererIdentity.mjs";
import shell from "../electron/erafieldDesktopShell.cjs";
import {readOwnedIcons,embedOwnedIcons,readOwnedInstallerIcon} from "../scripts/erafield-windows-icon.mjs";
import {staticCandidatePath} from "../scripts/erafield-runtime-inputs.mjs";
const root=fileURLToPath(new URL("../",import.meta.url)),read=p=>fs.readFileSync(path.join(root,p)),sha=b=>createHash("sha256").update(b).digest("hex");
const prefix="public/branding/beta/",beta="0.1.0-alpha.0";
test("canonical build channel selects branding without relying on title or storage",()=>{
 const identity={schemaVersion:1,...parseGameVersion(beta),platform:"desktop",build:"123",sourceState:"clean",sourceCommit:"a".repeat(40),baseCommit:"a".repeat(40)};
 assert.equal(gameBrandForIdentity(identity).name,"erafield Beta");assert.equal(gameBrandForVersion("0.1.0-beta.1").channel,"beta");assert.equal(gameBrandForVersion("0.1.0").name,"erafield");assert.equal(gameBrandForIdentity({...identity,channel:"stable"}).name,"erafield");assert.equal(gameBrandForIdentity(null).logoPath,"logo.png");
 assert.equal(gameBrandForIdentity(identity).largeLogoPath,"branding/beta/erafield-beta-label-512.png");
});
test("private HTML branding respects desktop and web base paths; stable and ordinary HTML remain unchanged",()=>{
 const html=read("index.html").toString("utf8"),b=stampPrivateRendererHtml(html,"desktop",beta);assert.match(b,/<title>erafield Beta<\/title>/);assert.match(b,/href="\/branding\/beta\/erafield-beta-compact-32.png"/);assert.match(b,/name="erafield-game-version" content="0.1.0-alpha.0"/);
 const web=stampPrivateRendererHtml(html.replaceAll('href="/icon-','href="/play/icon-'),"web",beta);assert.match(web,/href="\/play\/branding\/beta\/erafield-beta-compact-32.png"/);
 const stable=stampPrivateRendererHtml(html,"desktop","0.1.0");assert.match(stable,/<title>erafield<\/title>/);assert.match(stable,/href="\/icon-32.png"/);assert.doesNotMatch(stable,/branding\/beta/);assert.equal(stampPrivateRendererHtml(html,"",beta),html);
});
test("beta static leaves are exact and narrowly allowlisted, not arbitrary branded assets",()=>{
 for(const f of ["compact-16","compact-32","compact-48","compact-128","compact-256","compact-512","label-128","label-512"]){const p=prefix+"erafield-beta-"+f+".png";assert.equal(staticCandidatePath(p),"dist/"+p.slice(7));assert.ok(read(p).length>0);}
 for(const p of [prefix+"other.png",prefix+"erafield-beta-compact-24.png",prefix+"../secret.png","build-erafield/beta-installer.ico"])assert.equal(staticCandidatePath(p),null);
});
test("native window selects exact beta bytes, stable remains original, and foreign channel is rejected",t=>{
 const stable=read("build-erafield/icon.png"),b=read(prefix+"erafield-beta-compact-256.png"),staged=fs.mkdtempSync(path.join(os.tmpdir(),"ef-brand-icon-"));
 t.after(()=>fs.rmSync(staged,{recursive:true,force:true}));
 const icon={getSize:()=>({width:256,height:256}),isEmpty:()=>false};
 // Native shell reads packaged static output, not the source public tree.
 const betaSource=prefix+"erafield-beta-compact-256.png",betaTarget=staticCandidatePath(betaSource);
 assert.equal(betaTarget,"dist/branding/beta/erafield-beta-compact-256.png");
 for(const [rel,bytes] of [["build-erafield/icon.png",stable],[betaTarget,b]]){
  const f=path.join(staged,rel);fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,bytes,{flag:"wx"});
 }
 for(const [channel,expected] of [["stable",stable],["beta",b]])assert.equal(shell.loadDesktopIcon(staged,{createFromBuffer(bytes){assert.deepEqual(bytes,expected);return icon;}},channel),icon);
 assert.throws(()=>shell.loadDesktopIcon(staged,{createFromBuffer:()=>icon},"preview"),/Invalid/);
 const file=path.join(staged,betaTarget),corrupt=Buffer.from(b);corrupt[0]^=1;fs.writeFileSync(file,corrupt);
 assert.throws(()=>shell.loadDesktopIcon(staged,{createFromBuffer:()=>icon},"beta"),/Unreviewed/);
 fs.unlinkSync(file);
 assert.throws(()=>shell.loadDesktopIcon(staged,{createFromBuffer:()=>icon},"beta"),/ENOENT/);
});
test("PE group and installer artwork select beta explicitly and preserve unrelated resources",()=>{
 const stable=readOwnedIcons(root),betaIcons=readOwnedIcons(root,"beta");assert.deepEqual(betaIcons.map(i=>i.size),[16,32,48,256]);assert.notEqual(sha(stable[0].bytes),sha(betaIcons[0].bytes));
 const exe=NtExecutable.createEmpty(false,false),res=NtExecutableResource.from(exe);Resource.IconGroupEntry.replaceIconsForResource(res.entries,1,1033,[Data.RawIconItem.from(stable[0].bytes,16,16,32)]);res.entries.push({type:10,id:12,lang:1033,codepage:0,bin:Uint8Array.from([1,2,3]).buffer});res.outputResource(exe);
 const original=Buffer.from(exe.generate()),result=embedOwnedIcons(original,betaIcons,"beta");assert.equal(result.preservedNonIconResources,1);assert.deepEqual(result.group.sizes,[16,32,48,256]);assert.throws(()=>embedOwnedIcons(original,betaIcons),/mismatch/);assert.throws(()=>embedOwnedIcons(original,stable,"beta"),/mismatch/);
 assert.equal(readOwnedInstallerIcon(root,"beta").sha256,"d3e943a651670c6260aedd2233ab57a1254e7e1ad211fa8a778f6a0fdcfe2574");assert.equal(readOwnedInstallerIcon(root).relative,"build-erafield/installer.ico");assert.throws(()=>readOwnedInstallerIcon(root,"preview"),/Invalid/);
});
test("native beta account documents vary only in exact brand strings and owned image; CSP/frame isolation retained",()=>{
 for(const t of ["Lifecycle","SignIn"]){const f="electron/erafieldAccount"+t,original=read(f+".html").toString("utf8"),betaHtml=read(f+"Beta.html").toString("utf8");const expected=original.replaceAll("erafield | Account","erafield Beta | Account").replaceAll("erafield account","erafield Beta account").replaceAll("Sign in to erafield","Sign in to erafield Beta").replace(/data:image\/png;base64,[A-Za-z0-9+/=]+/g,"data:image/png;base64,"+read(prefix+"erafield-beta-compact-128.png").toString("base64"));assert.equal(betaHtml,expected);assert.match(betaHtml,/default-src 'none'/);assert.match(betaHtml,/connect-src 'none'/);const dialog=read(f+"Dialog.mjs").toString("utf8");assert.match(dialog,/d.url!==documentUrl\|\|d.method!=="GET"\|\|d.resourceType!=="mainFrame"/);assert.match(dialog,/event.senderFrame.url===documentUrl/);}
});
test("scenario card grid is scoped to private Scenarios and keeps artwork intact",()=>{const css=read("src/Game/GameUI/atlasLibrary.css").toString("utf8"),cover=read("src/Game/GameUI/AtlasCover.jsx").toString("utf8"),menu=read("src/Game/GameUI/libraryBar.jsx").toString("utf8");assert.match(css,/data-atlas\] \.oh-menu-recent-strip \{ grid-template-columns:repeat\(auto-fill,minmax\(min\(100%,29rem\),1fr\)\)/);assert.match(css,/data-kind="scenario"\]\[data-mode="gallery"\] \{ grid-template-columns:repeat\(auto-fill,minmax\(min\(100%,22rem\),1fr\)\)/);assert.match(cover,/objectFit:"contain"/);assert.match(menu,/style=\{PRIVATE_BUILD && layout === "recent" \? undefined : isMobile/);});
test("unadmitted saved collection is reported before sign-in and empty public catalogue is distinct from filter misses",()=>{const saved=read("src/Game/GameUI/ErafieldWorkshopLifecycle.jsx").toString("utf8"),discovery=read("src/Game/GameUI/ErafieldCommunityDiscovery.jsx").toString("utf8");assert.match(saved,/api\?\.savedScenariosEnabled!==true\?'Saved scenario collections are not enabled in this build\.'/);assert.match(discovery,/No matching scenarios":"No published scenarios yet"/);});
