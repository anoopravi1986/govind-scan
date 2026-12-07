import { Component, OnDestroy, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { DeviceService } from '../core/device.service';
import { renderPassCard } from '../core/pass-card';
import { Location } from '@angular/common';
import { ApiService } from '../core/api.service';
import { PassStep, PassView } from '../core/models';
import { errorMessage, fmtDate, fmtDateTime, fmtDuration, fmtTime } from '../core/format';



@Component({
  selector: 'app-pass',
  imports: [RouterLink],
  template: `
    <main class="front">
      @if (publicView()) {
        @if (card(); as c) {
          <section class="card center public-pass">
            <h1>Your visitor pass</h1>
            <p class="muted">Show this QR code at each gate, in order.</p>
            @if (cardImg()) { <img [src]="cardImg()" alt="Visitor pass QR code" class="pass-img big" /> }
            <div class="pass-actions">
              <button class="btn primary" (click)="saveCard()" [disabled]="!cardImg()">Save image</button>
            </div>
            <p class="muted small">Tip: save the image or keep this link handy. Brightness up at the gate helps the scan.</p>
          </section>
        } @else if (cardError()) {
          <div class="banner bad"><strong>Invalid link</strong><span>{{ cardError() }}</span></div>
        } @else {
          <div class="card center"><p class="muted">Loading your pass…</p></div>
        }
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
              <span>{{ p.validityHours ? 'Time remaining for the next gates' : 'Valid until end of the visit day' }}</span>
              <strong>{{ remaining() }}</strong>
            </div>
          }

          <h3>Gates ({{ doneCount() }} of {{ p.steps.length }})</h3>
          <table class="tbl scans">
            <thead><tr><th>#</th><th>Gate</th><th>Status</th><th>Time</th></tr></thead>
            <tbody>
              @for (st of p.steps; track st.order) {
                <tr [class.latest]="isLatest(st)" [class.pending]="!st.scan" [class.here]="p.here?.order === st.order">
                  <td>{{ st.step }}</td>
                  <td class="who-cell">{{ st.scan?.gate || st.gates.join(' / ') }}
                    @if (st.scan) { <small>{{ [st.scan.device, st.scan.by].filter(truthy).join(' · ') }}</small> }
                    @else if (p.here?.order === st.order) { <small>This gate</small> }
                  </td>
                  <td>@if (st.scan) { <span class="tag ok">Done</span> } @else { <span class="tag">Pending</span> }</td>
                  <td>{{ st.scan ? fmtTime(st.scan.at, p.timezone) : '—' }}</td>
                </tr>
              } @empty {
                <tr><td colspan="4" class="muted">No gates are set up yet.</td></tr>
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
  card = signal<{ id: string; name: string; guests: number; date: string } | null>(null);
  cardImg = signal('');
  cardError = signal('');
  private cardBlob: Blob | null = null;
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

  truthy = (x: unknown) => !!x;
  doneCount = computed(() => this.pass()?.steps.filter((st) => st.scan).length ?? 0);
  isLatest(st: PassStep) {
    const p = this.pass();
    return !!p && p.result === 'recorded' && !!st.scan && st.scan.n === p.scans.length;
  }

  remaining = computed(() => {
    const p = this.pass();
    if (!p) return '';
    return fmtDuration(new Date(p.windowEnd).getTime() - (this.now() + this.skew));
  });

  banner = computed(() => {
    const p = this.pass()!;
    const here = p.here?.name ?? 'this gate';
    if (p.result === 'recorded') return { cls: 'banner good', title: `Entry allowed at ${here}`, text: `Gate ${this.doneCount()} of ${p.steps.length} done.` };
    if (p.result === 'duplicate') return { cls: 'banner warn', title: 'Already scanned here', text: p.message ?? '' };
    if (p.result === 'rejected' && p.reason === 'wrong_gate') return { cls: 'banner bad', title: 'Entry denied: wrong gate', text: p.message ?? '' };
    if (p.result === 'rejected' && p.reason === 'already_passed') return { cls: 'banner bad', title: 'Entry denied: already used here', text: p.message ?? '' };
    const byState: Record<string, { cls: string; title: string; text: string }> = {
      completed: { cls: 'banner bad', title: 'All gates done', text: 'This pass has already been scanned at every gate.' },
      expired: { cls: 'banner bad', title: 'Pass expired', text: 'The time allowed for this pass is over.' },
      not_yet: { cls: 'banner warn', title: 'Not valid yet', text: `This pass is for ${fmtDate(p.visit.date)}.` },
      active: { cls: 'banner info', title: 'Valid pass', text: p.nextGates.length ? `Next gate: ${p.nextGates.join(' or ')}.` : 'Showing the latest scan details.' },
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
      this.showPublic();
      return;
    }
    this.load(viewOnly);
  }

  /** Not a gate device: show the visitor their own QR card. Nothing is recorded. */
  private async showPublic() {
    this.publicView.set(true);
    this.loading.set(false);
    try {
      const c = await this.api.publicPass(this.token);
      this.card.set(c);
      const r = await renderPassCard(c);
      this.cardBlob = r.blob;
      this.cardImg.set(r.dataUrl);
    } catch (e) {
      this.cardError.set(errorMessage(e));
    }
  }

  saveCard() {
    const c = this.card();
    if (!this.cardBlob || !c) return;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(this.cardBlob);
    a.download = `visitor-pass-${c.name.replace(/[^\w-]+/g, '_')}-${c.date}.png`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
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
        this.showPublic();
      } else if (code === 'pin_required' || code === 'pin_locked_out' || code === 'device_no_gate') {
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
