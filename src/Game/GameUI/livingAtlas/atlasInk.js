// Shared pen strokes and deterministic paper grain.
export const tau = Math.PI * 2;
export function rand(seed) {
  return () => (seed = seed * 1664525 + 1013904223 >>> 0) / 4294967296;
}
export function circle(c, x, y, r, fill, line, width = 1) {
  c.beginPath();
  c.arc(x, y, r, 0, tau);
  if (fill) {
    c.fillStyle = fill;
    c.fill();
  }
  if (line) {
    c.lineWidth = width;
    c.strokeStyle = line;
    c.stroke();
  }
}
export function stroke(c, a, b, color, width = 1) {
  c.beginPath();
  c.moveTo(...a);
  c.lineTo(...b);
  c.strokeStyle = color;
  c.lineWidth = width;
  c.stroke();
}
export function compass(c, x, y, s, ink, muted, letters = false) {
  c.save();
  c.translate(x, y);
  c.scale(s, s);
  circle(c, 0, 0, 20, null, ink, .65);
  circle(c, 0, 0, 16, null, ink, .4);
  for (let i = 0; i < 8; i++) {
    const q = i % 2 ? 18 : 32;
    c.beginPath();
    c.moveTo(-4, -4);
    c.lineTo(0, -q);
    c.lineTo(4, -4);
    c.closePath();
    c.fillStyle = muted;
    c.fill();
    c.strokeStyle = ink;
    c.lineWidth = .6;
    c.stroke();
    c.beginPath();
    c.moveTo(0, 0);
    c.lineTo(0, -q);
    c.lineTo(4, -4);
    c.fillStyle = ink;
    c.fill();
    c.rotate(tau / 8);
  }
  circle(c, 0, 0, 3.8, muted, ink, .8);
  circle(c, 0, 0, 1.8, ink);
  if (letters) {
    c.textAlign = 'center';
    c.font = '600 12px "Crimson Text", serif';
    c.fillStyle = ink;
    c.fillText('N', 0, -37);
  }
  c.restore();
}
export function sheet(c, x, y, w, h, opacity = .04) {
  const rnd = rand(713);
  c.save();
  c.globalAlpha = opacity;
  c.fillStyle = '#ffedcd';
  for (let i = 0; i < w * h / 19; i++) c.fillRect(x + rnd() * w, y + rnd() * h, rnd() * 1.7, .85);
  c.restore();
}
