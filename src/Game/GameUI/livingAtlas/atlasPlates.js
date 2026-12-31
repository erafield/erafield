// Three original erafield woodcuts. Never interpolate player text into the SVG.
import { rand, tau } from "./atlasInk.js";
function plate(n) {
  const [sky, water, deep, ink, light, hi] = [['#e1ac6d', '#ae694a', '#704640', '#23383a', '#ffe3aa', '#f1c286'], ['#79a69d', '#517f7c', '#29585c', '#16373d', '#e9d8a6', '#a5c9b9'], ['#8c9fa7', '#586f80', '#354863', '#182e40', '#ffe2ae', '#c6cecb']][n];
  let r = rand(285 + n),
    b = '';
  const path = (d, f, stroke = '', w = 1) => b += '<path d="' + d + '" fill="' + (f || 'none') + '" ' + (stroke ? 'stroke="' + stroke + '" stroke-width="' + w + '"' : '') + '/>';
  const rect = (x, y, w, h, f) => b += '<rect x="' + x + '" y="' + y + '" width="' + w + '" height="' + h + '" fill="' + f + '"/>';
  const dot = (x, y, q, f, s = 'none', w = 1) => b += '<circle cx="' + x + '" cy="' + y + '" r="' + q + '" fill="' + f + '" stroke="' + s + '" stroke-width="' + w + '"/>';
  const line = (x, y, x2, y2, f, w = 1) => path('M' + x + ' ' + y + 'L' + x2 + ' ' + y2, null, f, w);
  const group = t => b += '<g transform="' + t + '">',
    end = () => b += '</g>';
  rect(0, 0, 500, 280, sky);
  const sun = n === 0 ? 325 : n === 1 ? 150 : 147;
  for (let a = 0; a < tau; a += .063) line(sun + Math.cos(a) * 63, 105 + Math.sin(a) * 63, sun + Math.cos(a) * 410, 105 + Math.sin(a) * 410, hi, .72);
  dot(sun, 105, 56, light);
  for (let j = 0; j < 20; j++) {
    let x = r() * 520 - 50,
      y = r() * 136;
    rect(x, y, r() * 105, 1 + r() * 2, hi);
  }
  for (let j = 0; j < 2; j++) {
    let y = 153 + j * 33,
      d = 'M-10 280';
    for (let i = -1; i <= 27; i++) d += 'L' + i * 20 + ' ' + (y - 12 * r() + Math.cos(i * .48) * 15);
    path(d + 'V280Z', j ? deep : water);
  }
  if (n === 0) {
    for (let j = 0; j < 2; j++) for (let x = 0; x < 505;) {
      const w = 9 + r() * 21,
        h = 142 + r() * 33 + 23 * j;
      rect(x, h, w, 219 - h, j ? ink : deep);
      path('M' + x + ' ' + h + 'l' + w / 2 + ' -' + r() * 22 + 'L' + (x + w) + ' ' + h + 'Z', j ? ink : deep);
      for (let k = 3; k < w - 2; k += 5) rect(x + k, h + 4, 2, 5, water);
      x += w;
    }
    for (let coords of [[73, 99, .8], [148, 62, 1.3], [269, 112, .67], [392, 113, .65]]) {
      group('translate(' + coords[0] + ' ' + coords[1] + ')scale(' + coords[2] + ')');
      rect(-9, 33, 18, 99, ink);
      path('M-13 36Q-5 24 0 -18Q4 22 13 36ZM-15 58Q-4 38 0 42L15 58Z', ink);
      line(0, -29, 0, 8, ink, 1.8);
      dot(0, -17, 2, ink);
      for (let i = -5; i < 8; i += 5) rect(i, 38, 2, 11, sky);
      path('M-13 80Q-5 68 0 62L13 80Z', ink);
      dot(0, 69, 5, light);
      dot(0, 69, 4.2, deep);
      line(0, 69, 2, 67, light);
      line(0, 69, 0, 65, light);
      end();
    }
    path('M181 171V139H208Q211 102 232 103Q254 102 257 139H263V181Z', ink);
    path('M201 137H261M209 128H256M228 106H236', null, hi, 2);
    line(232, 88, 232, 111, ink, 2);
    dot(232, 95, 3, ink);
    rect(0, 207, 500, 75, water);
    for (let i = 0; i < 138; i++) rect(r() * 490, 207 + r() * 77, 3 + r() * 51, 1.3, i % 4 === 0 ? hi : deep);
    path('M-2 188L510 208V226L-2 202Z', ink);
    for (let x = 10; x < 540; x += 92) path('M' + x + ' ' + (200 + x * .04) + 'v31h11v-14q34 -22 81 0v-15Z', ink);
    rect(73, 24, 3, 220, ink);
    dot(74, 23, 4, light);
    path('M76 28C108 41 119 11 166 32L149 45L165 63C125 46 109 71 76 57Z', '#863d39');
    path('M76 40C110 53 131 25 160 38L153 44C121 34 107 61 76 46Z', '#f4e3bf');
    path('M0 225L76 239L129 280H0ZM428 280Q465 240 500 235V280Z', ink);
  } else if (n === 1) {
    for (let k = 0; k < 8; k++) {
      let x = k * 70 - 14,
        y = 80 + r() * 49;
      path('M' + (x - 108) + ' 226L' + x + ' ' + y + 'l104 132Z', deep);
      path('M' + x + ' ' + y + 'l-45 60 17 -8 16 -18 13 4 9 -10 26 19Z', hi);
    }
    path('M-5 118Q85 119 179 192L0 222ZM312 188Q409 130 501 145V220Z', ink);
    for (let j = 0; j < 54; j++) {
      let x = r() * 500,
        y = 203 - Math.abs(x - 255) * .18,
        h = 7 + r() * 35;
      path('M' + x + ' ' + y + 'l7 -' + h + 'l8 ' + h + 'Z', ink);
    }
    rect(0, 198, 500, 90, ink);
    group('translate(198 201)rotate(-9)');
    path('M-153 -34Q-44 -52 32 -33L168 -43L193 78L8 62L-122 71Z', light);
    for (let i = 0; i < 3; i++) path('M-130 ' + (i * 18 - 12) + 'q62 -29 107 -11t79 11t116 15', null, water, 1);
    for (let j = 0; j < 6; j++) line(j * 46 - 102, -33, j * 46 - 88, 57, water, .85);
    path('M-80 46L-79 19L-66 16L-36 21L-10 11L13 15L20 -3L61 -23L97 -12L125 -29L166 8L112 37L74 28L42 42L-12 30Z', sky, deep, 1.5);
    dot(-56, 16, 19, 'none', ink);
    dot(-56, 16, 13, 'none', ink);
    path('M-56 -12V42M-79 16H-32M-56 -6L-52 15L-56 34L-60 16Z', ink, deep);
    end();
    group('translate(289 57)rotate(10)');
    path('M-6 10L-45 171L0 51L66 165L7 9Z', ink, ink, 3);
    path('M-6 15L-30 118L-19 97L-1 35L46 120L6 10Z', hi);
    path('M-22 81L37 74', null, ink, 5);
    path('M-22 79L37 72', null, light, 2);
    rect(-4, -21, 8, 30, ink);
    dot(0, 5, 14, ink);
    dot(0, 5, 10, hi);
    dot(0, 5, 6, deep);
    dot(0, 5, 2, light);
    end();
    path('M309 275l114 -65 5 5 -103 65Z', deep, ink, 3);
    line(329, 266, 421, 212, hi, 2);
  } else {
    rect(0, 179, 500, 102, water);
    for (let j = 0; j < 125; j++) {
      let x = r() * 560 - 52,
        y = r() * 100 + 181;
      path('M' + x + ' ' + y + 'q7 -4 16 0t21 -2', null, j % 5 === 1 ? hi : deep, 1.7);
    }
    function ship(x, y, s) {
      group('translate(' + x + ' ' + y + ')scale(' + s + ')');
      path('M-116 -19L76 -17L89 -30L127 -29L114 3Q44 24 -86 9Z', ink);
      path('M-98 -12L115 -10M-83 -6L115 -3', null, light, 1.4);
      line(-152, -50, -67, -11, ink, 4);
      for (let [mx, h, w] of [[-53, 135, 58], [17, 169, 74], [81, 121, 40]]) {
        line(mx, -h - 10, mx, -12, ink, 4);
        line(mx, -h - 6, -135, -38, ink, 1.4);
        line(mx, -h - 3, 106, -19, ink, 1.2);
        path('M' + mx + ' ' + (-h - 8) + 'q18 5 32 -1l-9 10 -23 1Z', '#963e31');
        for (let i = 0; i < 3; i++) {
          let H = (h - 46) / 3,
            k = H * i - h + 13,
            W = w * (.74 + .13 * i),
            j = mx - W / 2;
          path('M' + j + ' ' + k + 'h' + W + 'q-14 17 2 ' + H + 'q-' + W * .5 + ' -10 -' + (W + 7) + ' 0q-11 -7 5 -' + H + 'Z', i === 1 ? '#e4c698' : light, ink, 1.5);
          path('M' + j + ' ' + (k + 1) + 'q-15 ' + H * .7 + ' -4 ' + (H - 2) + 'l12 -3q-10 -10 -8 -' + (H - 5) + 'Z', '#b98765');
          line(j - 4, k, j + W + 5, k, ink, 3);
        }
      }
      path('M-130 -41L-84 -101Q-88 -71 -72 -39Z', light, ink, 1.3);
      end();
    }
    ship(111, 194, .36);
    ship(298, 207, 1.03);
    for (let j = 0; j < 3; j++) {
      path('M-20 ' + (226 + j * 21) + 'q38 -22 70 -4t81 1t99 1t115 8t86 -16t106 -2v100h-560Z', j ? ink : deep, hi, 1.5);
    }
  }
  if (n !== 1) for (let [x, y, z] of [[74, 75, 9], [100, 65, 6], [395, 54, 10], [417, 63, 7], [380, 69, 6]]) path('M' + x + ' ' + y + 'q' + z + ' 1 ' + z + ' ' + z * .53 + 'q2 -5 ' + z + ' -5', null, ink, 1.7);
  for (let i = 0; i < 560; i++) rect(r() * 500, r() * 280, 1.3, .85, '#fff5d441');
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 500 280" preserveAspectRatio="xMidYMid slice" aria-hidden="true">' + b + '</svg>';
}
const plates = [];
export function pathArtSource(index) {
  const n = index === 1 || index === 2 ? index : 0;
  if (!plates[n]) {
    const svg = plate(n).replace(/-?\d+\.\d+/g, value => String(Math.round(Number(value) * 100) / 100));
    plates[n] = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  }
  return plates[n];
}
