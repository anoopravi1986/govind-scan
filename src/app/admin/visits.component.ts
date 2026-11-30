import { Component, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ApiService } from '../core/api.service';
import { Visit } from '../core/models';
import { errorMessage, fmtDate } from '../core/format';
import { VisitFilterComponent } from './visit-filter.component';
import { VisitTableComponent } from './visit-table.component';

@Component({
  selector: 'app-visits',
  imports: [RouterLink, VisitFilterComponent, VisitTableComponent],
  template: `
    <div class="row-between wrap">
      <h1>Visits</h1>
      <a routerLink="/admin/visits/archive" class="btn ghost">Archive →</a>
    </div>
    <app-visit-filter [(name)]="name" [(date)]="date" [min]="today()" (search)="load()" />
    @if (error()) { <p class="error">{{ error() }}</p> }

    <section class="card">
      <h2>Today <span class="muted">{{ today() ? fmtDate(today()) : '' }}</span> <span class="pill">{{ todayVisits().length }}</span></h2>
      @if (loading()) { <p class="muted">Loading…</p> }
      @else { <app-visit-table [visits]="todayVisits()" [showDate]="false" emptyText="No visits scheduled for today." /> }
    </section>

    <section class="card">
      <h2>Upcoming <span class="pill">{{ upcoming().length }}</span></h2>
      @if (loading()) { <p class="muted">Loading…</p> }
      @else { <app-visit-table [visits]="upcoming()" emptyText="No future visits scheduled." /> }
    </section>
  `,
})
export class VisitsComponent {
  private api = inject(ApiService);
  fmtDate = fmtDate;
  name = signal('');
  date = signal('');
  today = signal('');
  todayVisits = signal<Visit[]>([]);
  upcoming = signal<Visit[]>([]);
  loading = signal(true);
  error = signal('');

  constructor() { this.load(); }

  async load() {
    this.loading.set(true);
    this.error.set('');
    try {
      const r = await this.api.currentVisits({ name: this.name(), date: this.date() });
      this.today.set(r.today);
      this.todayVisits.set(r.todayVisits);
      this.upcoming.set(r.upcoming);
    } catch (e) {
      this.error.set(errorMessage(e));
    } finally {
      this.loading.set(false);
    }
  }
}
