import { DatePipe } from '@angular/common';
import { Component, OnInit, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Award, KidInput, KidSummary, ParentApi, THEME_CODES, ThemeCode } from 'shared';
import { CalendarLinkComponent } from './calendar-link.component';
import { ParentsComponent } from './parents.component';

const REASONS = ['HQ impressed', 'Great effort', 'Helped without being asked', 'Kind to your brother'];
const WORLD_LABEL: Record<ThemeCode, string> = { AIRSOFT: 'Airsoft', HERO: 'Hero' };

/** Per-kid view: add and edit kids, rank and balance at a glance, surprise bonuses, undoing points given by mistake, tablet pairing codes and calendar links; the household's parents below. */
@Component({
  selector: 'parent-kids',
  imports: [FormsModule, DatePipe, CalendarLinkComponent, ParentsComponent],
  template: `
    <h1>Kids</h1>
    @if (error(); as e) { <p class="error">{{ e }}</p> }

    <section class="add">
      <input placeholder="Callsign" maxlength="20" [ngModel]="draft().callsign" (ngModelChange)="setDraft({ callsign: $event })" (keyup.enter)="add()" />
      <select [ngModel]="draft().themeCode" (ngModelChange)="setDraft({ themeCode: $event })">
        @for (t of worlds; track t) { <option [value]="t">{{ worldLabel[t] }} world</option> }
      </select>
      <button class="btn small go" [disabled]="!draft().callsign.trim() || busy()" (click)="add()">Add kid</button>
    </section>

    @if (!kids().length) { <p class="muted big">No kids yet. Add the first one above, then pair their tablet.</p> }

    @for (k of kids(); track k.id) {
      <article class="kid">
        @if (editing() === k.id) {
          <div class="row">
            <input maxlength="20" [ngModel]="edit().callsign" (ngModelChange)="setEdit({ callsign: $event })" (keyup.enter)="save(k)" />
            <select [ngModel]="edit().themeCode" (ngModelChange)="setEdit({ themeCode: $event })">
              @for (t of worlds; track t) { <option [value]="t">{{ worldLabel[t] }} world</option> }
            </select>
            <button class="btn small go" [disabled]="!edit().callsign.trim() || busy()" (click)="save(k)">Save</button>
            <button class="btn small ghost" (click)="editing.set(null)">Cancel</button>
          </div>
        } @else {
          <div class="top">
            <div class="avatar">{{ k.callsign.charAt(0) }}</div>
            <div class="who"><b>{{ k.callsign }}</b><div class="muted">{{ k.rankName }} · {{ worldLabel[k.themeCode] }} world · {{ k.balance }} pts to spend · {{ k.lifetimeEarned }} lifetime · {{ k.streakDays }} day streak</div></div>
            <button class="link" (click)="startEdit(k)">Edit</button>
          </div>
        }
        <div class="row">
          <span class="muted">Surprise bonus:</span>
          @for (p of [5, 15, 30]; track p) { <button class="chip" [class.on]="points()[k.id] === p" (click)="setPoints(k.id, p)">+{{ p }}</button> }
          <select [ngModel]="reason()[k.id] ?? reasons[0]" (ngModelChange)="setReason(k.id, $event)">
            @for (r of reasons; track r) { <option [value]="r">{{ r }}</option> }
          </select>
          <button class="btn small go" [disabled]="!points()[k.id]" (click)="bonus(k)">Send</button>
        </div>
        <div class="row">
          <button class="btn small ghost" (click)="pair(k)">New pairing code</button>
          <button class="btn small ghost" [attr.aria-expanded]="awardsOf() === k.id" (click)="toggleAwards(k)">{{ awardsOf() === k.id ? 'Hide recent points' : 'Undo points' }}</button>
          <button class="btn small ghost" [attr.aria-expanded]="calendarOf() === k.id" (click)="calendarOf.set(calendarOf() === k.id ? null : k.id)">{{ calendarOf() === k.id ? 'Hide calendar link' : 'Calendar link' }}</button>
          @if (codes()[k.id]; as c) { <span class="code">{{ c }}</span><span class="muted">type this on {{ k.callsign }}'s tablet</span> }
        </div>
        @if (calendarOf() === k.id) { <parent-calendar-link [kid]="k" /> }
        @if (awardsOf() === k.id) {
          <div class="awards">
            <p class="muted">Undoing a mission also takes back its extra bonus and returns {{ k.callsign }}'s report to Approvals. If you logged it yourself, it opens up again instead.</p>
            @for (a of awards(); track a.id) {
              <div class="award" [class.undone]="a.undone">
                <span class="what"><span class="pts">+{{ a.points }}</span> {{ a.reason ?? 'Bonus' }} <span class="muted">{{ a.createdAt | date:'EEE d MMM, HH:mm' }}</span></span>
                @if (a.undone) { <span class="muted">Undone</span> }
                @else if (undoing() === a.id) {
                  @if (k.balance < a.points) { <span class="muted">Already spent, so they'll owe points.</span> }
                  <button class="btn small go" [disabled]="busy()" (click)="undo(k, a)">Take back {{ a.points }}</button>
                  <button class="btn small ghost" (click)="undoing.set(null)">Keep</button>
                } @else { <button class="link" (click)="undoing.set(a.id)">Undo</button> }
              </div>
            } @empty { <p class="muted">No points given yet.</p> }
          </div>
        }
      </article>
    }
    <parent-parents />
    @if (toast(); as t) { <div class="toast">{{ t }}</div> }
  `,
  styles: `
    h1 { font-size: 24px; font-weight: 800; margin-bottom: 12px; }
    .add { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; margin-bottom: 16px; }
    .add input { flex: 1; min-width: 160px; }
    .big { font-size: 16px; margin: 24px 0; }
    .kid { background: #fff; border: 1px solid #e3e0d8; border-radius: 14px; padding: 14px; margin-bottom: 12px; display: flex; flex-direction: column; gap: 10px; }
    .top { display: flex; align-items: center; gap: 12px; }
    .who { flex: 1; }
    .avatar { width: 44px; height: 44px; border-radius: 50%; background: #1d1d1d; color: #fff; display: flex; align-items: center; justify-content: center; font-weight: 800; font-size: 20px; }
    .row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
    .link { background: none; border: 0; color: #666; font: 700 13px inherit; cursor: pointer; }
    .chip { border: 1px solid #ccc; background: #fff; font: 700 12px inherit; padding: 4px 10px; border-radius: 999px; cursor: pointer; &.on { background: #1d1d1d; color: #fff; border-color: #1d1d1d; } }
    .code { font: 800 26px monospace; letter-spacing: 4px; background: #f1efe8; padding: 4px 12px; border-radius: 8px; }
    .award { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; padding: 8px 0; border-top: 1px solid #f0ede6;
      .what { flex: 1; min-width: 180px; font-weight: 700; }
      .pts { color: #1d7a45; font-weight: 800; }
      &.undone .what { text-decoration: line-through; opacity: .55; } }
    .awards p { margin-bottom: 8px; }
    .toast { position: fixed; bottom: 18px; left: 50%; transform: translateX(-50%); background: #1d1d1d; color: #fff; padding: 10px 18px; border-radius: 999px; font-weight: 700; }
  `,
})
export class KidsComponent implements OnInit {
  private readonly api = inject(ParentApi);
  readonly reasons = REASONS;
  readonly worlds = THEME_CODES;
  readonly worldLabel = WORLD_LABEL;
  readonly kids = signal<KidSummary[]>([]);
  readonly draft = signal<KidInput>({ callsign: '', themeCode: 'AIRSOFT' });
  readonly editing = signal<number | null>(null);
  readonly edit = signal<KidInput>({ callsign: '', themeCode: 'AIRSOFT' });
  readonly busy = signal(false);
  readonly points = signal<Record<number, number>>({});
  readonly reason = signal<Record<number, string>>({});
  readonly codes = signal<Record<number, string>>({});
  /** Whose recent points are open, and which one is asking "are you sure?". */
  readonly awardsOf = signal<number | null>(null);
  readonly awards = signal<Award[]>([]);
  readonly undoing = signal<number | null>(null);
  /** Whose calendar link is open. */
  readonly calendarOf = signal<number | null>(null);
  readonly error = signal<string | null>(null);
  readonly toast = signal<string | null>(null);

