import { Component, computed, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { ApiService } from '../core/api.service';
import { BatchSummary, BulkRowIn, BulkRowOut } from '../core/models';
import { errorMessage, fmtDate, fmtDateTime } from '../core/format';
import { readSheetFile, rowsFromSheet } from '../core/sheet';

@Component({
  selector: 'app-bulk',
  imports: [RouterLink],
  template: `
    <h1>Bulk upload</h1>

    <section class="card">
      <h2>1. Upload the visitor sheet</h2>
      <p class="muted">Columns: <strong>Name</strong>, <strong>Mobile</strong>, <strong>Total guests</strong>, <strong>Date of visit</strong>.
        Only the date is required. Blank name → “Visitor(n)”, blank guests → 1.
        Mobile numbers without a country code get +{{ cc() }}. Dates like 30-11-2026, 2026-11-30 or Excel dates.
        Up to 500 rows per upload.</p>
      <div class="upload-row">
        <a class="btn ghost" href="/visitor-template.xlsx" download>Download template</a>
        <label class="btn primary file-btn">
          {{ busy() ? 'Reading…' : 'Choose Excel / CSV file' }}
          <input type="file" accept=".xlsx,.csv,text/csv" (change)="onFile($event)" hidden [disabled]="busy()" />
        </label>
      </div>
      @if (error()) { <p class="error">{{ error() }}</p> }
    </section>

    @if (preview().length) {
      <section class="card">
        <div class="row-between wrap">
          <h2>2. Check the rows <span class="muted">{{ fileName() }}</span></h2>
          <div class="counts">
            <span class="tag ok">{{ okCount() }} ready</span>
            @if (dupCount()) { <span class="tag warn">{{ dupCount() }} duplicate</span> }
            @if (errCount()) { <span class="tag bad">{{ errCount() }} with errors</span> }
          </div>
        </div>
        @if (errCount() || dupCount()) {
          <p class="muted">Rows with errors or duplicates are skipped. To include them, fix the sheet and upload it again.</p>
        }
        <div class="table-wrap preview-wrap">
          <table class="tbl">
            <thead><tr><th>Row</th><th>Name</th><th>Mobile</th><th class="num">Guests</th><th>Date</th><th>Status</th></tr></thead>
            <tbody>
              @for (r of preview(); track r.row) {
                <tr [class.row-bad]="r.status === 'error'" [class.row-dup]="r.status === 'duplicate'">
                  <td data-l="Row">{{ r.row }}</td>
                  <td data-l="Name">{{ r.name || 'Visitor(auto)' }}</td>
                  <td data-l="Mobile">{{ r.phone ? '+' + r.phone : '—' }}</td>
                  <td data-l="Guests" class="num">{{ r.guests }}</td>
                  <td data-l="Date">{{ r.date ? fmtDate(r.date) : '—' }}</td>
                  <td data-l="Status">
                    @switch (r.status) {
                      @case ('ok') { <span class="tag ok">Ready</span> }
                      @case ('duplicate') { <span class="tag warn">Duplicate</span><small class="sub">{{ r.duplicate }}</small> }
                      @default { <span class="tag bad">Error</span><small class="sub">{{ r.errors.join('; ') }}</small> }
                    }
                  </td>
                </tr>
              }
            </tbody>
          </table>
        </div>
        <div class="row-between wrap mt">
          <button class="btn ghost" (click)="clear()">Cancel</button>
          <button class="btn primary" (click)="importRows()" [disabled]="busy() || !okCount()">
            {{ busy() ? 'Importing…' : 'Import ' + okCount() + ' visitor' + (okCount() === 1 ? '' : 's') }}
          </button>
        </div>
      </section>
    }

    <section class="card">
      <h2>Upload history</h2>
      @if (!history().length) {
        <p class="empty">No uploads yet.</p>
      } @else {
        <div class="table-wrap">
          <table class="tbl">
            <thead><tr><th>File</th><th>Uploaded</th><th class="num">Imported</th><th>WhatsApp</th><th></th></tr></thead>
            <tbody>
              @for (b of history(); track b.id) {
                <tr>
                  <td data-l="File"><strong>{{ b.fileName }}</strong>@if (b.skipped) {<small class="sub">{{ b.skipped }} skipped</small>}</td>
                  <td data-l="Uploaded">{{ fmtDateTime(b.createdAt) }}<small class="sub">by {{ b.createdBy.name }}</small></td>
                  <td data-l="Imported" class="num">{{ b.imported }}</td>
                  <td data-l="WhatsApp">
                    <span class="tag ok">{{ b.sent }} sent</span>
                    @if (b.pending) { <span class="tag">{{ b.pending }} to send</span> }
                    @if (b.failed) { <span class="tag bad">{{ b.failed }} failed</span> }
                  </td>
                  <td class="act"><a class="btn small primary" [routerLink]="['/admin/bulk', b.id]">Open send queue</a></td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      }
    </section>
  `,
})
export class BulkComponent {
  private api = inject(ApiService);
  private router = inject(Router);
  fmtDate = fmtDate;
  fmtDateTime = fmtDateTime;

  cc = signal('91');
  today = '';
  tomorrow = '';
  busy = signal(false);
  error = signal('');
  fileName = signal('');
  rows: BulkRowIn[] = [];
  preview = signal<BulkRowOut[]>([]);
  history = signal<BatchSummary[]>([]);

  okCount = computed(() => this.preview().filter((r) => r.status === 'ok').length);
  dupCount = computed(() => this.preview().filter((r) => r.status === 'duplicate').length);
  errCount = computed(() => this.preview().filter((r) => r.status === 'error').length);

  constructor() {
    this.api.settings().then((s) => {
      this.cc.set(s.countryCode);
      this.today = s.today;
      this.tomorrow = s.tomorrow;
    }).catch((e) => this.error.set(errorMessage(e)));
    this.loadHistory();
  }

  loadHistory() {
    this.api.batches().then((h) => this.history.set(h)).catch(() => {});
  }

  async onFile(ev: Event) {
    const input = ev.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    this.error.set('');
    this.preview.set([]);
    this.busy.set(true);
    try {
      const data = await readSheetFile(file);
      const rows = rowsFromSheet(data, this.today, this.tomorrow);
      if (!rows.length) throw new Error('The sheet has no visitor rows under the header.');
      if (rows.length > 500) throw new Error(`The sheet has ${rows.length} rows. Upload at most 500 at a time.`);
      const res = await this.api.bulkCheck(rows);
      this.rows = rows;
      this.fileName.set(file.name);
      this.preview.set(res.rows);
    } catch (e) {
      this.error.set(errorMessage(e));
    } finally {
      this.busy.set(false);
    }
  }

  clear() {
    this.preview.set([]);
    this.rows = [];
  }

  async importRows() {
    this.busy.set(true);
    this.error.set('');
    try {
      const r = await this.api.bulkImport(this.rows, this.fileName());
      this.router.navigate(['/admin/bulk', r.batchId]);
    } catch (e) {
      this.error.set(errorMessage(e));
    } finally {
      this.busy.set(false);
    }
  }
}
