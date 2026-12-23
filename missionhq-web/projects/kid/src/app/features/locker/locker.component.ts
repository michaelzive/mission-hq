import { Component, ElementRef, OnInit, computed, inject, signal } from '@angular/core';
import { AvatarLook, CosmeticItem, KidApi, Slot, ThemeCode } from 'shared';
import { FxService } from '../../core/fx.service';
import { KidStateService } from '../../core/kid-state.service';
import { SoundService } from '../../core/sound.service';
import { ThemeService } from '../../core/theme.service';
import { AvatarComponent } from '../../shared/avatar.component';
// Two imports on purpose: the component may only be referenced from @defer, or three.js lands in the locker's own chunk.
import { Avatar3dComponent } from '../../shared/avatar3d/avatar-3d.component';
import type { Avatar3dFailure } from '../../shared/avatar3d/avatar-3d.component';
import { PLAYABLE, REGIONS, REGION_LABELS, Region, playable } from '../../shared/avatar3d/character-manifest';
import { readTooSlow, writeTooSlow } from '../../shared/avatar3d/device-settings';
import { wornGear } from '../../shared/avatar3d/gear';
import { RailComponent } from '../../shared/rail.component';

const SLOTS: { slot: Slot; label: string }[] = [
  { slot: 'headgear', label: 'Headgear' }, { slot: 'eyes', label: 'Eyes' }, { slot: 'body', label: 'Body' },
  { slot: 'back', label: 'Back' }, { slot: 'background', label: 'Background' }, { slot: 'title', label: 'Title' },
];
const RANK_NAMES: Record<ThemeCode, string[]> = {
  AIRSOFT: ['Recruit', 'Private', 'Corporal', 'Sergeant', 'Lieutenant', 'Captain', 'Major', 'Commander'],
  HERO: ['Sidekick', 'Cadet', 'Titan 1', 'Titan 2', 'Titan 3', 'Hero', 'Champion', 'Legend'],
};

/** The locker: change how you look with what you own; see what rank unlocks next; switch worlds. */
@Component({
  selector: 'kid-locker',
  imports: [RailComponent, AvatarComponent, Avatar3dComponent],
  templateUrl: './locker.component.html',
  styleUrl: './locker.component.scss',
})
export class LockerComponent implements OnInit {
  private readonly api = inject(KidApi);
  private readonly fx = inject(FxService);
  private readonly sound = inject(SoundService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly state = inject(KidStateService);
  readonly theme = inject(ThemeService);
  readonly t = this.theme.t;
  readonly slots = SLOTS;

  readonly items = signal<CosmeticItem[]>([]);
  readonly error = signal<string | null>(null);
  readonly colours = computed(() => this.theme.config().avatarColours);
  readonly avatar = computed(() => this.state.me()?.avatar ?? { colour: 0, slots: {} });
  readonly characters = PLAYABLE;
  readonly regionLabels = REGION_LABELS;
  readonly look = computed(() => this.avatar().look ?? null);
  readonly character = computed(() => playable(this.look()?.character));
  readonly gear = computed(() => wornGear(this.avatar().slots));
  /** The classic avatar on its own, for its picker card. */
  readonly classic = computed(() => ({ ...this.avatar(), look: null }));
  /** Why this tablet is showing a still of the character instead of the live one. */
  readonly fallback = signal<Avatar3dFailure | null>(readTooSlow() ? 'too-slow' : null);
  readonly regions = signal<Region[]>(REGIONS);
  private savingLook = false;
  private unsavedLook: AvatarLook | null = null;
  readonly title = computed(() => this.items().find(i => i.slot === 'title' && i.equipped)?.name ?? null);
  readonly ownedCount = computed(() => this.items().filter(i => i.state === 'OWNED' && !(i.price === 0 && i.unlockRankOrdinal === 0)).length);

  async ngOnInit() { await this.load(); }
  private async load() {
    try { const [, items] = await Promise.all([this.state.refresh(), this.api.cosmetics()]); this.items.set(items); }
    catch { this.error.set('Could not open the locker.'); }
  }

  forSlot(slot: Slot) { return this.items().filter(i => i.slot === slot); }
  rankName(ordinal: number) { return RANK_NAMES[this.theme.code()][ordinal] ?? `rank ${ordinal}`; }

  async pickColour(i: number) {
    this.sound.tap();
    try { const a = await this.api.setColour(i); this.state.me.update(m => m ? { ...m, avatar: { ...a, look: m.avatar.look } } : m); } catch { /* ignore */ }
  }

  /** A new pick tries 3D again, in case the last failure was a one-off. */
  async pickCharacter(id: string | null) {
    this.sound.tap();
    if (id) { writeTooSlow(false); this.fallback.set(null); }
    if (id === (this.look()?.character ?? null)) return;
    await this.saveLook({ character: id, main: null, trim: null, accent: null });
  }

  async paint(region: Region, colour: number | null) {
    const look = this.look();
    if (!look) return;
    this.sound.tap();
    await this.saveLook({ ...look, [region]: colour });
  }

  on3dFailed(why: Avatar3dFailure) {
    if (why === 'too-slow') writeTooSlow(true);
    this.fallback.set(why);
  }

  /**
   * Shown at once and saved behind it, so trying colours feels instant. One save runs at a time and only the latest
   * waiting pick follows it, so a slow older save can't overwrite a newer one. A failed save goes back to what HQ has.
   */
  private async saveLook(look: AvatarLook) {
    this.state.me.update(m => m ? { ...m, avatar: { ...m.avatar, look: look.character ? look : null } } : m);
    this.unsavedLook = look;
    if (this.savingLook) return;
    this.savingLook = true;
    try {
      while (this.unsavedLook) {
        const next = this.unsavedLook;
        this.unsavedLook = null;
        try { await this.api.setLook(next); }
        catch (e) { if (!this.unsavedLook) throw e; } // a newer pick is waiting: that one counts
      }
      this.savingLook = false;
    } catch {
      this.savingLook = false; // before the refresh, so a pick made meanwhile is still saved
      this.error.set('Could not save your look.');
      setTimeout(() => this.error.set(null), 2000);
      await this.state.refresh().catch(() => { /* offline: the next screen reloads it */ });
    }
  }

  async toggle(item: CosmeticItem) {
    if (item.state !== 'OWNED') { this.sound.tap(); return; }
    try {
      const a = await this.api.equipCosmetic(item.id);
      this.state.me.update(m => m ? { ...m, avatar: { ...a, look: m.avatar.look } } : m);
      this.items.set(await this.api.cosmetics());
      this.sound.tap();
      const el = this.host.nativeElement.querySelector('.preview');
      if (el) this.fx.burst(el, 12, 'var(--accent)');
    } catch { this.error.set('Could not equip that.'); setTimeout(() => this.error.set(null), 2000); }
  }

  async switchWorld(code: ThemeCode) {
    if (code === this.theme.code()) return;
    try { const me = await this.api.setTheme(code); this.state.me.set(me); this.theme.code.set(code); this.items.set(await this.api.cosmetics()); this.sound.missionSent(); }
    catch { this.error.set('Could not switch worlds.'); }
  }
}
