import { AvatarLook } from 'shared';
import { CharacterManifest, REGIONS } from './character-manifest';
import { GEAR_REGION, GearItem, gearPictureUrl } from './gear';
import { LINEAR, MAX_SHADE, imageBytes, luminance, measureRegions, toByte } from './tint-math';

/** Drawn at up to 120 px, so this stays sharp on a 2x screen. */
const SIZE = 256;
/** Gear pictures show this much more than the portrait, above and to the sides (WIDE in make_gear.py), so tall hats fit. */
const GEAR_SIZE = SIZE * 1.25;
/** Looks change rarely; the oldest go first so trying every colour in the locker doesn't pile up images. */
const MAX_CACHED = 40;
const cache = new Map<string, Promise<string>>();

/**
 * A still of the character in the kid's colours and gear, as an image URL. It recolours the pre-rendered portrait the
 * way RegionTint recolours the live model and stacks a picture of each gear item on top, but on a 2D canvas: no WebGL
 * and no three.js, so every screen and every tablet can show it, siblings included.
 */
export function characterPortrait(character: CharacterManifest, look: AvatarLook, colours: string[], worn: GearItem[] = []): Promise<string> | null {
  const portrait = character.portrait;
  if (!portrait) return null;
  const chosen = REGIONS.map(r => { const i = look[r]; return i === null ? null : colours[i % colours.length]; });
  const gear = character.gear ? worn : [];
  if (!gear.length && (!portrait.regionMask || chosen.every(c => c === null))) return Promise.resolve(portrait.url);

  const key = [character.id, ...chosen, ...gear.map(g => g.id)].join('|');
  let made = cache.get(key);
  if (!made) {
    made = draw(character, portrait, chosen, gear, () => cache.delete(key));
    made.catch(() => cache.delete(key)); // offline: try again next time
    cache.set(key, made);
    if (cache.size > MAX_CACHED) cache.delete(cache.keys().next().value!);
  }
  return made;
}

async function draw(
  character: CharacterManifest, portrait: NonNullable<CharacterManifest['portrait']>, chosen: (string | null)[], gear: GearItem[], incomplete: () => void,
): Promise<string> {
  const picture = (name: string) => gearPictureUrl(character, name);
  const base = gear.some(g => g.closed)
    ? layer(picture('bare'), picture('bare-tint'), chosen, SIZE)
    : layer(portrait.url, portrait.regionMask, chosen, SIZE);
  const gearColour = [chosen[REGIONS.indexOf(GEAR_REGION)], null, null];
  const items = Promise.allSettled(gear.map(g => layer(picture(g.id), g.tints ? picture(`${g.id}-tint`) : undefined, gearColour, GEAR_SIZE)));

  // A hat needs the headroom; anything else fits the usual close-up.
  const whole = gear.some(g => g.slot === 'headgear' && g.id !== 'headgear_mask');
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = whole ? GEAR_SIZE : SIZE;
  const ctx = canvas.getContext('2d')!;
  const side = (GEAR_SIZE - SIZE) / 2, above = GEAR_SIZE - SIZE;
  if (!whole) ctx.translate(-side, -above);
  ctx.drawImage(await base, side, above, SIZE, SIZE);
  for (const item of await items) {
    if (item.status === 'fulfilled') ctx.drawImage(item.value, 0, 0, GEAR_SIZE, GEAR_SIZE);
    else incomplete(); // show the rest now, and try for all of it next time
  }
  return canvas.toDataURL('image/png');
}

/** One picture, with the areas its mask marks repainted in the chosen colours. */
async function layer(url: string, maskUrl: string | undefined, chosen: (string | null)[], size: number): Promise<CanvasImageSource> {
  if (!maskUrl || chosen.every(c => c === null)) return loadImage(url);
  const [image, maskImage] = await Promise.all([loadImage(url), loadImage(maskUrl)]);
  const pixels = imageBytes(image, size), mask = imageBytes(maskImage, size).data, px = pixels.data;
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
  canvas.width = canvas.height = size;
  canvas.getContext('2d')!.putImageData(pixels, 0, 0);
  return canvas;
}

async function loadImage(url: string) {
  const image = new Image();
  image.src = url;
  await image.decode();
  return image;
}

function hexToLinear(hex: string) { return [1, 3, 5].map(i => LINEAR[parseInt(hex.slice(i, i + 2), 16)]); }
