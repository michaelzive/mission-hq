/**
 * What the 3D stage needs to know about a character file. A file authored to the convention in ASSETS.md
 * (clips named idle/wave/…, materials named region_main/…, empties named socket_head/…) needs only id, name and url;
 * the optional maps exist so files that predate the convention (like the stand-in robot) can still be wired up.
 */
export type Region = 'main' | 'trim' | 'accent';
export type SocketName = 'head' | 'face' | 'back' | 'hand';
export type Emote = 'wave' | 'cheer' | 'dance' | 'celebrate';
export type Clip = 'idle' | Emote;

export const REGIONS: Region[] = ['main', 'trim', 'accent'];
export const SOCKETS: SocketName[] = ['head', 'face', 'back', 'hand'];
export const EMOTES: Emote[] = ['wave', 'cheer', 'dance', 'celebrate'];

/**
 * Fallback socket for a file without a socket_<name> empty: a node to follow plus an offset from that node's position,
 * both in stage units (the character is scaled to STAGE_HEIGHT tall, feet on the floor, facing the camera).
 */
export interface SocketSpec {
  node: string;
  offset?: [number, number, number];
  /** Euler angles in radians, applied in stage space. */
  rotation?: [number, number, number];
  scale?: number;
}

export interface CharacterManifest {
  id: string;
  name: string;
  url: string;
  /** Turn the model to face the camera, in degrees, for exports that don't face +Z. */
  yaw?: number;
  /**
   * Image in the same UV layout as the colour texture whose red/green/blue channels mark the main/trim/accent areas,
   * for characters whose colours are baked into one texture (see ASSETS.md). Takes the place of region_* materials.
   */
  regionMask?: string;
  /** Head-and-shoulders still for every screen but the locker, with its own colour mask (see ASSETS.md). */
  portrait?: { url: string; regionMask?: string };
  clips?: Partial<Record<Clip, string>>;
  regions?: Partial<Record<Region, string>>;
  sockets?: Partial<Record<SocketName, SocketSpec>>;
}

/** Characters are scaled to this height so accessories can be authored once, in the same units, for every body. */
export const STAGE_HEIGHT = 2;

/** First Meshy character, authored to ASSETS.md. Meshy bakes every colour into one texture, so its regions come from a mask. */
export const SPACE_EXPLORER: CharacterManifest = {
  id: 'space-explorer', name: 'Space explorer', url: 'avatars/3d/space-explorer.glb', regionMask: 'avatars/3d/space-explorer-regions.png',
  portrait: { url: 'avatars/3d/space-explorer-portrait.png', regionMask: 'avatars/3d/space-explorer-portrait-regions.png' },
};

export const SUPERHERO: CharacterManifest = {
  id: 'superhero', name: 'Superhero', url: 'avatars/3d/superhero.glb', regionMask: 'avatars/3d/superhero-regions.png',
  portrait: { url: 'avatars/3d/superhero-portrait.png', regionMask: 'avatars/3d/superhero-portrait-regions.png' },
};

export const FIELD_SCOUT: CharacterManifest = {
  id: 'field-scout', name: 'Field scout', url: 'avatars/3d/field-scout.glb', regionMask: 'avatars/3d/field-scout-regions.png',
  portrait: { url: 'avatars/3d/field-scout-portrait.png', regionMask: 'avatars/3d/field-scout-portrait-regions.png' },
};

export const NINJA: CharacterManifest = {
  id: 'ninja', name: 'Ninja', url: 'avatars/3d/ninja.glb', regionMask: 'avatars/3d/ninja-regions.png',
  portrait: { url: 'avatars/3d/ninja-portrait.png', regionMask: 'avatars/3d/ninja-portrait-regions.png' },
};

export const ROBOT: CharacterManifest = {
  id: 'robot', name: 'Robot', url: 'avatars/3d/robot.glb', regionMask: 'avatars/3d/robot-regions.png',
  portrait: { url: 'avatars/3d/robot-portrait.png', regionMask: 'avatars/3d/robot-portrait-regions.png' },
};

export const WIZARD: CharacterManifest = {
  id: 'wizard', name: 'Wizard', url: 'avatars/3d/wizard.glb', regionMask: 'avatars/3d/wizard-regions.png',
  portrait: { url: 'avatars/3d/wizard-portrait.png', regionMask: 'avatars/3d/wizard-portrait-regions.png' },
};

export const PALADIN: CharacterManifest = {
  id: 'paladin', name: 'Paladin', url: 'avatars/3d/paladin.glb', regionMask: 'avatars/3d/paladin-regions.png',
  portrait: { url: 'avatars/3d/paladin-portrait.png', regionMask: 'avatars/3d/paladin-portrait-regions.png' },
};

/** three.js's RobotExpressive (Tomás Laulhé / Quaternius, CC0): a rigged, animated humanoid to build against until the first Meshy character exists. */
export const STAND_IN: CharacterManifest = {
  id: 'stand-in-robot',
  name: 'Stand-in robot',
  url: 'avatars/3d/stand-in-robot.glb',
  clips: { idle: 'Idle', wave: 'Wave', cheer: 'ThumbsUp', dance: 'Dance', celebrate: 'Jump' },
  regions: { main: 'Main', trim: 'Grey', accent: 'Black' },
  sockets: {
    // The robot's head is about twice a normal one, so its head and face sockets scale gear up to match.
    head: { node: 'Head', offset: [0, 0.64, 0], scale: 1.4 },
    face: { node: 'Head', offset: [0, 0.36, 0.68], scale: 2 },
    back: { node: 'Torso', offset: [0, 0.05, -0.3] },
    hand: { node: 'Palm2.R', offset: [0, 0, 0] },
  },
};

/** What kids can pick in the locker. Add a character here once its files are in public/avatars/3d. */
export const PLAYABLE: CharacterManifest[] = [SPACE_EXPLORER, SUPERHERO, FIELD_SCOUT, NINJA, ROBOT, WIZARD, PALADIN];

/** null for no character, or for one this version of the app doesn't have yet. */
export function playable(id: string | null | undefined): CharacterManifest | null { return PLAYABLE.find(c => c.id === id) ?? null; }

/** Everything the avatar lab can show. */
export const CHARACTERS: CharacterManifest[] = [...PLAYABLE, STAND_IN];

export const EMOTE_LABELS: Record<Emote, string> = { wave: 'Wave', cheer: 'Cheer', dance: 'Dance', celebrate: 'Celebrate' };
export const REGION_LABELS: Record<Region, string> = { main: 'Main colour', trim: 'Trim colour', accent: 'Accent colour' };
