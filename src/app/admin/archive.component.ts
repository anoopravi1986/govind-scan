import { Component, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ApiService } from '../core/api.service';
import { Visit } from '../core/models';
import { errorMessage } from '../core/format';
import { VisitFilterComponent } from './visit-filter.component';
import { VisitTableComponent } from './visit-table.component';

@Component({
  selector: 'app-archive',
  imports: [RouterLink, VisitFilterComponent, VisitTableComponent],
  template: `
    <div class="row-between wrap">
      <h1>Archive</h1>
      <a routerLink="/admin/visits" class="btn ghost">← Visits</a>
    </div>
    <p class="muted">Visits move here automatically once their date has passed.</p>
    <app-visit-filter [(name)]="name" [(date)]="date" [max]="maxDate()" (search)="load()" />
    @if (error()) { <p class="error">{{ error() }}</p> }
    <section class="card">
      <h2>Past visits <span class="pill">{{ visits().length }}</span></h2>
      @if (loading()) { <p class="muted">Loading…</p> }
      @else { <app-visit-table [visits]="visits()" emptyText="No archived visits match." /> }
    </section>
  `,
})
export class ArchiveComponent {
  private api = inject(ApiService);
  name = signal('');
  date = signal('');
  maxDate = signal('');
  visits = signal<Visit[]>([]);
  loading = signal(true);
  error = signal('');

  constructor() { this.load(); }

  async load() {
    this.loading.set(true);
    this.error.set('');
    try {
      const r = await this.api.archivedVisits({ name: this.name(), date: this.date() });
      const d = new Date(`${r.today}T00:00:00Z`);
      d.setUTCDate(d.getUTCDate() - 1);
      this.maxDate.set(d.toISOString().slice(0, 10));
      this.visits.set(r.visits);
    } catch (e) {
      this.error.set(errorMessage(e));
    } finally {
      this.loading.set(false);
    }
  }
}
