import { Component, DestroyRef, ElementRef, afterNextRender, effect, inject, input, output, signal, viewChild } from '@angular/core';
import { AvatarLook } from 'shared';
import { AvatarStage, Capabilities, StageStats } from './avatar-stage';
import { CharacterManifest, EMOTE_LABELS, Emote, REGIONS, Region } from './character-manifest';
import { readTier, writeTier } from './device-settings';
import { GEAR_REGION, GearItem } from './gear';

export type Avatar3dFailure = 'too-slow' | 'unavailable';

/** Below this at low quality the avatar is a slideshow; the kid is better off with the drawn one. */
const MIN_FPS = 12;
/** Consecutive slow half-second readings before giving up, so one hiccup doesn't end it. */
const SLOW_READINGS = 6;

/**
 * The kid's 3D character on a live stage, with its moves. Load it with @defer: it pulls in three.js.
 * Emits failed when this device can't show it, and the host falls back to <kid-avatar>.
 */
@Component({
  selector: 'kid-avatar-3d',
  template: `
    <canvas #canvas></canvas>
    @if (loading()) { <div class="overlay">Suiting up…</div> }
    <div class="moves">
      @for (e of emotes(); track e) { <button (click)="emote(e)">{{ labels[e] }}</button> }
    </div>
  `,
  styles: `
    :host { position: relative; display: block; width: 100%; height: 100%; }
    canvas { display: block; width: 100%; height: 100%; touch-action: none; }
    .overlay { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; color: var(--ink2); font: 700 18px var(--display); pointer-events: none; }
    .moves { position: absolute; left: 0; right: 0; bottom: 8px; display: flex; justify-content: center; gap: 5px; }
    .moves button { background: var(--panel); border: 2px solid var(--line); color: var(--ink); border-radius: 999px; padding: 6px 9px; font: 700 12px var(--body); cursor: pointer; }
  `,
})
export class Avatar3dComponent {
  readonly character = input.required<CharacterManifest>();
  readonly look = input.required<AvatarLook>();
  /** The theme's swatches, which the look's colours index into. */
  readonly colours = input.required<string[]>();
  /** The shop gear to show on it. */
  readonly gear = input<GearItem[]>([]);
  readonly ready = output<Capabilities>();
  readonly failed = output<Avatar3dFailure>();

  readonly labels = EMOTE_LABELS;
  readonly loading = signal(true);
  readonly emotes = signal<Emote[]>([]);
  private readonly canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');
  private readonly stage = signal<AvatarStage | null>(null);
  private slowReadings = 0;
  private destroyed = false;

  constructor() {
    afterNextRender(() => {
      try {
        this.stage.set(new AvatarStage(this.canvas().nativeElement, {
          tier: readTier() ?? undefined, distance: 5.6, onAutoTier: writeTier, onStats: s => this.watchSpeed(s),
        }));
      } catch { this.failed.emit('unavailable'); } // no WebGL
    });
    effect(() => {
      const stage = this.stage(), character = this.character();
      if (stage) void this.load(stage, character);
    });
    effect(() => { this.look(); this.colours(); this.gear(); this.paint(); });
    inject(DestroyRef).onDestroy(() => { this.destroyed = true; this.stage()?.dispose(); });
  }

  emote(e: Emote) { this.stage()?.emote(e); }

  private async load(stage: AvatarStage, character: CharacterManifest) {
    this.loading.set(true);
    try {
      const caps = await stage.load(character);
      if (this.destroyed || character !== this.character()) return; // a newer pick is loading
      this.paint();
      this.emotes.set(caps.emotes);
      this.loading.set(false);
      this.ready.emit(caps);
      stage.emote('wave');
    } catch {
      if (!this.destroyed && character === this.character()) this.failed.emit('unavailable');
    }
  }

  private paint() {
    const look = this.look(), colours = this.colours();
    const colour = (r: Region) => { const i = look[r]; return i === null ? null : colours[i % colours.length]; };
    for (const r of REGIONS) this.stage()?.tint(r, colour(r));
    // Without its file (offline) the character simply goes without; the next change tries again.
    this.stage()?.wear(this.gear().map(g => g.id), colour(GEAR_REGION)).catch(() => {});
  }

  private watchSpeed(s: StageStats) {
    if (this.loading() || s.cap === 0 || s.fps >= MIN_FPS) { this.slowReadings = 0; return; }
    if (s.tier === 'high') { this.stage()?.setTier('low'); writeTier('low'); this.slowReadings = 0; return; }
    if (++this.slowReadings === SLOW_READINGS) this.failed.emit('too-slow');
  }
}
