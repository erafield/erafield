// Pre-signing smoke test. Use the actual compiled renderer, Pages access gate
// and local site files. Only the signed-out gateway and empty catalogue are fixtures.
import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {createHash} from "node:crypto";
import fs from "node:fs";
import {createRequire} from "node:module";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {directory,identity,small} from "../../electron/erafieldReleaseVerification.mjs";
import {verifyPrivateRenderer} from "../../electron/erafieldRendererIdentity.mjs";
import {createPlayGate,playPolicy} from "../erafield-play-gate.mjs";
import {checkGameDelivery,probe} from "../erafield-play-probe.mjs";
import {checkStableHtml,readReleaseExpectation} from "../erafield-release-delivery.mjs";
import {assertStaticWebBudget} from "../erafield-web-physical-assets.mjs";
import {checkSourceOffer} from "../erafield-web-release.mjs";

const origin="https://erafield.net";
const mime={".html":"text/html",".css":"text/css",".js":"application/javascript",".json":"application/json",
  ".png":"image/png",".webp":"image/webp",".svg":"image/svg+xml",".woff2":"font/woff2",".woff":"font/woff",
  ".jpg":"image/jpeg",".wasm":"application/wasm",".txt":"text/plain",".mp3":"audio/mpeg"};

function localAsset(site,request){
  const url=new URL(request.url);
  assert.equal(url.origin,origin);
  const name=decodeURIComponent(url.pathname);
  const file=path.resolve(site,"."+name+(name.endsWith("/")?"index.html":""));
  assert(file.startsWith(site+path.sep)&&!name.includes("\\"));
  const stat=fs.lstatSync(file,{throwIfNoEntry:false});
  if(!stat?.isFile()||fs.realpathSync.native(file)!==file)return new Response(null,{status:404});
  const headers={"Content-Type":mime[path.extname(file)]??"application/octet-stream","Accept-Ranges":"bytes"};
  const range=request.headers.get("Range");
  let status=200,bytes=small(file,25*1024*1024);
  if(range){
    const bounds=/^bytes=(\d+)-(\d*)$/.exec(range);
    const start=Number(bounds?.[1]),end=Math.min(Number(bounds?.[2]||bytes.length-1),bytes.length-1);
    if(!(start<=end))return new Response(null,{status:416});
    headers["Content-Range"]="bytes "+start+"-"+end+"/"+bytes.length;
    bytes=bytes.subarray(start,end+1);
    status=206;
  }
  headers["Content-Length"]=String(bytes.length);
  return new Response(request.method==="HEAD"?null:bytes,{status,headers});
}

export async function browserDelivery(site,expected,build){
  directory(site);
  assertStaticWebBudget(site);
  assert.equal(expected.channel,"stable");
  assert.match(build,/^[1-9]\d{12}$/);
  const index=path.join(site,"play/index.html");
  verifyPrivateRenderer(index,"web",expected.gameVersion,"stable");
  const html=small(index,25*1024*1024).toString("utf8");
  checkStableHtml(html);
  checkSourceOffer(small(path.join(site,"index.html"),25*1024*1024),html,expected.sourceCommit);
  assert(html.includes('<meta http-equiv="Content-Security-Policy" content="'+playPolicy("restricted")+'">'),
    "Release renderer requires restricted providers");
  const marker=small(path.join(site,"play/assets/erafield-build.json"),65536);
  const id=identity(JSON.parse(marker),expected,"web");
  assert.equal(id.build,build);
  const services=new Set();
  const gate=createPlayGate(async (destination,{method,headers})=>{
    const url=new URL(destination);
    assert.equal(url.origin,"https://browser-gateway.erafield.net");
    assert.equal(headers.get("X-Erafield-Browser-Version"),id.gameVersion);
    assert(!headers.has("authorization")&&!headers.has("cookie"));
    services.add(url.pathname);
    if(method==="POST"&&url.pathname==="/play-services/session")
      return Response.json({phase:"signed_out"},{status:401});
    assert(method==="GET"&&["/v1/workshop","/v1/workshop/featured"].includes(url.pathname));
    return Response.json({schemaVersion:1,items:[]});
  });
  const password="a".repeat(32);
  const env={ERAFIELD_PLAY_PROVIDERS:"restricted",ERAFIELD_BROWSER_BRIDGE_SECRET:"e".repeat(64),
    ERAFIELD_PLAY_PASSWORD:password,ASSETS:{fetch:request=>localAsset(site,request)}};
  const send=(url,options)=>{
    assert.equal(new URL(url).origin,origin);
    return gate.fetch(new Request(url,options),env);
  };
  for(const access of ["protected","public"]){
    env.ERAFIELD_PLAY_ACCESS=access;
    const mode={ERAFIELD_PLAY_ACCESS:access,ERAFIELD_REPOSITORY_VISIBILITY:"public"};
    assert.deepEqual(await probe(password,send,mode),marker);
    await checkGameDelivery(site,password,send,mode);
  }
  services.clear();
  return {send,services,id};
}

