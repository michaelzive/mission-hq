import { Component, OnInit, inject, input, signal } from '@angular/core';
import { API_BASE_URL, CalendarLink, KidSummary, ParentApi } from 'shared';

/** One kid's private calendar link: make it, copy it into a calendar app such as Skylight, or turn it off. */
@Component({
  selector: 'parent-calendar-link',
  template: `
    <p class="muted">Shows {{ kid().callsign }}'s missions on a family calendar such as Skylight. It's view only: {{ kid().callsign }} still reports missions in the kid app.</p>
    @if (error(); as e) { <p class="error">{{ e }}</p> }
    @if (url(); as u) {
      <input class="link-box" readonly aria-label="Calendar link" [value]="u" (focus)="box.select()" #box />
      <p class="muted">In the Skylight app: menu, Synced Calendars, Sync new calendar, Calendar URL, then paste this. Skylight decides how often it checks for changes.</p>
      @if (removing()) {
        <p>Turn this link off? Calendars using it stop updating, and a new link will be different.</p>
        <div class="row">
          <button class="btn small danger" [disabled]="busy()" (click)="remove()">Turn off</button>
          <button class="btn small ghost" (click)="removing.set(false)">Keep</button>
        </div>
      } @else {
        <div class="row">
          <button class="btn small go" (click)="copy(u, box)">{{ copied() ? 'Copied' : 'Copy link' }}</button>
          <button class="btn small ghost" (click)="removing.set(true)">Turn off</button>
          <span class="muted">Anyone with the link can see these missions.</span>
        </div>
      }
    } @else if (loaded()) {
      <button class="btn small go" [disabled]="busy()" (click)="create()">Create link</button>
    }
  `,
  styles: `
    :host { display: flex; flex-direction: column; gap: 8px; border-top: 1px solid #f0ede6; padding-top: 10px; }
    .row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
    .link-box { width: 100%; font: 13px monospace; }
  `,
})
export class CalendarLinkComponent implements OnInit {
  readonly kid = input.required<KidSummary>();
  private readonly api = inject(ParentApi);
  private readonly base = inject(API_BASE_URL);
  readonly url = signal<string | null>(null);
  readonly loaded = signal(false);
  readonly removing = signal(false);
  readonly copied = signal(false);
  readonly busy = signal(false);
  readonly error = signal<string | null>(null);

  async ngOnInit() {
    await this.run(async () => { this.show(await this.api.calendarLink(this.kid().id)); this.loaded.set(true); }, 'Could not load the calendar link.');
  }

  create() { return this.run(async () => this.show(await this.api.createCalendarLink(this.kid().id)), 'Could not create a calendar link.'); }

  remove() {
    return this.run(async () => {
      await this.api.removeCalendarLink(this.kid().id);
      this.url.set(null); this.removing.set(false);
    }, 'Could not turn the link off.');
  }

  async copy(url: string, box: HTMLInputElement) {
    try { await navigator.clipboard.writeText(url); this.copied.set(true); setTimeout(() => this.copied.set(false), 2000); }
    catch { box.select(); }
  }

  /** The base URL is relative when the API shares this origin; a calendar app needs the whole address. */
  private show(link: CalendarLink) { this.url.set(link.path && new URL(this.base + link.path, location.origin).href); }

  private async run(action: () => Promise<unknown>, fallback: string) {
    this.busy.set(true); this.error.set(null);
    try { await action(); }
    catch { this.error.set(fallback); }
    finally { this.busy.set(false); }
  }
}
