import { AvatarLook } from 'shared';
import { CharacterManifest, REGIONS } from './character-manifest';
import { LINEAR, MAX_SHADE, imageBytes, luminance, measureRegions, toByte } from './tint-math';

/** Drawn at up to 120 px, so this stays sharp on a 2x screen. */
const SIZE = 256;
/** Looks change rarely; the oldest go first so trying every colour in the locker doesn't pile up images. */
const MAX_CACHED = 40;
const cache = new Map<string, Promise<string>>();

/**
 * A still of the character in the kid's colours, as an image URL. It recolours the pre-rendered portrait the way
 * RegionTint recolours the live model, but on a 2D canvas: no WebGL and no three.js, so every screen and every tablet
 * can show it, siblings included.
 */
export function characterPortrait(character: CharacterManifest, look: AvatarLook, colours: string[]): Promise<string> | null {
  const portrait = character.portrait;
  if (!portrait) return null;
  const chosen = REGIONS.map(r => { const i = look[r]; return i === null ? null : colours[i % colours.length]; });
  const mask = portrait.regionMask;
  if (!mask || chosen.every(c => c === null)) return Promise.resolve(portrait.url);

  const key = [character.id, ...chosen].join('|');
  let made = cache.get(key);
  if (!made) {
    made = recolour(portrait.url, mask, chosen);
    made.catch(() => cache.delete(key)); // offline: try again next time
    cache.set(key, made);
    if (cache.size > MAX_CACHED) cache.delete(cache.keys().next().value!);
  }
  return made;
}

async function recolour(url: string, maskUrl: string, chosen: (string | null)[]): Promise<string> {
  const [image, maskImage] = await Promise.all([loadImage(url), loadImage(maskUrl)]);
  const pixels = imageBytes(image, SIZE), mask = imageBytes(maskImage, SIZE).data, px = pixels.data;
  const { ref } = measureRegions(px, mask);
  const target = chosen.map(c => (c ? hexToLinear(c) : null));

  for (let p = 0; p < px.length; p += 4) {
    const weights = target.map((t, r) => (t ? mask[p + r] / 255 : 0));
    const total = weights[0] + weights[1] + weights[2];
    if (!px[p + 3] || !total) continue;
    const lum = luminance(px, p), keep = Math.max(1 - total, 0), share = 1 / Math.max(total, 1);
    for (let channel = 0; channel < 3; channel++) {
      let value = LINEAR[px[p + channel]] * keep;
      target.forEach((t, r) => { if (t) value += t[channel] * Math.min(lum / Math.max(ref[r], 1e-3), MAX_SHADE) * weights[r] * share; });
      px[p + channel] = toByte(value);
    }
  }
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIZE;
  canvas.getContext('2d')!.putImageData(pixels, 0, 0);
  return canvas.toDataURL('image/png');
}

async function loadImage(url: string) {
  const image = new Image();
  image.src = url;
  await image.decode();
  return image;
}

function hexToLinear(hex: string) { return [1, 3, 5].map(i => LINEAR[parseInt(hex.slice(i, i + 2), 16)]); }
