// Identifies the selected renderer build, not a signature or integrity proof.
import fs from "node:fs";

export function privateRendererKind(mode, env = {}) {
  if (mode === "erafield-desktop") return "desktop";
  if (mode === "web" && env.VITE_ERAFIELD_PRIVATE_WEB === "1") return "web";
  return "";
}

const marker = kind => `<meta name="erafield-private-renderer" content="${kind}">`;
export function stampPrivateRendererHtml(html, kind) {
  if (!kind) return html;
  if (!["desktop", "web"].includes(kind) || !/<head\b[^>]*>/i.test(html) ||
      /erafield-private-renderer/i.test(html)) throw new Error("Invalid private renderer HTML.");
  return html.replace(/<head\b[^>]*>/i, head => head + "\n    " + marker(kind));
}

export function verifyPrivateRenderer(index, kind) {
  if (!["desktop", "web"].includes(kind)) throw new Error("Invalid private renderer kind.");
  const stat = fs.lstatSync(index);
  if (!stat.isFile() || stat.isSymbolicLink() || !stat.size) throw new Error("Compiled private renderer is missing.");
  const html = fs.readFileSync(index, "utf8");
  if (html.split(marker(kind)).length !== 2 ||
      (html.match(/erafield-private-renderer/gi) || []).length !== 1) {
    throw new Error("Compiled private renderer identity does not match the requested mode.");
  }
}
