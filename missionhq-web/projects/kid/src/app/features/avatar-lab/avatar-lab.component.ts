import { Component, DestroyRef, ElementRef, afterNextRender, computed, inject, signal, viewChild } from '@angular/core';
import { Router } from '@angular/router';
import { ThemeService } from '../../core/theme.service';
import { AvatarStage, Capabilities, StageStats, Tier } from '../../shared/avatar3d/avatar-stage';
import { CHARACTERS, CharacterManifest, EMOTE_LABELS, Emote, REGION_LABELS, Region } from '../../shared/avatar3d/character-manifest';
import { clearTier, readTier, writeTier } from '../../shared/avatar3d/device-settings';
import { GEAR, GEAR_REGION, GearItem } from '../../shared/avatar3d/gear';

type TierMode = 'auto' | Tier;

/**
 * Spike page for the 3D avatar: one character on a live stage, moves, colour regions, shop gear, quality tiers and
 * the 2D portrait. Not linked from anywhere and needs no pairing; open /avatar-lab on the tablet directly.
 * "Try your own model" loads a .glb from the device, so a fresh Blender export can be checked without a deploy.
 */
@Component({
  selector: 'kid-avatar-lab',
  templateUrl: './avatar-lab.component.html',
  styleUrl: './avatar-lab.component.scss',
})
export class AvatarLabComponent {
  private readonly router = inject(Router);
  private readonly theme = inject(ThemeService);
  private readonly canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');
  private stage: AvatarStage | null = null;
  private fileUrl: string | null = null;

  readonly emoteLabels = EMOTE_LABELS;
  readonly regionLabels = REGION_LABELS;
  readonly gear = GEAR;
  readonly characters = CHARACTERS;
  readonly tierModes: TierMode[] = ['auto', 'high', 'low'];
  readonly colours = computed(() => this.theme.config().avatarColours);

  readonly character = signal(CHARACTERS[0].name);
  readonly loading = signal(true);
  readonly error = signal<string | null>(null);
  readonly stats = signal<StageStats | null>(null);
  readonly caps = signal<Capabilities>({ regions: [], emotes: [], gear: false });
  readonly tints = signal<Partial<Record<Region, number>>>({});
  readonly worn = signal<GearItem[]>([]);
  readonly tierMode = signal<TierMode>(readTier() ?? 'auto');
  readonly measured = signal<Tier | null>(null);
  readonly portrait = signal<string | null>(null);

  constructor() {
    afterNextRender(() => {
      const stored = readTier();
      this.stage = new AvatarStage(this.canvas().nativeElement, {
        tier: stored ?? undefined,
        onStats: s => this.stats.set(s),
        onAutoTier: t => { this.measured.set(t); writeTier(t); },
      });
      void this.load(CHARACTERS[0]);
    });
    inject(DestroyRef).onDestroy(() => {
      this.stage?.dispose();
      this.revoke(this.fileUrl);
      this.revoke(this.portrait());
    });
  }

  pick(c: CharacterManifest) { void this.load(c); }

  emote(e: Emote) { this.stage?.emote(e); }

  pickColour(region: Region, index: number) {
    this.tints.update(t => ({ ...t, [region]: index }));
    this.stage?.tint(region, this.colours()[index]);
    this.wear();
  }

  /** One item per slot, like the locker. */
  toggleGear(g: GearItem) {
    this.worn.update(w => w.includes(g) ? w.filter(x => x !== g) : [...w.filter(x => x.slot !== g.slot), g]);
    this.wear();
  }

  private wear() {
    const i = this.tints()[GEAR_REGION];
    this.stage?.wear(this.worn().map(g => g.id), i === undefined ? null : this.colours()[i])
      .catch(e => this.error.set(`Could not load the gear: ${e instanceof Error ? e.message : e}`));
  }

  setTierMode(mode: TierMode) {
    this.tierMode.set(mode);
    this.measured.set(null);
    if (mode === 'auto') { clearTier(); this.stage?.remeasure(); }
    else { writeTier(mode); this.stage?.setTier(mode); }
  }

  async snapshot() {
    if (!this.stage) return;
    const blob = await this.stage.portrait();
    this.revoke(this.portrait());
    this.portrait.set(URL.createObjectURL(blob));
  }

  async loadFile(ev: Event) {
    const input = ev.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    const url = URL.createObjectURL(file);
    const previous = this.fileUrl;
    this.fileUrl = url;
    if (await this.load({ id: 'local', name: file.name, url })) this.revoke(previous);
  }

  back() { void this.router.navigateByUrl('/'); }

  /** Loads a character, then re-applies the current tints and gear, since a fresh model starts bare. */
  private async load(manifest: CharacterManifest): Promise<boolean> {
    if (!this.stage) return false;
    this.loading.set(true);
    this.error.set(null);
    try {
      const caps = await this.stage.load(manifest);
      this.caps.set(caps);
      this.character.set(manifest.name);
      for (const [region, i] of Object.entries(this.tints()) as [Region, number][]) this.stage.tint(region, this.colours()[i]);
      this.wear();
      return true;
    } catch (e) {
      this.error.set(`Could not load ${manifest.name}: ${e instanceof Error ? e.message : e}`);
      return false;
    } finally {
      this.loading.set(false);
    }
  }

  private revoke(url: string | null) { if (url) URL.revokeObjectURL(url); }
}
