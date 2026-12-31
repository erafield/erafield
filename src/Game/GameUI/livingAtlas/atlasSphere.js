// The decorative globe is independent of the loaded campaign and game map.
import * as d3 from "d3-geo";
import { atlasWorld as world } from "./atlasWorld.js";
import { circle, stroke, tau } from "./atlasInk.js";
const rad = tau / 360;
export function paintSphere(el, pixels) {
  const c = el.getContext("2d");
  const size = 960,
    R = 397,
    M = size / 2,
    ratio = pixels / size;
  el.width = el.height = pixels;
  c.scale(ratio, ratio);
  const proj = d3.geoOrthographic().translate([M, M]).scale(R).clipAngle(90).precision(.5),
    path = d3.geoPath(proj, c);
  const grid = d3.geoGraticule().step([10, 10])(),
    land = world.map(f => [f, f.properties.color]);
  const face = document.createElement('canvas');
  face.width = face.height = pixels;
  const a = face.getContext('2d');
  a.scale(ratio, ratio);
  circle(a, M, M, R + 13, '#0c1a1d', '#a98d59', 1.3);
  for (let r of [R + 6, R + 17, R + 36, R + 56, R + 62]) circle(a, M, M, r, null, r === R + 36 ? '#b99f70' : '#706849', r === R + 36 ? .9 : .7);
  a.save();
  a.translate(M, M);
  for (let i = 0; i < 360; i++) {
    a.rotate(rad);
    let h = i % 15 === 14 ? 19 : i % 5 === 4 ? 11 : 5;
    stroke(a, [0, -R - 17], [0, -R - 17 - h], h > 5 ? '#ebcc8b' : '#9e926f', h > 11 ? 1.6 : 1);
  }
  a.fillStyle = '#d3b781';
  a.textAlign = 'center';
  a.font = '13px \"Crimson Text\", serif';
  for (let i = 0; i < 24; i++) {
    if (i % 6) a.fillText((i * 15 > 180 ? 360 - i * 15 : 15 * i) + '°', 0, -R - 41);
    a.rotate(tau / 24);
  }
  for (let i = 0; i < 4; i++) {
    a.save();
    a.translate(0, -R - 46);
    circle(a, 0, 0, 14, '#142527', '#a18a62');
    a.fillStyle = '#f0cb8e';
    a.font = '600 16px \"Crimson Text\", serif';
    a.rotate(-i * Math.PI / 2);
    a.fillText('NESW'[i], 0, 5);
    a.restore();
    a.rotate(Math.PI / 2);
  }
  a.restore();
  const pat = document.createElement('canvas');
  pat.width = pat.height = 10;
  stroke(pat.getContext('2d'), [0, 10], [10, 0], '#00000023', 1);
  let engraving = c.createPattern(pat, 'repeat');
  return function draw(lon, lat) {
    c.clearRect(0, 0, size, size);
    c.drawImage(face, 0, 0, size, size);
    proj.rotate([-lon, -lat, -9]);
    c.save();
    circle(c, M, M, R, '#204149');
    c.clip();
    const trace = (f, fill, outline, width) => {
      c.beginPath();
      path(f);
      if (fill) {
        c.fillStyle = fill;
        c.fill();
      }
      if (outline) {
        c.strokeStyle = outline;
        c.lineWidth = width;
        c.stroke();
      }
    };
    // D3 clips to the horizon. Reuse each path for the coastline, land and crosshatch passes.
    const painted = land.map(([feature, color]) => {
      const shape = new Path2D();
      path.context(shape)(feature);
      return [shape, color];
    });
    path.context(c);
    c.strokeStyle = "#87aaa229";
    c.lineWidth = 7;
    for (const [shape] of painted) c.stroke(shape);
    c.strokeStyle = "#233c3c";
    c.lineWidth = 1.22;
    for (const [shape, color] of painted) {
      c.fillStyle = color;
      c.fill(shape);
      c.stroke(shape);
    }
    if (engraving) {
      c.fillStyle = engraving;
      for (const [shape] of painted) c.fill(shape);
    }
    trace(grid, null, '#ece8c643', .8);
    for (const line of [-23.44, 0, 23.44, 66.56]) {
      c.setLineDash(line ? [4, 4] : []);
      trace({
        type: 'LineString',
        coordinates: Array.from({
          length: 73
        }, (_, j) => [j * 5 - 180, line])
      }, null, '#ffe7b575', 1.2);
    }
    c.setLineDash([]);
    for (const pair of [[[24.1, 56.9], [-.12, 51.5], [-9.1, 38.7], [-17.45, 14.7], [18.4, -33.9]], [[12.5, 41.9], [29, 41], [51.4, 35.7], [77, 28.6], [116, 39.9]], [[31, 30], [43, 11], [72.8, 19.1]]]) {
      c.setLineDash([4, 5]);
      trace({
        type: 'LineString',
        coordinates: pair
      }, null, '#ffe7b8', 1.5);
      c.setLineDash([]);
    }
    for (let [name, loc, x, y] of [['RĪGA', [24.1, 56.9], 57, -40], ['LISBON', [-9.1, 38.7], -57, -32], ['DELHI', [77, 28.6], -40, 46], ['CAIRO', [31, 30], 48, 32], ['DAKAR', [-17.45, 14.7], -32, 32], ['ROME', [12.5, 41.9], -22, 37], ['TOKYO', [139, 35.6], 30, 32], ['LIMA', [-77, -12], 24, 33], ['MEXICO CITY', [-99, 19], 25, 25], ['NEW YORK', [-74, 40], -30, 44]]) {
      if (d3.geoDistance([lon, lat], loc) > 1.29) continue;
      const [px, py] = proj(loc);
      if (Math.hypot(px - M + x, py - M + y) > R - 47) continue;
      circle(c, px, py, 7, '#10282c', '#ebd098', 1);
      circle(c, px, py, 3.2, '#ffdea2');
      if (name === 'RĪGA') circle(c, px, py, 12, null, '#ffde9e', 1.2);
      stroke(c, [px + Math.sign(x) * 5, py + Math.sign(y) * 5], [px + x, py + y], '#edd4a1', 1.2);
      c.font = '600 12px Montserrat, sans-serif';
      c.textAlign = 'center';
      let width = c.measureText(name).width + 18;
      c.fillStyle = '#102528';
      c.fillRect(px + x - width / 2, py + y - 11.5, width, 23);
      c.fillStyle = '#f8e9c9';
      c.fillText(name, px + x, py + y + 4.5);
    }
    c.restore();
    circle(c, M, M, R, null, '#f0d496', 2);
  };
}
