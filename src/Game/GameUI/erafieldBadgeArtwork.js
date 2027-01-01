// Artwork stays on this device until confirmation. Only pixels from the crop
// reach the service, never the source file, its name or its metadata.
export const badgePixels = 64;
export const maximumBadgeBytes = 5 * 1024 * 1024;

export async function openBadgeImage(file) {
  if (!file?.size || file.size > maximumBadgeBytes) throw new Error("size");
  const header = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  const matches = (start, bytes) => bytes.every((b, i) => header[start + i] === b);
  const png = matches(0, [137, 80, 78, 71, 13, 10, 26, 10]);
  const jpeg = matches(0, [255, 216, 255]);
  const webp = matches(0, [82, 73, 70, 70]) && matches(8, [87, 69, 66, 80]);
  if (!(png || jpeg || webp)) throw new Error("type");
  const bitmap = await createImageBitmap(file);
  if (!bitmap.width || !bitmap.height || bitmap.width * bitmap.height > 16_777_216) {
    bitmap.close();
    throw new Error("dimensions");
  }
  return bitmap;
}

export function badgeCrop(bitmap, {zoom, x, y}) {
  const size = Math.min(bitmap.width, bitmap.height) / zoom;
  const dx = bitmap.width - size, dy = bitmap.height - size;
  return {sx:dx * x, sy:dy * y, size, dx, dy};
}

// Canvas encoders can add ancillary PNG chunks (notably pHYs). Preserve only
// the static PNG chunks accepted by the Community artwork validator.
function pixelsOnly(canvas) {
  const png = atob(canvas.toDataURL("image/png").split(",")[1]);
  let out = png.slice(0, 8);
  for (let i = 8; i < png.length;) {
    const n = png.charCodeAt(i) * 16777216 + png.charCodeAt(i + 1) * 65536
      + png.charCodeAt(i + 2) * 256 + png.charCodeAt(i + 3);
    const tag = png.slice(i + 4, i + 8);
    if (["IHDR", "PLTE", "tRNS", "IDAT", "IEND"].includes(tag)) out += png.slice(i, i + n + 12);
    i += n + 12;
  }
  return btoa(out);
}

export function renderBadgeImage(bitmap, crop) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = badgePixels;
  const ctx = canvas.getContext("2d", {willReadFrequently:true});
  ctx.imageSmoothingQuality = "high";
  const {sx, sy, size} = badgeCrop(bitmap, crop);
  ctx.drawImage(bitmap, sx, sy, size, size, 0, 0, badgePixels, badgePixels);
  const source = ctx.getImageData(0, 0, badgePixels, badgePixels);
  if (!source.data.some((v, i) => i % 4 === 3 && v)) throw new Error("transparent");
  // For photographic noise, progressively limit the number of channel
  // values. Keep all 64x64 pixels and both ends of the alpha range.
  let image = pixelsOnly(canvas);
  if (image.length <= 12288) return image;
  const reduced = ctx.createImageData(badgePixels, badgePixels);
  for (const levels of [31, 15, 7, 3]) {
    for (let i = 0; i < reduced.data.length; i++) {
      reduced.data[i] = Math.round(source.data[i] * levels / 255) * 255 / levels;
    }
    ctx.putImageData(reduced, 0, 0);
    image = pixelsOnly(canvas);
    if (image.length <= 12288) return image;
  }
  throw new Error("complex");
}
