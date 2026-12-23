import type { Tier } from './avatar-stage';

// What this tablet can handle, so it is measured once. Storage being unavailable just means measuring again next time.
const TIER_KEY = 'mhq.avatar.tier';
const TOO_SLOW_KEY = 'mhq.avatar.too-slow';

export function readTier(): Tier | null { const v = read(TIER_KEY); return v === 'high' || v === 'low' ? v : null; }
export function writeTier(t: Tier) { write(TIER_KEY, t); }
export function clearTier() { write(TIER_KEY, null); }

/** True once 3D has proved unusable here even at low quality. */
export function readTooSlow() { return read(TOO_SLOW_KEY) === '1'; }
export function writeTooSlow(slow: boolean) { write(TOO_SLOW_KEY, slow ? '1' : null); }

function read(key: string) { try { return localStorage.getItem(key); } catch { return null; } }
function write(key: string, value: string | null) {
  try { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value); } catch { /* not persisted */ }
}
