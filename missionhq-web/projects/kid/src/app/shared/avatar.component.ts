import { Component, computed, effect, inject, input, signal } from '@angular/core';
import { DomSanitizer } from '@angular/platform-browser';
import { AvatarView, THEMES, ThemeCode } from 'shared';
import { ThemeService } from '../core/theme.service';
import { playable } from './avatar3d/character-manifest';
import { wornGear } from './avatar3d/gear';
import { characterPortrait } from './avatar3d/portrait';
import { part } from './avatar-parts';

/**
 * The kid's avatar as a still: a portrait of their 3D character once they've picked one, else the classic drawing.
 * The classic one is built from its slot asset keys as inline SVG. Parts live in avatar-parts.ts;
 * swap those fragments for real illustrations without touching the slot model.
 */
@Component({
  selector: 'kid-avatar',
  template: `<svg [attr.viewBox]="'0 0 100 100'" [attr.width]="size()" [attr.height]="size()" aria-hidden="true" [innerHTML]="svg()"></svg>
    @if (portrait(); as p) { <img [src]="p" [width]="size()" [height]="size()" alt=""> }`,
  styles: `:host { position: relative; display: inline-block; line-height: 0; } img { position: absolute; inset: 0; border-radius: 50%; } svg { border-radius: 50%; overflow: hidden; }`,
})
export class AvatarComponent {
  private readonly theme = inject(ThemeService);
  private readonly sanitizer = inject(DomSanitizer);
  readonly avatar = input<AvatarView | null | undefined>(null);
  readonly size = input(110);
  /** Defaults to the active theme; pass a sibling's theme so their colours render as they see them. */
  readonly themeCode = input<ThemeCode | null>(null);

  private readonly colours = computed(() => (this.themeCode() ? THEMES[this.themeCode()!] : this.theme.config()).avatarColours);
  /** null for the classic avatar; undefined while the portrait loads, so the classic face doesn't flash up first. */
  readonly portrait = signal<string | null | undefined>(null);

  constructor() {
    effect(onCleanup => {
      const avatar = this.avatar(), look = avatar?.look, character = playable(look?.character);
      const made = character && look ? characterPortrait(character, look, this.colours(), wornGear(avatar!.slots)) : null;
      if (!made) { this.portrait.set(null); return; }
      this.portrait.update(p => p ?? undefined);
      let current = true;
      onCleanup(() => { current = false; });
      made.then(url => { if (current) this.portrait.set(url); }, () => { if (current) this.portrait.set(null); });
    });
  }

  readonly svg = computed(() => {
    const a = this.avatar() ?? { colour: 0, slots: {} };
    const cols = this.colours();
    const c = cols[a.colour % cols.length];
    const s = a.slots;
    const skin = '#e8b98a';
    // Generated locally from a fixed set of keys, never from user input, so bypassing sanitization is safe here.
    const background = part('background', s.background, c, 'none');
    if (this.portrait() !== null) return this.sanitizer.bypassSecurityTrustHtml(background);
    return this.sanitizer.bypassSecurityTrustHtml([
      background,
      part('back', s.back, c),
      `<rect x="22" y="72" width="56" height="30" rx="10" fill="${c}"/>`,
      part('body', s.body, c),
      `<rect x="35" y="60" width="30" height="20" rx="6" fill="${skin}"/>`,
      `<circle cx="50" cy="50" r="24" fill="${skin}"/>`,
      part('headgear', s.headgear, c),
      part('eyes', s.eyes, c, 'plain'),
      `<path d="M42 66 Q50 72 58 66" stroke="#7a4a2a" stroke-width="2" fill="none"/>`,
    ].join(''));
  });
}