  async ngOnInit() { await this.refresh(); }
  async refresh() { try { this.kids.set(await this.api.kids()); } catch { this.error.set('Could not load kids.'); } }

  setDraft(patch: Partial<KidInput>) { this.draft.update(d => ({ ...d, ...patch })); }
  setEdit(patch: Partial<KidInput>) { this.edit.update(d => ({ ...d, ...patch })); }
  startEdit(k: KidSummary) { this.edit.set({ callsign: k.callsign, themeCode: k.themeCode }); this.editing.set(k.id); }

  async add() {
    const d = this.draft(); if (!d.callsign.trim() || this.busy()) return;
    this.busy.set(true); this.error.set(null);
    try {
      const k = await this.api.createKid({ callsign: d.callsign.trim(), themeCode: d.themeCode });
      this.draft.set({ callsign: '', themeCode: d.themeCode });
      this.showToast(`${k.callsign} added. Create a pairing code to set up their tablet.`);
      await this.refresh();
    } catch { this.error.set('Could not add that kid.'); }
    finally { this.busy.set(false); }
  }

  async save(k: KidSummary) {
    const e = this.edit(); if (!e.callsign.trim() || this.busy()) return;
    this.busy.set(true); this.error.set(null);
    try {
      await this.api.updateKid(k.id, { callsign: e.callsign.trim(), themeCode: e.themeCode });
      this.editing.set(null);
      await this.refresh();
    } catch { this.error.set('Could not save those changes.'); }
    finally { this.busy.set(false); }
  }

