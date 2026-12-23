import { AvatarView, Slot } from 'shared';
import { CharacterManifest, Region } from './character-manifest';

/**
 * Shop gear on the 3D characters. Every character has its own fitted copy of each item, made by
 * scripts/avatar/make_gear.py: one node per item in <id>-gear.glb for the live stage, one picture per item for the
 * stills. An item's id is <slot>_<assetKey>, straight from the kid's slots.
 */
export interface GearItem { id: string; slot: Slot; name: string; /** Part of it takes the kid's GEAR_REGION colour. */ tints?: boolean; /** Hides the hair, topknot or own hat that would poke through. */ closed?: boolean }

/** In the order the stills stack them, back to front. */
export const GEAR: GearItem[] = [
  { id: 'body_vest', slot: 'body', name: 'Tactical vest' },
  { id: 'body_cape', slot: 'body', name: 'Cape', tints: true },
  { id: 'back_pack', slot: 'back', name: 'Backpack' },
  { id: 'back_jetpack', slot: 'back', name: 'Jetpack', tints: true },
  { id: 'eyes_goggles', slot: 'eyes', name: 'Goggles', tints: true },
  { id: 'eyes_shades', slot: 'eyes', name: 'Shades' },
  { id: 'eyes_visor', slot: 'eyes', name: 'Visor' },
  { id: 'eyes_stars', slot: 'eyes', name: 'Star eyes' },
  { id: 'headgear_cap', slot: 'headgear', name: 'Field cap', tints: true, closed: true },
  { id: 'headgear_beanie', slot: 'headgear', name: 'Beanie', tints: true, closed: true },
  { id: 'headgear_helmet', slot: 'headgear', name: 'Helmet', tints: true, closed: true },
  { id: 'headgear_mask', slot: 'headgear', name: 'Mask', tints: true },
  { id: 'headgear_crown', slot: 'headgear', name: 'Crown' },
  { id: 'headgear_antenna', slot: 'headgear', name: 'Antenna', tints: true },
];

/** Gear with a coloured part follows this region of the kid's look, or keeps its own colour while that is original. */
export const GEAR_REGION: Region = 'trim';

/** What the kid is wearing that shows on a 3D character. Starter "nothing" items and backgrounds aren't gear. */
export function wornGear(slots: AvatarView['slots']): GearItem[] { return GEAR.filter(g => `${g.slot}_${slots[g.slot]}` === g.id); }

export const gearModelUrl = (c: CharacterManifest) => `avatars/3d/${c.id}-gear.glb`;
export const gearPictureUrl = (c: CharacterManifest, name: string) => `avatars/3d/gear/${c.id}/${name}.webp`;
