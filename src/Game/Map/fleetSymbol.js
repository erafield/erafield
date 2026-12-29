/*! erafield | Surface fleet counter. AGPL-3.0-or-later. */
export const FLEET_SYMBOL = "ef-surface-fleet";
let pixels;

// Draw once at 3x. A compact broadside, a brass waterline and a second
// hull astern keep this legible at the same zoom as the ground counters.
// The normal flag layer draws a small rectangular ensign on the starboard end.
function fleetPixels() {
  const canvas = document.createElement("canvas");
  canvas.width = 180;
  canvas.height = 84;
  const c = canvas.getContext("2d");
  c.scale(3, 3);
  c.lineJoin = "round";
  c.lineCap = "round";
  function shape(points, fill, stroke, weight = 1) {
    c.beginPath();
    for (let i = 0; i < points.length; i += 2) {
      if (i === 0) c.moveTo(points[i], points[i+1]);
      else c.lineTo(points[i], points[i+1]);
    }
    if (fill) { c.closePath(); c.fillStyle = fill; c.fill(); }
    if (stroke) { c.lineWidth = weight; c.strokeStyle = stroke; c.stroke(); }
  }
  const plate = [1.5, 6, 6, 1.5, 53, 1.5, 58.5, 7, 58.5, 21, 53, 26.5, 6, 26.5, 1.5, 22];
  shape(plate, "#0b222d", "#031017", 2.8);
  shape(plate, "#0e2e3c", "#b6dadd", 1.15);
  shape([10, 11, 14, 11, 15, 8, 18, 8, 18, 11, 33, 11, 30, 13, 12, 13], "#70929e");
  const white = "#f4f4e3";
  shape([5, 15, 30, 15, 42, 13, 37, 19, 10, 19], white);
  shape([11, 15, 11, 13, 16, 13, 16, 11, 20, 11, 20, 8, 26, 8, 27, 11, 30, 11, 30, 15], white);
  shape([23, 8, 23, 4], null, white, 1.5);
  shape([20, 6, 26, 6], null, white, 1.2);
  shape([31, 14, 32, 12, 35, 12, 36, 14], white);
  shape([35, 12, 40, 10], null, white, 1.25);
  shape([22, 10, 25, 10], null, "#123643", 1.2);
  shape([8, 22, 39, 22], null, "#eac873", 1.25);
  return c.getImageData(0, 0, canvas.width, canvas.height);
}

const installing = new WeakSet();
export function installFleetSymbol(map) {
  if (!map?.style || !map.hasImage || installing.has(map) || map.hasImage(FLEET_SYMBOL)) return;
  installing.add(map);
  try {
    pixels ??= fleetPixels();
    map.addImage(FLEET_SYMBOL, pixels, { pixelRatio: 3 });
  } finally { installing.delete(map); }
}
