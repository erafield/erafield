// Static map only. See practicePlate.json for the source & attribution.
// The plate uses Mercator coordinates measured from the Gulf of Riga.
import React, { useEffect, useRef } from "react";
import plate from "./practicePlate.json";

const countryColors = {
  Sweden: "#344858", Finland: "#4d5966", Latvia: "#692e3c", Estonia: "#315779",
  Lithuania: "#746534", Russia: "#294434", Poland: "#76575e", Belarus: "#784541",
  Germany: "#5a625b", Denmark: "#7f473b", Norway: "#514d53", Ukraine: "#7e6a43",
};
const previewColors = {
  ...countryColors, Sweden: "#6c8182", Estonia: "#709993", Latvia: "#c48b58",
  Lithuania: "#888858", Russia: "#7b7067", Poland: "#947066", Belarus: "#978766",
};
const names = [
  ["Latvia", 25, 57.14, 6], ["Estonia", 25.55, 58.77, -6], ["Lithuania", 23.8, 55.58, -4],
  ["Belarus", 28.1, 54.34, -9], ["Finland", 25.43, 61.32, 4], ["Sweden", 16, 59, -58],
  ["Russia", 33.25, 57.15, 2], ["Poland", 20.48, 53.54, 4], ["Baltic Sea", 19, 57.5, -63],
];
const cities = [
  ["Rīga", 24.105, 56.95, 2], ["Tallinn", 24.75, 59.44, 2],
  ["Vilnius", 25.28, 54.69, 1], ["Helsinki", 24.93, 60.17, 1],
  ["Stockholm", 18.08, 59.32, 1], ["Warsaw", 21.01, 52.23, 1], ["Minsk", 27.56, 53.9, 1],
  ["Liepāja", 21, 56.51], ["Ventspils", 21.56, 57.39], ["Daugavpils", 26.53, 55.88],
  ["Tartu", 26.72, 58.38], ["Pärnu", 24.49, 58.38], ["Šiauliai", 23.31, 55.93],
  ["Pskov", 28.33, 57.82], ["Gdańsk", 18.65, 54.35], ["Narva", 28.2, 59.37],
  ["Kaunas", 23.9, 54.89], ["St Petersburg", 30.3, 59.94],
];
const merc = y => Math.log(Math.tan(Math.PI / 4 + y * Math.PI / 360));

function draw(canvas, regions, coast, sample, zoom) {
  const { clientWidth: w, clientHeight: h } = canvas;
  if (!w || !h) return;
  const density = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = w * density;
  canvas.height = h * density;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.scale(density, density);
  const x = w * (sample ? .615 : w < 810 ? .5 : .466);
  const y = h * (sample ? .51 : w < 810 ? .36 : .49);
  const scale = Math.max(w * .92, h * 2.4, Math.min(h * 3.58, w * 3.38) * zoom);
  const project = (lon, lat) => [x + (lon - 24.1) * Math.PI / 180 * scale, y + (merc(57.35) - merc(lat)) * scale];
  ctx.fillStyle = sample ? "#1d4149" : "#21282d";
  ctx.fillRect(0, 0, w, h);
  ctx.save();
  ctx.translate(x, y);
  const ratio = scale * 3 / 4000;
  ctx.scale(ratio, ratio);
  ctx.lineJoin = "round";
  ctx.strokeStyle = "#0d2b32";
  ctx.lineWidth = 3 / ratio;
  ctx.stroke(coast);
  const colors = sample ? previewColors : countryColors;
  for (const [name, path] of regions) {
    ctx.fillStyle = colors[name] || "#7b8778";
    ctx.fill(path, "evenodd");
    ctx.strokeStyle = sample ? "#21322c52" : "#d1d6be45";
    ctx.lineWidth = .6 / ratio;
    ctx.stroke(path);
  }
  ctx.strokeStyle = "#e9ddbdaf";
  ctx.lineWidth = .75 / ratio;
  ctx.stroke(coast);
  ctx.restore();
  ctx.lineJoin = "round";
  ctx.lineWidth = 2.8;
  ctx.strokeStyle = "#132326bc";
  ctx.fillStyle = "#f4edd9";
  const family = '"Crimson Text", Georgia, serif';
  const size = Math.min(37, Math.max(12, scale / 118));
  if (scale > 1420) for (const [name, lon, lat, angle] of names) {
    const [a, b] = project(lon, lat);
    ctx.save();
    ctx.translate(a, b);
    ctx.rotate(angle * Math.PI / 180);
    ctx.font = "600 " + size + "px " + family;
    ctx.letterSpacing = size * .14 + "px";
    ctx.textAlign = "center";
    ctx.strokeText(name.toUpperCase(), 0, 0);
    ctx.fillText(name.toUpperCase(), 0, 0);
    ctx.restore();
  }
  for (const [name, lon, lat, rank] of cities) {
    if ((!rank && scale < 1980) || (rank === 1 && scale < 1050)) continue;
    const [a, b] = project(lon, lat);
    if (a < 0 || a > w || b < 0 || b > h) continue;
    ctx.save();
    const capital = rank === 2;
    ctx.fillStyle = capital ? "#ffe4a0" : "#efe5c5";
    ctx.beginPath();
    ctx.arc(a, b, capital ? 5 : rank ? 3.7 : 2.5, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fill();
    if (capital) {
      ctx.strokeStyle = "#ffe4a0";
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.arc(a, b, 10, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
    ctx.font = "600 " + (capital ? 16 : rank ? 14 : 12) + "px " + family;
    const offset = name === "Rīga" || name === "Pärnu" ? -ctx.measureText(name).width - 13 : capital ? 15 : 7;
    ctx.strokeText(name, a + offset, b + 4);
    ctx.fillText(name, a + offset, b + 4);
  }
}

export default function PracticeMap({ sample = false, zoom = 1 }) {
  const ref = useRef(null);
  const paths = useRef(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || typeof Path2D === "undefined") return undefined;
    paths.current ??= {
      regions: Object.entries(plate.lines).map(([name, d]) => [name, new Path2D(d)]),
      coast: new Path2D(plate.outline),
    };
    const { regions, coast } = paths.current;
    const repaint = () => draw(canvas, regions, coast, sample, zoom);
    repaint();
    if (typeof ResizeObserver !== "function") return undefined;
    const observer = new ResizeObserver(repaint);
    observer.observe(canvas);
    return () => observer.disconnect();
  }, [sample, zoom]);
  return <canvas ref={ref} aria-label="Baltic region" role="img" />;
}
