// Resolve only the locked independent native runtime, never npm install.
export const PRIVATE_RUNTIME_DEPENDENCIES = Object.freeze(["@noble/hashes", "express", "jszip", "pmtiles"]);
// Current locked native import entrypoints; a changed package layout must be reviewed.
export const PRIVATE_RUNTIME_ENTRY_FILES = Object.freeze([
  "node_modules/@noble/hashes/sha2.js", "node_modules/express/index.js",
  "node_modules/jszip/lib/index.js", "node_modules/pmtiles/dist/esm/index.js",
]);
const packageName = /^(?:@[a-z0-9._-]+\/)?[a-z0-9._-]+$/;
const version = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
const keys = value => Object.keys(value || {});

function resolveDependency(packages, owner, name) {
  if (!packageName.test(name)) throw new Error("Invalid runtime package name: " + name);
  let parent = owner;
  while (parent) {
    const candidate = parent + "/node_modules/" + name;
    if (Object.hasOwn(packages, candidate)) return candidate;
    const index = parent.lastIndexOf("/node_modules/");
    parent = index < 0 ? "" : parent.slice(0, index);
  }
  const candidate = "node_modules/" + name;
  if (!Object.hasOwn(packages, candidate)) throw new Error("Missing locked runtime dependency: " + name);
  return candidate;
}

export function runtimePlan(pkg, lock) {
  if (pkg?.name !== "erafield" || pkg?.private !== true || pkg?.main !== "electron/erafieldDesktopMain.cjs" ||
      pkg?.license !== "AGPL-3.0-or-later" || !version.test(pkg.version) ||
      lock?.lockfileVersion !== 3 || lock?.name !== pkg.name || lock?.packages?.[""]?.name !== pkg.name ||
      lock?.packages?.[""]?.version !== pkg.version) throw new Error("Invalid independent package or lock identity.");
  const packages = lock.packages;
  const direct = {};
  const pending = [];
  for (const name of PRIVATE_RUNTIME_DEPENDENCIES) {
    if (!pkg.dependencies?.[name] || pkg.dependencies[name] !== packages[""].dependencies?.[name]) {
      throw new Error("Runtime declaration differs from lock: " + name);
    }
    const p = resolveDependency(packages, "", name);
    direct[name] = packages[p].version;
    pending.push(p);
  }
  const closure = new Map();
  while (pending.length) {
    const p = pending.pop();
    if (closure.has(p)) continue;
    const m = packages[p];
    if (!m || m.link || m.hasInstallScript || m.inBundle || m.dev || m.optional ||
        !version.test(m.version) || !/^sha(?:1|256|384|512)-[A-Za-z0-9+/=]+$/.test(m.integrity || "") ||
        keys(m.optionalDependencies).length || keys(m.peerDependencies).length) {
      throw new Error("Unsupported or unpinned locked runtime package: " + p);
    }
    const name = p.split("node_modules/").at(-1);
    if (!packageName.test(name) || (m.name && m.name !== name)) throw new Error("Runtime package alias not supported: " + p);
    closure.set(p, { name, version: m.version, integrity: m.integrity });
    for (const dependency of keys(m.dependencies)) pending.push(resolveDependency(packages, p, dependency));
  }
  return {
    manifest: {
      name: pkg.name, version: pkg.version, erafieldChannel: pkg.erafieldChannel, private: true, type: "module",
      license: pkg.license, main: pkg.main, description: pkg.description || "erafield",
      dependencies: direct,
    },
    packages: Object.fromEntries([...closure].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)),
  };
}
