import { Component, inject, input, signal } from '@angular/core';
import { ApiService } from '../core/api.service';
import { Visit, VisitDetail } from '../core/models';
import { errorMessage, fmtDate, fmtDateTime } from '../core/format';
import { PassShareComponent } from './pass-share.component';

/** Visit list with a details modal (QR, share, scan history). */
@Component({
  selector: 'app-visit-table',
  imports: [PassShareComponent],
  template: `
    @if (!visits().length) {
      <p class="empty">{{ emptyText() }}</p>
    } @else {
      <div class="table-wrap">
        <table class="tbl">
          <thead>
            <tr>
              <th>Name</th><th class="num">Guests</th>
              @if (showDate()) { <th>Date</th> }
              <th>Created by</th><th class="num">Scans</th><th></th>
            </tr>
          </thead>
          <tbody>
            @for (v of visits(); track v.id) {
              <tr (click)="open(v)">
                <td data-l="Name"><strong>{{ v.name }}</strong></td>
                <td data-l="Guests" class="num">{{ v.guests }}</td>
                @if (showDate()) { <td data-l="Date">{{ fmtDate(v.date) }}</td> }
                <td data-l="Created by">{{ v.createdBy.name }}</td>
                <td data-l="Scans" class="num">{{ v.scanCount }}</td>
                <td class="act"><button class="btn small ghost" (click)="open(v); $event.stopPropagation()">QR & details</button></td>
              </tr>
            }
          </tbody>
        </table>
      </div>
    }

    @if (selected(); as v) {
      <div class="modal-bg" (click)="close()">
        <div class="modal" (click)="$event.stopPropagation()">
          <div class="row-between">
            <div>
              <h2>{{ v.name }}</h2>
              <p class="muted">{{ v.guests }} {{ v.guests === 1 ? 'guest' : 'guests' }} · {{ fmtDate(v.date) }} · by {{ v.createdBy.name }}</p>
            </div>
            <button class="x" (click)="close()" aria-label="Close">×</button>
          </div>
          <app-pass-share [visit]="v" />
          <h3>Scans</h3>
          @if (detailError()) { <p class="error">{{ detailError() }}</p> }
          @if (detail(); as d) {
            @if (d.scans.length) {
              <table class="tbl compact">
                <tbody>
                  @for (s of d.scans; track s.n) {
                    <tr>
                      <td>Scan {{ s.n }}</td>
                      <td>{{ fmtDateTime(s.at, d.timezone) }}</td>
                      <td class="who-cell">{{ s.checkpoint || s.device || '—' }}<small>{{ [s.checkpoint ? s.device : null, s.by].filter(truthy).join(' · ') }}</small></td>
                    </tr>
                  }
                </tbody>
              </table>
            } @else { <p class="muted">Not scanned yet.</p> }
          } @else if (!detailError()) { <p class="muted">Loading…</p> }
        </div>
      </div>
    }
  `,
})
export class VisitTableComponent {
  private api = inject(ApiService);
  visits = input.required<Visit[]>();
  showDate = input(true);
  emptyText = input('No visits.');
  fmtDate = fmtDate;
  fmtDateTime = fmtDateTime;
  truthy = (x: unknown) => !!x;

  selected = signal<Visit | null>(null);
  detail = signal<VisitDetail | null>(null);
  detailError = signal('');

  open(v: Visit) {
    this.selected.set(v);
    this.detail.set(null);
    this.detailError.set('');
    this.api.visit(v.id).then((d) => this.selected() === v && this.detail.set(d))
      .catch((e) => this.detailError.set(errorMessage(e)));
  }
  close() { this.selected.set(null); }
}
