/*! erafield - Local tactical symbols for the campaign. AGPL-3.0-or-later (see LICENSE). */
const roles = ["infantry", "armor", "artillery", "mixed"];
const stances = ["advancing", "dug in", "encircled", "spent"];

// Keep the atlas bounded. Unit names, counts and changing strength are
// MapLibre text, so a replay never generates a sprite per value or player.
export const formationIcon = (friendly, kind, state) =>
  "ef-column-" + (friendly ? "a" : "b") + "-" + Math.max(0, roles.indexOf(kind)) + "-" + (stances.indexOf(state) + 1);

const picture = (id) => {
  const [, , bank, role, mark] = id.split("-");
  const canvas = document.createElement("canvas");
  canvas.width = 144;
  canvas.height = 72;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.scale(2, 2);
  ctx.lineJoin = "round";
  const friendly = bank === "a";
  const edge = friendly ? "#8edaca" : "#ffb36b";
  const ink = "#101c22";
  const stroke = (color, line) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = line;
    ctx.stroke();
  };
  const cut = friendly ? 0 : 5;
  ctx.beginPath();
  ctx.moveTo(2, 2); ctx.lineTo(70 - cut, 2); ctx.lineTo(70, 2 + cut);
  ctx.lineTo(70, 34); ctx.lineTo(2 + cut, 34); ctx.lineTo(2, 34 - cut);
  ctx.closePath();
  stroke(ink, 4);
  ctx.fillStyle = friendly ? "#15383a" : "#432e25";
  ctx.fill();
  stroke(edge, 1.6);

  // Standard role frame at left. Opposite corners are clipped on one
  // bank so that equal owner abbreviations still read apart without hue.
  ctx.fillStyle = edge;
  ctx.fillRect(6, 9, 20, 14);
  ctx.beginPath();
  if (role === "0" || role === "3") {
    ctx.moveTo(7, 10); ctx.lineTo(25, 22);
    ctx.moveTo(7, 22); ctx.lineTo(25, 10);
  } else if (role === "1") {
    ctx.ellipse(16, 16, 7.5, 4.5, 0, 0, 2 * Math.PI);
  }
  stroke(ink, 1.7);
  if (role === "2" || role === "3") {
    ctx.beginPath();
    ctx.arc(16, 16, 3.2, 0, 2 * Math.PI);
    ctx.fillStyle = ink;
    ctx.fill();
  }
  ctx.beginPath();
  if (mark === "1") {
    ctx.moveTo(8, 28); ctx.lineTo(23, 28);
    ctx.moveTo(19, 25); ctx.lineTo(23, 28); ctx.lineTo(19, 31);
  } else if (mark === "2") {
    ctx.moveTo(8, 30); ctx.lineTo(8, 26); ctx.lineTo(13, 26);
    ctx.lineTo(13, 29); ctx.lineTo(18, 29); ctx.lineTo(18, 26);
    ctx.lineTo(23, 26); ctx.lineTo(23, 30);
  } else if (mark === "3") {
    ctx.ellipse(16, 28, 7, 2.8, 0, 0, 2 * Math.PI);
  } else if (mark === "4") {
    ctx.moveTo(12, 25); ctx.lineTo(20, 31);
    ctx.moveTo(20, 25); ctx.lineTo(12, 31);
  } else {
    ctx.moveTo(11, 28); ctx.lineTo(21, 28);
  }
  stroke(mark === "3" || mark === "4" ? "#ff725b" : mark === "1" ? "#ffdb80" : edge, 2);
  return ctx.getImageData(0, 0, canvas.width, canvas.height);
};

// A style reload drops runtime images. Install only those in this frame
// and let the existing simple markers carry the view during a style swap.
export const ensureFormationIcons = (map, features) => {
  if (!map?.addImage || !map?.hasImage || typeof document === "undefined") return false;
  const checked = new Set();
  try {
    for (const { properties: { icon } } of features) {
      if (!icon?.startsWith("ef-column-") || checked.has(icon)) continue;
      checked.add(icon);
      if (map.hasImage(icon)) continue;
      const pixels = picture(icon);
      if (!pixels) return false;
      map.addImage(icon, pixels, { pixelRatio: 2 });
    }
    return true;
  } catch {
    return false;
  }
};