async function chromiumDriver(temp){
  // The smoke harness is isolated from the game dependency tree. Verify the
  // reviewed dependency before extraction and never run package install scripts.
  const response=await fetch("https://registry.npmjs.org/playwright-core/-/playwright-core-1.58.2.tgz",
    {redirect:"error",signal:AbortSignal.timeout(60000)});
  assert.equal(response.status,200);
  const tarball=Buffer.from(await response.arrayBuffer());
  assert.equal(createHash("sha512").update(tarball).digest("base64"),
    "yZkEtftgwS8CsfYo7nm0KE8jsvm6i/PTgVtB8DL726wNf6H2IMsDuxCpJj59KDaxCtSnrWan2AeDqM7JBaultg==");
  const dir=fs.mkdtempSync(path.join(temp,"browser-"));
  execFileSync("tar",["-xzf","-","-C",dir],{input:tarball});
  return createRequire(import.meta.url)(path.join(dir,"package")).chromium;
}

export async function exerciseMenu(browser,{send,services,id}){
  // The connected release checks location.origin. Intercept this virtual origin
  // entirely in memory. No route continues to DNS, a provider or the live site.
  const context=await browser.newContext({serviceWorkers:"block",offline:true,viewport:{width:1460,height:940}});
  const failures=[];
  await context.route("**/*",async route=>{
    const request=route.request(),url=new URL(request.url());
    try{
      assert(url.origin===origin&&!url.pathname.startsWith("/play/_ai/"));
      const response=await send(url,{method:request.method(),headers:request.headers(),body:request.postDataBuffer()});
      if(response.status>=400&&!(url.pathname==="/play-services/session"&&response.status===401))
        failures.push(url.pathname+" "+response.status);
      await route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),
        body:Buffer.from(await response.arrayBuffer())});
    }catch{
      failures.push("Blocked request "+url.pathname);
      await route.abort("blockedbyclient");
    }
  });
  const page=await context.newPage();
  page.setDefaultTimeout(45000);
  page.on("pageerror",error=>failures.push("Renderer exception "+error.name));
  await page.goto(origin+"/play/",{waitUntil:"domcontentloaded"});
  await page.getByRole("button",{name:"English",exact:true}).first().click();
  await page.locator(".oh-setup-theme").filter({hasText:"Oxblood"}).click();
  await page.locator(".oh-setup-continue").click();
  await page.locator("dialog.ef-ed-modal[open] .ef-ed-continue").click();
  assert.equal(await page.evaluate(()=>document.documentElement.dataset.ohUiTheme),"oxblood");
  await page.getByText("Community",{exact:true}).first().click();
  await page.getByText("No published worlds yet",{exact:true}).first().waitFor();
  await page.getByPlaceholder("Search worlds...",{exact:true}).first().waitFor();
  await page.getByText("Saved worlds",{exact:true}).first().waitFor();
  for(const route of ["/v1/workshop","/v1/workshop/featured"])assert(services.has(route),"Missing browser read "+route);
  assert.deepEqual(failures,[]);
  console.log("Verified offline release menu, catalogue and delivery for",id.gameVersion,id.sourceCommit,id.build);
}

async function main(){
  const {GITHUB_SHA,ERAFIELD_STABLE_BUILD,RUNNER_TEMP}=process.env;
  const expected=readReleaseExpectation({channel:"stable",reviewedCommit:GITHUB_SHA});
  const delivery=await browserDelivery(path.resolve("dist-erafield-stable-site"),expected,ERAFIELD_STABLE_BUILD);
  const driver=await chromiumDriver(fs.realpathSync.native(RUNNER_TEMP));
  const executablePath=execFileSync("which",["google-chrome"],{encoding:"utf8"}).trim();
  const browser=await driver.launch({headless:true,chromiumSandbox:true,executablePath,
    args:["--host-resolver-rules=MAP * ~NOTFOUND","--disable-background-networking","--disable-component-update",
      "--proxy-server=http://127.0.0.1:9"]});
  try{await exerciseMenu(browser,delivery);}
  finally{await browser.close();}
}

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))
  main().catch(error=>{console.error(error.message);process.exitCode=1;});
