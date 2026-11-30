import { Component, OnDestroy, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import QRCode from 'qrcode';
import { ApiService } from '../core/api.service';
import { Device } from '../core/models';
import { errorMessage, fmtDateTime, fmtDuration } from '../core/format';

interface Pairing { code: string; expiresAt: string; qr: string; name: string; done: Device | null; expired: boolean }

@Component({
  selector: 'app-devices',
  imports: [FormsModule],
  template: `
    <div class="row-between wrap">
      <h1>Devices</h1>
      <button class="btn primary" (click)="openPair()">+ Pair new device</button>
    </div>
    <p class="muted">Only these paired devices can scan visitor passes. Removing a device stops it from scanning immediately.</p>
    @if (error()) { <p class="error">{{ error() }}</p> }
    @if (msg()) { <p class="ok">{{ msg() }}</p> }

    <section class="card">
      <h2>Paired devices <span class="pill">{{ list().length }}</span></h2>
      @if (!list().length) {
        <p class="empty">No devices paired yet. Pair the phone or tablet used at each checkpoint.</p>
      } @else {
        <div class="table-wrap">
          <table class="tbl">
            <thead><tr><th>Device</th><th>Checkpoint</th><th>Assigned to</th><th>Paired</th><th>Last used</th><th class="num">Scans</th><th></th></tr></thead>
            <tbody>
              @for (d of list(); track d.id) {
                <tr>
                  <td data-l="Device"><strong>{{ d.name }}</strong>
                    @if (d.lockedUntil) { <span class="tag bad">PIN locked</span> }
                  </td>
                  <td data-l="Checkpoint">{{ d.checkpoint || '—' }}</td>
                  <td data-l="Assigned to">{{ d.assignedTo || '—' }}</td>
                  <td data-l="Paired">{{ fmtDateTime(d.pairedAt) }}<small class="sub">by {{ d.pairedBy.name }}</small></td>
                  <td data-l="Last used">{{ d.lastUsedAt ? fmtDateTime(d.lastUsedAt) : 'Never' }}</td>
                  <td data-l="Scans" class="num">{{ d.scanCount }}</td>
                  <td class="act">
                    @if (d.lockedUntil) { <button class="btn small ghost" (click)="unblock(d)">Unblock</button> }
                    <button class="btn small ghost" (click)="openEdit(d)">Edit</button>
                    <button class="btn small danger" (click)="remove(d)">Remove</button>
                  </td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      }
    </section>

    @if (form()) {
      <div class="modal-bg" (click)="closeForm()">
        <div class="modal" (click)="$event.stopPropagation()">
          <div class="row-between">
            <h2>{{ editing() ? 'Edit device' : pairing() ? 'Scan with the checkpoint device' : 'Pair new device' }}</h2>
            <button class="x" (click)="closeForm()" aria-label="Close">×</button>
          </div>

          @if (pairing(); as p) {
            @if (p.done) {
              <div class="banner good"><strong>Paired</strong><span>“{{ p.done.name }}” can now scan visitor passes.</span></div>
              <button class="btn primary block mt" (click)="closeForm()">Done</button>
            } @else if (p.expired || remainingMs() <= 0) {
              <div class="banner bad"><strong>Code expired</strong><span>Create a new pairing code.</span></div>
              <button class="btn primary block mt" (click)="pairing.set(null)">Start again</button>
            } @else {
              <ol class="steps">
                <li>On the checkpoint phone, open <strong>{{ origin }}</strong> (or scan this QR with its camera).</li>
                <li>Tap <strong>Scan pairing QR</strong>, or type the code below.</li>
              </ol>
              <img [src]="p.qr" alt="Pairing QR code" class="pair-qr" />
              <p class="pair-code">{{ p.code.slice(0, 4) }}-{{ p.code.slice(4) }}</p>
              <p class="muted center">Single use · expires in {{ remaining() }}</p>
              <p class="muted center small">Waiting for the device…</p>
            }
          } @else {
            <form (ngSubmit)="submitForm()">
              <label>Device name
                <input name="name" [(ngModel)]="fName" placeholder="e.g. Main Gate – Phone 1" maxlength="60" required />
              </label>
              <label>Checkpoint <span class="opt">optional</span>
                <input name="checkpoint" [(ngModel)]="fCheckpoint" placeholder="e.g. Main Gate" maxlength="60" />
              </label>
              <label>Assigned to <span class="opt">optional</span>
                <input name="assignedTo" [(ngModel)]="fAssigned" placeholder="Person using this device" maxlength="60" />
              </label>
              @if (formError()) { <p class="error">{{ formError() }}</p> }
              <button class="btn primary block" [disabled]="busy()">{{ editing() ? 'Save' : 'Create pairing code' }}</button>
            </form>
          }
        </div>
      </div>
    }
  `,
})
export class DevicesComponent implements OnDestroy {
  private api = inject(ApiService);
  fmtDateTime = fmtDateTime;
  origin = location.origin;

  list = signal<Device[]>([]);
  error = signal('');
  msg = signal('');
  form = signal(false);
  editing = signal<Device | null>(null);
  pairing = signal<Pairing | null>(null);
  formError = signal('');
  busy = signal(false);
  now = signal(Date.now());
  fName = '';
  fCheckpoint = '';
  fAssigned = '';

  private tick = setInterval(() => this.now.set(Date.now()), 1000);
  private poll?: ReturnType<typeof setInterval>;

  remainingMs = computed(() => {
    const p = this.pairing();
    return p ? new Date(p.expiresAt).getTime() - this.now() : 0;
  });
  remaining = computed(() => fmtDuration(this.remainingMs()));

  constructor() { this.load(); }

  load() {
    this.api.devices().then((l) => this.list.set(l)).catch((e) => this.error.set(errorMessage(e)));
  }

  openPair() {
    this.editing.set(null);
    this.pairing.set(null);
    this.fName = this.fCheckpoint = this.fAssigned = '';
    this.formError.set('');
    this.form.set(true);
  }

  openEdit(d: Device) {
    this.editing.set(d);
    this.pairing.set(null);
    this.fName = d.name;
    this.fCheckpoint = d.checkpoint;
    this.fAssigned = d.assignedTo;
    this.formError.set('');
    this.form.set(true);
  }

  closeForm() {
    clearInterval(this.poll);
    this.form.set(false);
    this.pairing.set(null);
    this.editing.set(null);
    this.load();
  }

  async submitForm() {
    this.formError.set('');
    this.busy.set(true);
    const data = { name: this.fName, checkpoint: this.fCheckpoint, assignedTo: this.fAssigned };
    try {
      const ed = this.editing();
      if (ed) {
        await this.api.updateDevice(ed.id, data);
        this.msg.set(`Device “${data.name}” updated.`);
        this.closeForm();
      } else {
        const r = await this.api.createPairing(data);
        const qr = await QRCode.toDataURL(`${location.origin}/pair?code=${r.code}`, { width: 320, margin: 1 });
        this.pairing.set({ ...r, qr, name: data.name, done: null, expired: false });
        clearInterval(this.poll);
        this.poll = setInterval(() => this.checkPairing(), 2500);
      }
    } catch (e) {
      this.formError.set(errorMessage(e));
    } finally {
      this.busy.set(false);
    }
  }

  private async checkPairing() {
    const p = this.pairing();
    if (!p) return clearInterval(this.poll);
    try {
      const s = await this.api.pairingStatus(p.code);
      if (s.used || s.expired) {
        clearInterval(this.poll);
        this.pairing.set({ ...p, done: s.device, expired: s.expired });
        if (s.used) this.load();
      }
    } catch {}
  }

  async remove(d: Device) {
    if (!confirm(`Remove “${d.name}”? It will no longer be able to scan passes.`)) return;
    try {
      await this.api.deleteDevice(d.id);
      this.msg.set(`Device “${d.name}” removed.`);
      this.load();
    } catch (e) { this.error.set(errorMessage(e)); }
  }

  async unblock(d: Device) {
    try {
      await this.api.unblockDevice(d.id);
      this.msg.set(`“${d.name}” can try the PIN again.`);
      this.load();
    } catch (e) { this.error.set(errorMessage(e)); }
  }

  ngOnDestroy() {
    clearInterval(this.tick);
    clearInterval(this.poll);
  }
}
