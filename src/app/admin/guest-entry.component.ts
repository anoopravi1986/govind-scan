import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { ApiService } from '../core/api.service';
import { Settings, Visit } from '../core/models';
import { errorMessage, fmtDate } from '../core/format';
import { PassShareComponent } from './pass-share.component';

type DateChoice = 'today' | 'tomorrow' | 'pick';

@Component({
  selector: 'app-guest-entry',
  imports: [FormsModule, RouterLink, PassShareComponent],
  template: `
    <a routerLink="/admin/visits" class="visits-banner">
      <div>
        <strong>Visits</strong>
        <span>See today's and upcoming visits, and the archive</span>
      </div>
      <span class="arrow">→</span>
    </a>

    @if (created(); as v) {
      <section class="card">
        <div class="row-between">
          <div>
            <h2>Pass created</h2>
            <p class="muted">{{ v.name }} · {{ v.guests }} {{ v.guests === 1 ? 'guest' : 'guests' }} · {{ fmtDate(v.date) }}</p>
          </div>
        </div>
        <app-pass-share [visit]="v" />
        <button class="btn primary block mt" (click)="reset()">Add another guest</button>
      </section>
    } @else {
      <form class="card" (ngSubmit)="submit()">
        <h1>New guest</h1>

        <label>Guest name <span class="opt">optional</span>
          <input name="name" [(ngModel)]="name" placeholder="Leave blank for “Visitor(n)”" maxlength="100" />
        </label>

        <div class="grid2">
          <label>Number of guests <span class="opt">optional</span>
            <input name="guests" type="number" min="1" max="500" inputmode="numeric" [(ngModel)]="guests" placeholder="1" />
          </label>
          <label>WhatsApp number <span class="opt">optional</span>
            <input name="phone" type="tel" inputmode="tel" [(ngModel)]="phone" placeholder="e.g. 919876543210" />
          </label>
        </div>

        <fieldset>
          <legend>Date of visit</legend>
          <div class="seg">
            <button type="button" [class.on]="choice() === 'today'" (click)="choice.set('today')">
              Today<small>{{ settings() ? fmtDate(settings()!.today) : '' }}</small>
            </button>
            <button type="button" [class.on]="choice() === 'tomorrow'" (click)="choice.set('tomorrow')">
              Tomorrow<small>{{ settings() ? fmtDate(settings()!.tomorrow) : '' }}</small>
            </button>
            <button type="button" [class.on]="choice() === 'pick'" (click)="choice.set('pick')">
              Choose date<small>{{ choice() === 'pick' && picked ? fmtDate(picked) : 'Calendar' }}</small>
            </button>
          </div>
          @if (choice() === 'pick') {
            <input class="mt-s" name="picked" type="date" [(ngModel)]="picked" [min]="settings()?.today ?? ''" required />
          }
        </fieldset>

        @if (error()) { <p class="error">{{ error() }}</p> }
        <button class="btn primary block" [disabled]="busy()">{{ busy() ? 'Creating…' : 'Create pass & QR code' }}</button>
      </form>
    }
  `,
})
export class GuestEntryComponent {
  private api = inject(ApiService);
  fmtDate = fmtDate;

  settings = signal<Settings | null>(null);
  choice = signal<DateChoice>('today');
  created = signal<Visit | null>(null);
  error = signal('');
  busy = signal(false);

  name = '';
  guests: number | null = null;
  phone = '';
  picked = '';

  constructor() {
    this.api.settings().then((s) => this.settings.set(s)).catch((e) => this.error.set(errorMessage(e)));
  }

  private date(): string {
    const s = this.settings();
    if (!s) return '';
    return this.choice() === 'today' ? s.today : this.choice() === 'tomorrow' ? s.tomorrow : this.picked;
  }

  async submit() {
    this.error.set('');
    const date = this.date();
    if (!date) { this.error.set('Please choose the date of visit'); return; }
    this.busy.set(true);
    try {
      const v = await this.api.createVisit({ name: this.name, guests: this.guests, phone: this.phone, date });
      this.created.set(v);
    } catch (e) {
      this.error.set(errorMessage(e));
    } finally {
      this.busy.set(false);
    }
  }

  reset() {
    this.created.set(null);
    this.name = '';
    this.guests = null;
    this.phone = '';
    this.picked = '';
    this.choice.set('today');
    this.api.settings().then((s) => this.settings.set(s)).catch(() => {});
  }
}
