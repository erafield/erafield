// Compile the private desktop renderer in memory. Never copy public/ or
// overwrite dist, and do not claim a deployable artifact.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";

const root = path.resolve(fileURLToPath(new URL("../", import.meta.url)));
export async function compilePrivateDesktop() {
  const outDir = path.join(root, "dist-erafield-compile-only");
  if (fs.existsSync(outDir)) throw new Error("Unexpected existing compile-only directory.");
  const result = await build({ root, mode: "erafield-desktop", build: {
    outDir, write: false, copyPublicDir: false, emptyOutDir: false,
    // Override the inherited two-entry input with the independent visible app.
    rollupOptions: { input: path.join(root,"index.html") },
  } });
  const outputs = (Array.isArray(result) ? result : [result]).flatMap(r => r.output);
  const index = outputs.find(o => o.fileName === "index.html");
  if (!index || !String(index.source).includes('<meta name="erafield-private-renderer" content="desktop">')) {
    throw new Error("Missing compiled private renderer marker.");
  }
  if (outputs.some(o=>o.fileName==="engine.html")) throw new Error("Unexpected hidden engine entry.");
  if (fs.existsSync(outDir)) throw new Error("Unexpected compile output directory.");
  return outputs;
}
if (process.argv[1] && path.resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  const outputs=await compilePrivateDesktop();
  console.log(JSON.stringify({ mode: "compile-only", entries: outputs.length, runtimeAccepted: false, fullSuiteRun: false }));
}
