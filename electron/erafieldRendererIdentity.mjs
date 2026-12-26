// Identifies the selected renderer build, not a signature or integrity proof.
import fs from "node:fs";
import {gameBrandForVersion,parseGameVersion} from "../src/runtime/erafieldVersion.js";

export function privateRendererKind(mode, env = {}) {
  if (mode === "erafield-desktop") return "desktop";
  if (mode === "web" && env.VITE_ERAFIELD_PRIVATE_WEB === "1") return "web";
  return "";
}

const marker = kind => `<meta name="erafield-private-renderer" content="${kind}">`;
const versionMarker = version => {
  if (typeof version !== "string" || !/^[0-9]+\.[0-9]+\.[0-9]+(?:-(?:alpha|beta|rc)\.[0-9]+)?$/.test(version) || version.length>64) throw new Error("Invalid game version marker.");
  return '<meta name="erafield-game-version" content="'+version+'">';
};
const channelMarker = channel => '<meta name="erafield-release-channel" content="'+channel+'">';
export function stampPrivateRendererHtml(html, kind, gameVersion, channel) {
  if (!kind) return html;
  if (!["desktop", "web"].includes(kind) || !/<head\b[^>]*>/i.test(html) ||
      /erafield-private-renderer|erafield-game-version|erafield-release-channel/i.test(html)) throw new Error("Invalid private renderer HTML.");
  if (gameVersion!==undefined && !parseGameVersion(gameVersion,channel)) throw new Error("Invalid renderer version or channel.");
  const brand=gameBrandForVersion(gameVersion,channel);
  if(brand.channel==="beta") {
    html=html.replace(/<title>erafield<\/title>/, "<title>erafield Beta</title>").replace(/href="((?:\/play)?\/)icon-(16|32|48)\.png"/g, (_m,prefix,size)=>"href=\""+prefix+"branding/beta/erafield-beta-compact-"+size+".png\"").replace(/href="((?:\/play)?\/)icon-192\.png"/g,(_m,prefix)=>"href=\""+prefix+"branding/beta/erafield-beta-compact-256.png\"");
  }
  return html.replace(/<head\b[^>]*>/i, head => head + "\n    " + marker(kind) + (gameVersion===undefined?"":"\n    "+versionMarker(gameVersion)+"\n    "+channelMarker(brand.channel)));
}

export function verifyPrivateRenderer(index, kind, gameVersion, channel) {
  if (!["desktop", "web"].includes(kind)) throw new Error("Invalid private renderer kind.");
  const stat = fs.lstatSync(index);
  if (!stat.isFile() || stat.isSymbolicLink() || !stat.size) throw new Error("Compiled private renderer is missing.");
  const html = fs.readFileSync(index, "utf8");
  if (html.split(marker(kind)).length !== 2 ||
      (html.match(/erafield-private-renderer/gi) || []).length !== 1) {
    throw new Error("Compiled private renderer identity does not match the requested mode.");
  }
  if(gameVersion!==undefined && (html.split(versionMarker(gameVersion)).length!==2 || (html.match(/erafield-game-version/gi)||[]).length!==1)) {
    throw new Error("Compiled game version does not match the requested package.");
  }
  if(channel!==undefined && (!parseGameVersion(gameVersion,channel) ||
      html.split(channelMarker(channel)).length!==2 || (html.match(/erafield-release-channel/gi)||[]).length!==1)) {
    throw new Error("Compiled release channel does not match the requested package.");
  }
}