  setPoints(id: number, p: number) { this.points.update(x => ({ ...x, [id]: x[id] === p ? 0 : p })); }
  setReason(id: number, r: string) { this.reason.update(x => ({ ...x, [id]: r })); }

  async bonus(k: KidSummary) {
    const p = this.points()[k.id]; if (!p) return;
    try {
      await this.api.bonus(k.id, p, this.reason()[k.id] ?? REASONS[0]);
      this.setPoints(k.id, p); this.showToast(`+${p} sent to ${k.callsign}, plays when they next open HQ`); await this.refresh();
      if (this.awardsOf() === k.id) this.awards.set(await this.api.awards(k.id));
    } catch { this.error.set('Bonus failed.'); }
  }

  async toggleAwards(k: KidSummary) {
    this.undoing.set(null);
    if (this.awardsOf() === k.id) { this.awardsOf.set(null); return; }
    try { this.awards.set(await this.api.awards(k.id)); this.awardsOf.set(k.id); }
    catch { this.error.set('Could not load their points.'); }
  }

  async undo(k: KidSummary, a: Award) {
    if (this.busy()) return;
    this.busy.set(true); this.error.set(null);
    try {
      await this.api.undoAward(k.id, a.id);
      this.undoing.set(null); this.showToast(`Took back ${a.points} from ${k.callsign}`);
      this.awards.set(await this.api.awards(k.id)); await this.refresh();
    } catch { this.error.set('Could not undo that.'); }
    finally { this.busy.set(false); }
  }

  async pair(k: KidSummary) {
    try { const r = await this.api.pairingCode(k.id); this.codes.update(c => ({ ...c, [k.id]: r.pairingCode })); }
    catch { this.error.set('Could not create a pairing code.'); }
  }

  private showToast(msg: string) { this.toast.set(msg); setTimeout(() => this.toast.set(null), 2500); }
}
