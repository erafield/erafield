// Paint once per size. Let the compositor drift the separate printing plates.
import * as d3 from "d3-geo";
import { atlasWorld as world } from "./atlasWorld.js";
import { circle, stroke, tau, rand, compass, sheet } from "./atlasInk.js";
export function paintChart(air, W, H) {
  const w = Math.ceil(W * 1.17),
    h = Math.ceil(H * 1.2),
    cx = w * .5,
    cy = h * .50;
  function layer(k) {
    const D = Math.min(1.6, window.devicePixelRatio || 1, Math.sqrt((k === 'coast' ? 5100000 : 2850000) / (w * h)));
    const el = air.querySelector('.ef-atlas-' + k);
    el.width = w * D;
    el.height = h * D;
    const c = el.getContext('2d');
    c.scale(D, D);
    return c;
  }
  const sea = layer('coast'),
    ink = layer('lines'),
    far = layer('stars');
  const scale = W > 720 ? w * .365 : w * .76;
  const pg = d3.geoStereographic().translate([cx, cy]).scale(scale).rotate([38, -29, -12]).clipAngle(147).clipExtent([[0, 0], [w, h]]).precision(.45);
  const draw = d3.geoPath(pg, sea);
  sea.lineJoin = 'round';
  for (let f of world) {
    sea.beginPath();
    draw(f);
    sea.fillStyle = '#78b3a5';
    sea.globalAlpha = .103;
    sea.fill();
    sea.globalAlpha = .32;
    sea.strokeStyle = '#94c2b9';
    sea.lineWidth = .85;
    sea.stroke();
  }
  sea.globalAlpha = .18;
  sea.strokeStyle = '#b9ccbd';
  sea.lineWidth = .74;
  sea.beginPath();
  draw(d3.geoGraticule().step([10, 10])());
  sea.stroke();
  const rnd = rand(16);
  ink.globalAlpha = .3;
  for (let [x, y, size] of [[w * .188, h * .42, Math.min(w, h) * .17], [w * .805, h * .667, Math.min(w, h) * .218]]) {
    for (let j = 0; j < 16; j++) stroke(ink, [x, y], [x + w * 1.4 * Math.cos(j * tau / 16 + .21), y + w * 1.4 * Math.sin(j * tau / 16 + .21)], '#7c999a', .6);
    for (let m of [.91, 1, 1.055, 1.26, 2.52]) circle(ink, x, y, size * m, null, m === 1 ? '#bd9855' : '#88aba6', m === 1 ? 1 : .6);
    for (let i = 0; i < 120; i++) {
      let b = tau * i / 120;
      const pt = v => [x + Math.cos(b) * size * v, y + Math.sin(b) * size * v];
      stroke(ink, pt(1), pt(i % 5 === 0 ? 1.055 : 1.027), '#d0ac72', i % 5 === 0 ? 1 : .65);
    }
    compass(ink, x, y, Math.min(1.5, size / 100), '#e6b565', '#15282b', true);
  }
  for (let i = 0; i < w * h / 1030; i++) {
    let x = rnd() * w,
      y = rnd() * h;
    far.globalAlpha = .16 + rnd() * .54;
    let size = rnd() * 1.08 + .24;
    circle(far, x, y, size, i % 4 ? '#ebddbc' : '#afd8d3');
  }
  sheet(far, 0, 0, w, h, .032);
  const arcs = [];
  const courses = [[-.03, .82, .22, .07, .58, .21, .33, 1], [.28, .97, .72, .92, 1.01, .26, .72, -1], [.54, .01, .8, .18, 1.02, .68, .56, .77], [-.03, .16, .28, .34, .31, 1.06, .51, -.82], [-.06, .66, .23, 1, .62, .85, .39, 1.08], [.76, -.04, .67, .67, 1.08, .76, .61, -.87]];
  // Chart lines stay on a static canvas. Move only the six small gleams.
  const chart = air.querySelector('.ef-atlas-chart');
  chart.replaceChildren();
  const track = layer('routes');
  for (const [x, y, a, b, u, v, phase, speed] of courses) {
    track.beginPath();
    track.moveTo(x * w, y * h);
    track.quadraticCurveTo(a * w, b * h, u * w, v * h);
    track.strokeStyle = '#cbaa73';
    track.globalAlpha = .48;
    track.lineWidth = .85;
    track.setLineDash(arcs.length % 2 ? [3, 7] : [1, 5]);
    track.stroke();
    const light = document.createElement('i');
    chart.appendChild(light);
    const length = Math.hypot((a - x) * w, (b - y) * h) + Math.hypot((u - a) * w, (v - b) * h);
    arcs.push({
      x,
      y,
      a,
      b,
      u,
      v,
      phase,
      rate: speed * Math.min(.03, 30 / length),
      light
    });
  }
  for (let i = 0; i < Math.min(290, Math.max(46, w * h / 22000)); i++) {
    const x = rnd() * w,
      y = rnd() * h,
      r = .24 + rnd() * .65;
    far.save();
    far.translate(x, y);
    far.scale(r, r);
    far.globalAlpha = .2 + rnd() * .55;
    far.fillStyle = i % 3 === 0 ? '#abdbd5' : '#ffdf9a';
    far.fill(new Path2D('M0 -9 Q.7 -1 6 0Q.75 .8 0 9Q-.75 1 -6 0Q-.75 -1 0 -9Z'));
    far.restore();
  }
  return function sail(sec, px, py) {
    const variant = air.dataset.variant;
    for (const {
      x,
      y,
      a,
      b,
      u,
      v,
      phase,
      rate,
      light
    } of arcs) {
      const t = ((phase + sec * rate) % 1 + 1) % 1,
        s = 1 - t;
      const tx = (s * s * x + 2 * s * t * a + t * t * u) * w + px,
        ty = (s * s * y + 2 * s * t * b + t * t * v) * h + py;
      const angle = Math.atan2(rate * (s * (b - y) + t * (v - b)) * h, rate * (s * (a - x) + t * (u - a)) * w);
      const fx = (tx - W * .085) / W,
        fy = (ty - H * .1) / H;
      const distance = variant === 'home' ? Math.max(Math.abs(fx - .275) / .21, Math.abs(fy - .5) / .37) : Math.max(Math.abs(fx - .5) / .23, Math.abs(fy - .5) / .31);
      const alpha = Math.min(1, Math.min(t, s) * 12) * Math.min(1, Math.max(.06, (distance - .8) * 3));
      light.style.transform = 'translate3d(' + tx.toFixed(2) + 'px,' + ty.toFixed(2) + 'px,0) rotate(' + angle.toFixed(3) + 'rad)';
      light.style.opacity = alpha.toFixed(2);
    }
  };
}
