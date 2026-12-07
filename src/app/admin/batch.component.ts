import { Component, OnDestroy, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { ApiService } from '../core/api.service';
import { BatchDetail, BatchItem, SendInfo } from '../core/models';
import { errorMessage, fmtDate, fmtDateTime } from '../core/format';
import { SenderService, whatsappLink } from '../core/sender.service';

type AutoState = 'idle' | 'running' | 'stopping';

@Component({
  selector: 'app-batch',
  imports: [RouterLink],
  template: `
    <div class="row-between wrap">
      <h1>Send passes on WhatsApp</h1>
      <a routerLink="/admin/bulk" class="btn ghost">← Bulk upload</a>
    </div>
    @if (error()) { <p class="error">{{ error() }}</p> }

    @if (detail(); as d) {
      <p class="muted">{{ d.batch.fileName }} · uploaded {{ fmtDateTime(d.batch.createdAt) }} by {{ d.batch.createdBy.name }}
        · {{ d.batch.imported }} imported{{ d.batch.skipped ? ', ' + d.batch.skipped + ' skipped' : '' }}</p>

      <section class="card">
        <div class="stat-row">
          <div><strong>{{ count('pending') }}</strong><span>to send</span></div>
          <div><strong>{{ count('sent') }}</strong><span>sent</span></div>
          <div><strong>{{ count('failed') }}</strong><span>failed</span></div>
          <div><strong>{{ noPhone() }}</strong><span>no mobile</span></div>
        </div>

        <h3>Auto-send (Chrome extension)</h3>
        @if (!sender.installed()) {
          <div class="note">
            The <strong>Guest Pass WhatsApp Sender</strong> extension is not detected in this browser.
            <ol class="steps">
              <li><a href="/guestpass-sender.zip" download>Download the extension</a> and unzip it.</li>
              <li>In Chrome open <code>chrome://extensions</code>, turn on <strong>Developer mode</strong>, click <strong>Load unpacked</strong> and choose the unzipped folder.</li>
              <li>Open <a href="https://web.whatsapp.com" target="_blank" rel="noopener">web.whatsapp.com</a> and log in with the sending number.</li>
              <li>Reload this page.</li>
            </ol>
          </div>
        } @else {
          <p class="muted">Sends one message at a time through your WhatsApp Web, waiting
            {{ d.sending.delayMin }}–{{ d.sending.delayMax }} seconds (random) between messages.
            Daily limit: {{ d.sending.dailyLimit ? d.sending.sentToday + ' of ' + d.sending.dailyLimit + ' used today' : 'none' }}.
            Pauses after {{ d.sending.stopAfterFailures }} failures in a row. Keep this tab and the WhatsApp window open while it runs.</p>
          <div class="auto-row">
            @if (auto() === 'idle') {
              <button class="btn primary" (click)="startAuto()" [disabled]="!count('pending')">Auto-send {{ count('pending') }} pending</button>
            } @else {
              <button class="btn ghost" (click)="stopAuto()" [disabled]="auto() === 'stopping'">{{ auto() === 'stopping' ? 'Stopping after this one…' : 'Pause' }}</button>
            }
            @if (status()) { <span class="auto-status">{{ status() }}</span> }
          </div>
          @if (auto() !== 'idle') {
            <div class="progress"><div [style.width.%]="progress()"></div></div>
          }
        }
        @if (autoMsg()) { <p [class]="autoMsgOk() ? 'ok' : 'error'">{{ autoMsg() }}</p> }

        <h3>Message preview</h3>
        <pre class="msg-preview">{{ d.items[0]?.message }}</pre>
        <p class="muted small">Change the wording in Settings → WhatsApp sending.</p>
      </section>

      <section class="card">
        <div class="row-between wrap">
          <h2>Visitors</h2>
          @if (count('failed')) { <button class="btn small ghost" (click)="retryFailed()" [disabled]="auto() !== 'idle'">Move failed back to “to send”</button> }
        </div>
        <div class="table-wrap">
          <table class="tbl">
            <thead><tr><th>Name</th><th>Mobile</th><th>Date</th><th class="num">Guests</th><th>WhatsApp</th><th></th></tr></thead>
            <tbody>
              @for (v of d.items; track v.id) {
                <tr [class.current]="current() === v.id">
                  <td data-l="Name"><strong>{{ v.name }}</strong></td>
                  <td data-l="Mobile">{{ v.phone ? '+' + v.phone : '—' }}</td>
                  <td data-l="Date">{{ fmtDate(v.date) }}</td>
                  <td data-l="Guests" class="num">{{ v.guests }}</td>
                  <td data-l="WhatsApp">
                    @switch (v.send?.status) {
                      @case ('sent') { <span class="tag ok">Sent</span><small class="sub">{{ v.send?.method === 'auto' ? 'auto' : 'manual' }} · {{ fmtDateTime(v.send?.at || '') }}</small> }
                      @case ('failed') { <span class="tag bad">Failed</span><small class="sub">{{ v.send?.error }}</small> }
                      @case ('pending') { @if (current() === v.id) { <span class="tag warn">Sending…</span> } @else { <span class="tag">To send</span> } }
                      @default { <span class="muted">No mobile</span> }
                    }
                  </td>
                  <td class="act">
                    @if (v.phone && auto() === 'idle') {
                      <button class="btn small ghost" (click)="openManual(v)">{{ v.send?.status === 'sent' ? 'Send again' : 'Send' }}</button>
                      @if (v.send?.status === 'pending') { <button class="btn small ghost" (click)="mark(v, 'failed')">Failed</button> }
                      @if (v.send?.status !== 'pending') { <button class="btn small ghost" (click)="mark(v, 'pending')">Reset</button> }
                    }
                  </td>
                </tr>
              }
            </tbody>
          </table>
        </div>
        <p class="muted small mt">“Send” opens the chat in WhatsApp with the message typed in. Press Enter there, and it is marked as sent here.</p>
      </section>
    } @else if (!error()) {
      <p class="muted">Loading…</p>
    }
  `,
})
export class BatchComponent implements OnDestroy {
  private api = inject(ApiService);
  sender = inject(SenderService);
  fmtDate = fmtDate;
  fmtDateTime = fmtDateTime;

  private id = inject(ActivatedRoute).snapshot.paramMap.get('id') || '';
  detail = signal<BatchDetail | null>(null);
  error = signal('');
  auto = signal<AutoState>('idle');
  current = signal<string | null>(null);
  status = signal('');
  autoMsg = signal('');
  autoMsgOk = signal(false);
  private runTotal = 0;
  private runDone = signal(0);
  private destroyed = false;

  progress = computed(() => (this.runTotal ? Math.round((this.runDone() / this.runTotal) * 100) : 0));
  noPhone = computed(() => this.detail()?.items.filter((v) => !v.phone).length ?? 0);

  // Leaving mid-send could lose the "sent" mark for a message that went out; ask first.
  private beforeUnload = (e: BeforeUnloadEvent) => {
    if (this.auto() !== 'idle') { e.preventDefault(); e.returnValue = ''; }
  };

  constructor() {
    this.load();
    window.addEventListener('beforeunload', this.beforeUnload);
  }

  count(st: SendInfo['status']) {
    return this.detail()?.items.filter((v) => v.send?.status === st).length ?? 0;
  }

  async load() {
    try {
      this.detail.set(await this.api.batch(this.id));
    } catch (e) {
      this.error.set(errorMessage(e));
    }
  }

  private setSend(id: string, send: SendInfo) {
    const d = this.detail();
    if (!d) return;
    this.detail.set({ ...d, items: d.items.map((v) => (v.id === id ? { ...v, send } : v)) });
  }

  /* ---- manual ---- */
  async openManual(v: BatchItem) {
    window.open(whatsappLink(v.phone, v.message), 'gp-whatsapp');
    try {
      const r = await this.api.setSend(v.id, 'sent', 'manual');
      this.setSend(v.id, r.send);
    } catch (e) { this.error.set(errorMessage(e)); }
  }

  async mark(v: BatchItem, st: SendInfo['status']) {
    try {
      const r = await this.api.setSend(v.id, st, 'manual', st === 'failed' ? 'Marked as failed' : undefined);
      this.setSend(v.id, r.send);
    } catch (e) { this.error.set(errorMessage(e)); }
  }

  async retryFailed() {
    for (const v of this.detail()?.items.filter((x) => x.send?.status === 'failed') ?? []) await this.mark(v, 'pending');
  }

  /* ---- auto ---- */
  stopAuto() {
    if (this.auto() === 'running') this.auto.set('stopping');
  }

  private async wait(seconds: number) {
    const end = Date.now() + seconds * 1000;
    while (Date.now() < end) {
      if (this.auto() !== 'running' || this.destroyed) return;
      this.status.set(`Next message in ${Math.ceil((end - Date.now()) / 1000)}s`);
      await new Promise((r) => setTimeout(r, 250));
    }
  }

  async startAuto() {
    const d0 = this.detail();
    if (!d0) return;
    if (!(await this.sender.detect())) {
      this.autoMsgOk.set(false);
      this.autoMsg.set('The extension is not responding. Reload this page and try again.');
      return;
    }
    const s = d0.sending;
    this.auto.set('running');
    this.autoMsg.set('');
    this.runDone.set(0);
    this.runTotal = this.count('pending');
    let fails = 0;
    let sentToday = s.sentToday;
    let stopReason = '';

    while (this.auto() === 'running' && !this.destroyed) {
      const next = this.detail()!.items.find((v) => v.phone && v.send?.status === 'pending');
      if (!next) break;
      if (s.dailyLimit && sentToday >= s.dailyLimit) {
        stopReason = `Daily limit of ${s.dailyLimit} auto-sent messages reached. Continue tomorrow, or raise the limit in Settings.`;
        break;
      }
      this.current.set(next.id);
      this.status.set(`Sending to ${next.name} (+${next.phone})…`);
      const res = await this.sender.sendOne(next.phone, next.message);
      if (res.fatal) {
        stopReason = res.error || 'The extension stopped.';
        break;
      }
      try {
        const r = await this.api.setSend(next.id, res.ok ? 'sent' : 'failed', 'auto', res.ok ? undefined : res.error);
        this.setSend(next.id, r.send);
      } catch (e) {
        stopReason = 'Could not save the result: ' + errorMessage(e);
        break;
      }
      this.runDone.update((n) => n + 1);
      if (res.ok) {
        sentToday++;
        fails = 0;
      } else if (++fails >= s.stopAfterFailures) {
        stopReason = `Paused after ${fails} failures in a row (last: ${res.error}). Check WhatsApp Web, then continue.`;
        break;
      }
      if (this.auto() !== 'running') break;
      if (this.detail()!.items.some((v) => v.phone && v.send?.status === 'pending')) {
        const delay = s.delayMin + Math.random() * (s.delayMax - s.delayMin);
        await this.wait(Math.round(delay));
      }
    }

    this.current.set(null);
    this.status.set('');
    this.detail.update((d) => (d ? { ...d, sending: { ...d.sending, sentToday } } : d));
    if (stopReason) {
      this.autoMsgOk.set(false);
      this.autoMsg.set(stopReason);
    } else if (this.auto() === 'stopping') {
      this.autoMsgOk.set(true);
      this.autoMsg.set('Paused. Click Auto-send to continue.');
    } else {
      this.autoMsgOk.set(true);
      this.autoMsg.set('Done. All pending messages were processed.');
    }
    this.auto.set('idle');
  }

  ngOnDestroy() {
    this.destroyed = true;
    window.removeEventListener('beforeunload', this.beforeUnload);
  }
}
