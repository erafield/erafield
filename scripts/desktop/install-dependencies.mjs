// npm's fetch retries do not cover every interrupted package download.
// Retry only the failed lockfile install, never a build, signature or publish step.
import {spawnSync} from "node:child_process";
import {setTimeout as delay} from "node:timers/promises";
import {pathToFileURL} from "node:url";

const transient = /^npm (?:error|ERR!) code (?:ECONNRESET|ETIMEDOUT|ERR_SOCKET_TIMEOUT|EAI_AGAIN|E502|E503|E504)\s*$/m;

function run(args) {
  const win = process.platform === "win32";
  // All arguments are fixed below. No workflow inputs go through cmd.
  const result = spawnSync(win ? "cmd.exe" : "npm", win ? ["/d","/c","npm.cmd",...args] : args,
    {encoding:"utf8",stdio:["ignore","inherit","pipe"],windowsHide:true});
  if (result.stderr) process.stderr.write(result.stderr);
  return result;
}

export async function installDependencies(install = run, wait = delay) {
  for (const prefix of [[], ["--prefix","community-services"]]) {
    const args = ["ci",...prefix,"--no-audit","--no-fund","--ignore-scripts"];
    for (let attempt = 1; ; attempt++) {
      const result = install(args);
      if (result.error) throw result.error;
      if (result.status === 0) break;
      if (result.signal || attempt >= 3 || !transient.test(result.stderr ?? "")) {
        throw new Error("npm ci failed for "+(prefix[1] ?? "root")+" ("+(result.signal ?? result.status)+")");
      }
      console.warn("Network failure installing "+(prefix[1] ?? "root")+". Retrying npm ci ("+(attempt+1)+"/3).");
      await wait(attempt * 5000);
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await installDependencies();
