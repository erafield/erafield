import {createServer} from "node:http";
import {pathToFileURL} from "node:url";
import {attachReleaseBrowserServices} from "./http.mjs";

export function createBrowserReleaseServer(options) {
  const {handler} = attachReleaseBrowserServices(options);
  return createServer((req,res)=>handler(req,res,()=>{
    res.writeHead(404,{"Cache-Control":"no-store"});
    res.end();
  }));
}

function start() {
  if (process.env.ERAFIELD_BROWSER_RELEASE!=="1") throw Error("Browser release disabled");
  const port = process.env.ERAFIELD_BROWSER_PORT ?? "8788";
  if (port!==port.trim() || !/^[1-9][0-9]{0,4}$/.test(port) || Number(port)>65535) throw Error("Invalid browser release port");
  const server = createBrowserReleaseServer({
    gameVersion:process.env.ERAFIELD_BROWSER_GAME_VERSION,
    publishableKey:process.env.ERAFIELD_SUPABASE_PUBLISHABLE_KEY,
    bridgeSecret:process.env.ERAFIELD_BROWSER_BRIDGE_SECRET
  });
  server.once("error",()=>{
    console.error("erafield browser release bridge could not listen");
    process.exitCode = 1;
  });
  server.listen(Number(port),"127.0.0.1",()=>{
    console.log("erafield browser release bridge listening on 127.0.0.1:"+port);
  });
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  try { start(); }
  catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
