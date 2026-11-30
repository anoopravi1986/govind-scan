import { Component, OnDestroy, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { DeviceService } from '../core/device.service';
import { Location } from '@angular/common';
import { ApiService } from '../core/api.service';
import { PassView } from '../core/models';
import { errorMessage, fmtDate, fmtDateTime, fmtDuration, fmtTime } from '../core/format';

interface Row { n: number; done: boolean; at?: string; latest: boolean; where?: string; by?: string }

@Component({
  selector: 'app-pass',
  imports: [RouterLink],
  template: `
    <main class="front">
      @if (publicView()) {
        <section class="card center public-pass">
          <svg viewBox="0 0 24 24" width="56" height="56" aria-hidden="true"><path fill="currentColor" d="M3 3h6v6H3V3Zm2 2v2h2V5H5Zm10-2h6v6h-6V3Zm2 2v2h2V5h-2ZM3 15h6v6H3v-6Zm2 2v2h2v-2H5Zm8-4h2v2h-2v-2Zm2 2h2v2h-2v-2Zm2-2h2v2h-2v-2Zm0 4h4v2h-2v2h-2v-4Zm-4 2h2v2h-2v-2Zm0-6h2v2h-2v-2Z"/></svg>
          <h1>Visitor pass</h1>
          <p class="muted">Please show this QR code at the entrance and at each checkpoint. Only authorized checkpoint devices can scan it.</p>
        </section>
      } @else if (loading()) {
        <div class="card center"><p class="muted">Checking pass…</p></div>
      } @else if (error()) {
        <div class="banner bad"><strong>Invalid pass</strong><span>{{ error() }}</span></div>
        <a routerLink="/" class="btn primary big block">Scan another code</a>
      } @else if (pass(); as p) {
        <div class="banner" [class]="banner().cls">
          <strong>{{ banner().title }}</strong>
          <span>{{ banner().text }}</span>
        </div>

        <section class="card">
          <dl class="details">
            <div><dt>Visitor</dt><dd>{{ p.visit.name }}</dd></div>
            <div><dt>Guests</dt><dd>{{ p.visit.guests }}</dd></div>
            <div><dt>Visit date</dt><dd>{{ fmtDate(p.visit.date) }}</dd></div>
            <div><dt>Scanned at</dt><dd>{{ lastScan() ? fmtDateTime(lastScan()!, p.timezone) : '—' }}</dd></div>
          </dl>

          @if (p.state === 'active') {
            <div class="countdown">
              <span>{{ p.validityHours ? 'Time remaining for other checkpoints' : 'Valid until end of the visit day' }}</span>
              <strong>{{ remaining() }}</strong>
            </div>
          }

          <h3>Scans {{ p.maxScans ? '(' + p.scans.length + ' of ' + p.maxScans + ')' : '(' + p.scans.length + ')' }}</h3>
          <table class="tbl scans">
            <thead><tr><th>Scan</th><th>Status</th><th>Time</th><th>Checkpoint</th></tr></thead>
            <tbody>
              @for (r of rows(); track r.n) {
                <tr [class.latest]="r.latest" [class.pending]="!r.done">
                  <td>Scan {{ r.n }}</td>
                  <td>@if (r.done) { <span class="tag ok">Done</span> } @else { <span class="tag">Pending</span> }</td>
                  <td>{{ r.at ? fmtTime(r.at, p.timezone) : '—' }}</td>
                  <td class="who-cell">@if (r.done) { {{ r.where }}@if (r.by) {<small>{{ r.by }}</small>} } @else { — }</td>
                </tr>
              } @empty {
                <tr><td colspan="4" class="muted">No scans yet.</td></tr>
              }
            </tbody>
          </table>
        </section>

        <a routerLink="/" class="btn primary big block">Scan next visitor</a>
      }
    </main>
  `,
})
export class PassComponent implements OnDestroy {
  private api = inject(ApiService);
  private route = inject(ActivatedRoute);
  private location = inject(Location);
  private router = inject(Router);
  private dev = inject(DeviceService);
  publicView = signal(false);
  fmtDate = fmtDate;
  fmtDateTime = fmtDateTime;
  fmtTime = fmtTime;

  loading = signal(true);
  error = signal('');
  pass = signal<PassView | null>(null);
  now = signal(Date.now());
  private skew = 0; // server clock - device clock
  private tick = setInterval(() => this.now.set(Date.now()), 1000);
  private poll?: ReturnType<typeof setInterval>;
  private token = '';

  lastScan = computed(() => {
    const s = this.pass()?.scans ?? [];
    return s.length ? s[s.length - 1].at : null;
  });

  rows = computed<Row[]>(() => {
    const p = this.pass();
    if (!p) return [];
    const total = p.maxScans ? Math.max(p.maxScans, p.scans.length) : p.scans.length;
    const latestN = p.result === 'recorded' ? p.scans.length : -1;
    return Array.from({ length: total }, (_, i) => {
      const s = p.scans[i];
      return {
        n: i + 1, done: !!s, at: s?.at, latest: i + 1 === latestN,
        where: s ? s.checkpoint || s.device || '—' : undefined,
        by: s ? [s.checkpoint ? s.device : null, s.by].filter(Boolean).join(' · ') || undefined : undefined,
      };
    });
  });

  remaining = computed(() => {
    const p = this.pass();
    if (!p) return '';
    return fmtDuration(new Date(p.windowEnd).getTime() - (this.now() + this.skew));
  });

  banner = computed(() => {
    const p = this.pass()!;
    const n = p.scans.length;
    if (p.result === 'recorded') return { cls: 'banner good', title: `Scan ${n} recorded`, text: 'Entry allowed.' };
    if (p.result === 'duplicate') return { cls: 'banner good', title: 'Already scanned', text: 'This pass was scanned a moment ago. Entry allowed.' };
    const byState: Record<string, { cls: string; title: string; text: string }> = {
      completed: { cls: 'banner bad', title: 'All scans used', text: `This pass has used all ${p.maxScans} scans.` },
      expired: { cls: 'banner bad', title: 'Pass expired', text: 'The time allowed for this pass is over.' },
      not_yet: { cls: 'banner warn', title: 'Not valid yet', text: `This pass is for ${fmtDate(p.visit.date)}.` },
      active: { cls: 'banner info', title: 'Valid pass', text: 'Showing the latest scan details.' },
    };
    const b = byState[p.state];
    if (p.result === 'rejected') return { ...b, title: `Entry denied: ${b.title.toLowerCase()}` };
    return b;
  });

  constructor() {
    this.token = this.route.snapshot.paramMap.get('token') || '';
    const viewOnly = this.route.snapshot.queryParamMap.get('view') === '1';
    // Not a paired checkpoint device: show a neutral page, record nothing.
    if (!this.dev.hasToken) {
      this.publicView.set(true);
      this.loading.set(false);
      return;
    }
    this.load(viewOnly);
  }

  private set(p: PassView) {
    this.skew = new Date(p.serverNow).getTime() - Date.now();
    this.pass.set(p);
  }

  private async load(viewOnly: boolean) {
    try {
      const p = viewOnly ? await this.api.viewPass(this.token) : await this.api.scan(this.token);
      this.set(p);
      // A page refresh should not count as another scan.
      if (!viewOnly) this.location.replaceState(`/v/${this.token}`, 'view=1');
      // Keep the table live (e.g. while the pass is scanned at another checkpoint).
      this.poll = setInterval(() => this.refresh(), 15000);
    } catch (e: any) {
      const code = e?.error?.code;
      if (code === 'device_unpaired') {
        this.dev.forget();
        this.publicView.set(true);
      } else if (code === 'pin_required' || code === 'pin_locked_out') {
        this.router.navigate(['/'], { queryParams: { next: `/v/${this.token}` }, replaceUrl: true });
        return;
      } else {
        this.error.set(errorMessage(e));
      }
    } finally {
      this.loading.set(false);
    }
  }

  private async refresh() {
    try {
      const p = await this.api.viewPass(this.token);
      const prev = this.pass();
      this.set({ ...p, result: prev && prev.scans.length === p.scans.length ? prev.result : 'viewed' });
    } catch (e: any) {
      if (e?.error?.code) clearInterval(this.poll); // device locked/removed: stop polling
    }
  }

  ngOnDestroy() {
    clearInterval(this.tick);
    clearInterval(this.poll);
  }
}
