import { REGIONS } from './character-manifest';

/** Caps how far a pixel can be brightened, so dark specks in a mostly light region don't flare. */
export const MAX_SHADE = 1.5;

/** Each region's mean linear brightness (what maps to exactly the kid's colour) and its share of the mask. Both images are RGBA bytes of the same size. */
export function measureRegions(texture: Uint8ClampedArray, mask: Uint8ClampedArray) {
  const sum = [0, 0, 0], weight = [0, 0, 0], covered = [0, 0, 0];
  for (let p = 0; p < texture.length; p += 4) {
    const lum = luminance(texture, p);
    for (let c = 0; c < REGIONS.length; c++) {
      const w = mask[p + c] / 255;
      sum[c] += lum * w;
      weight[c] += w;
      if (w > 0.5) covered[c]++;
    }
  }
  const n = texture.length / 4;
  return { ref: sum.map((s, c) => (weight[c] ? s / weight[c] : 1)), coverage: covered.map(c => c / n) };
}

export function imageBytes(image: CanvasImageSource, size: number): ImageData {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(image, 0, 0, size, size);
  return ctx.getImageData(0, 0, size, size);
}

export function luminance(rgba: Uint8ClampedArray, at: number) {
  return 0.2126 * LINEAR[rgba[at]] + 0.7152 * LINEAR[rgba[at + 1]] + 0.0722 * LINEAR[rgba[at + 2]];
}

/** sRGB byte to linear light. */
export const LINEAR = Float32Array.from({ length: 256 }, (_, byte) => {
  const c = byte / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
});

/** Linear light to an sRGB byte. */
export function toByte(linear: number) {
  return 255 * (linear <= 0.0031308 ? linear * 12.92 : 1.055 * linear ** (1 / 2.4) - 0.055);
}
