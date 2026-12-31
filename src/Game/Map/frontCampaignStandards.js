/*! erafield - Local flags, army standards and campaign battle pins. AGPL-3.0-or-later (see LICENSE). */
import { bundledFlagUrl } from "../../runtime/countryFlags.js";
import { resolveUnitFlagUrl, unitFlagIdentityIndex } from "./unitFlagIcons.js";

const TEAL = "#8edaca", AMBER = "#ffb36b", INK = "#0b1c21";
const rule = (ctx, x, y, x1, y1, color, width = 1) => {
  ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x1, y1);
  ctx.strokeStyle = color; ctx.lineWidth = width; ctx.stroke();
};

const swords = (ctx, x, y) => {
  ctx.save();
  ctx.translate(x, y);
  for (const sign of [-1, 1]) {
    ctx.save(); ctx.rotate(sign * Math.PI / 4);
    rule(ctx, 0, 7, 0, -7, INK, 4);
    rule(ctx, 0, 7, 0, -7, "#fff5db", 1.8);
    rule(ctx, -2.5, 3.5, 2.5, 3.5, "#fcd488", 1.65);
    ctx.restore();
  }
  ctx.restore();
};

const battle = (ctx, phase) => {
  ctx.translate(23, 28);
  if (phase >= 0) {
    // Five fixed frames run once on the same clock as the ground replay.
    // The smoke lifts as the fire cools.
    for (let i = 0; i < 4; i++) {
      const t = (phase + i) / 8;
      ctx.fillStyle = "rgba(35,42,45," + (0.65 - t * 0.47) + ")";
      ctx.beginPath();
      ctx.arc(-6 + 13 * t, -6 - 20 * t, 3 + t * 5, 0, Math.PI * 2);
      ctx.fill();
    }
    for (let i = 0; i < 12; i++) {
      const t = Math.PI * i / 6;
      const r = 18 - phase + (i % 3);
      rule(ctx, Math.cos(t) * 8, Math.sin(t) * 8, Math.cos(t) * r, Math.sin(t) * r, i % 2 ? "#f36a39" : "#ffd071", 2);
    }
  }
  ctx.beginPath(); ctx.arc(0, 0, 10.5, 0, Math.PI * 2);
  ctx.fillStyle = INK; ctx.fill();
  ctx.strokeStyle = "#ffcf7e"; ctx.lineWidth = 2; ctx.stroke();
  swords(ctx, 0, 0);
};

const flag = (ctx, image, x, y, edge) => {
  ctx.fillStyle = INK;
  ctx.fillRect(x - 1, y - 1, 22, 16);
  if (image) ctx.drawImage(image, x, y, 20, 14);
  else {
    ctx.strokeStyle = edge;
    ctx.strokeRect(x, y, 20, 14);
    rule(ctx, x, y, x + 20, y + 14, edge);
    rule(ctx, x + 20, y, x, y + 14, edge);
  }
};

const picture = (p, flags) => {
  const pin = p.what === "battle", army = p.national;
  const width = pin ? 46 : army ? 72 : flags.length * 64;
  const height = pin ? 56 : army ? 36 : 28;
  const canvas = document.createElement("canvas");
  canvas.width = width * 2;
  canvas.height = height * 2;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.scale(2, 2);
  ctx.lineJoin = "round";
  if (pin) battle(ctx, p.phase);
  else {
    ctx.fillStyle = INK;
    ctx.fillRect(0, 0, width, height);
    flags.forEach((image, i) => {
      const ours = i === 0 ? p.friendly : false;
      // Both banks of a secondary war can be foreign to the player.
      // Distinguish the flags without painting one country as an ally.
      const first = army ? p.side === 0 : i === 0;
      const edge = p.context ? (first ? "#afc8da" : "#d9c6a9") : ours ? TEAL : AMBER;
      const w = width / flags.length;
      const x = w * i;
      ctx.fillStyle = p.context ? (first ? "#203342" : "#3c3630") : ours ? "#15383a" : "#432e25";
      ctx.fillRect(x + 2, 2, w - 4, height - 4);
      ctx.fillStyle = edge;
      ctx.fillRect(x + 2, height - 4, w - 4, 2);
      flag(ctx, image, i === 0 ? 6 : width - 26, height / 2 - 7, edge);
      if (!army) {
        ctx.font = 'bold 11px "Montserrat", "Segoe UI", sans-serif';
        ctx.textAlign = "center";
        ctx.fillStyle = "#fff4db";
        ctx.fillText(p.codes[i], i ? width - 41 : 41, 18, 26);
      }
    });
    if (flags.length > 1) swords(ctx, 64, 14);
  }
  return ctx.getImageData(0, 0, canvas.width, canvas.height);
};

// One bounded set of image slots per installed map. A save switch or
// polity change invalidates both the pixels and pending image callbacks.
// Only bundled raster flags and embedded user flags can enter the atlas.
export function campaignStandards(map, repaint) {
  let flags, polities, index, sources = new Map(), installed = new Map();
  const resolve = owner => {
    if (sources.has(owner)) return sources.get(owner).image;
    index ??= unitFlagIdentityIndex(polities);
    const url = bundledFlagUrl(resolveUnitFlagUrl(owner, flags, polities, index), { raster: true });
    const entry = { image: null };
    sources.set(owner, entry);
    if (!url || !(/^(?:\.\/|\/)?(?:[\w-]+\/)*flags\/w160\/[a-z-]+\.png$/i.test(url)
      || /^data:image\/(?:png|webp|jpeg|gif|svg\+xml)[;,]/i.test(url))) return null;
    const image = new Image();
    image.onload = () => {
      if (sources.get(owner) !== entry) return;
      entry.image = image;
      repaint();
    };
    image.src = url;
    return null;
  };
  return {
    clear() { sources.clear(); installed.clear(); },
    ensure(features, custom, overrides) {
      if (custom !== flags || overrides !== polities) {
        sources.clear();
        flags = custom; polities = overrides; index = null;
      }
      const checked = new Set();
      try {
        for (const { properties: p } of features) {
          if (!(p.what === "summary" || p.what === "battle" || p.national) || checked.has(p.icon)) continue;
          checked.add(p.icon);
          const images = p.noFlag ? [null] : (p.owners || (p.owner ? [p.owner] : [])).map(resolve);
          const prior = installed.get(p.icon);
          const key = JSON.stringify([p.codes, p.friendly, p.context, p.side]);
          const exists = map.hasImage(p.icon);
          if (exists && prior?.key === key && images.every((img, i) => img === prior.images[i])) continue;
          const data = picture(p, images);
          if (!data) return false;
          if (exists) map.updateImage(p.icon, data);
          else map.addImage(p.icon, data, { pixelRatio: 2 });
          installed.set(p.icon, { key, images });
        }
        return true;
      } catch {
        return false;
      }
    },
  };
}
