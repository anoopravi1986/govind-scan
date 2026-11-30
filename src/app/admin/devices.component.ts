import { Component, OnDestroy, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import QRCode from 'qrcode';
import { ApiService } from '../core/api.service';
import { Device, Gate } from '../core/models';
import { errorMessage, fmtDateTime, fmtDuration } from '../core/format';

interface Pairing { code: string; expiresAt: string; qr: string; name: string; done: Device | null; expired: boolean }

@Component({
  selector: 'app-devices',
  imports: [FormsModule],
  template: `
    <h1>Gates & devices</h1>
    @if (error()) { <p class="error">{{ error() }}</p> }
    @if (msg()) { <p class="ok">{{ msg() }}</p> }

    <!-- Gates -->
    <section class="card">
      <div class="row-between">
        <h2>Gates <span class="pill">{{ gates().length }}</span></h2>
        <button class="btn small ghost" (click)="openGate()">+ Add gate</button>
      </div>
      <p class="muted">A pass must be scanned once at each gate, in order (1, then 2, …).
        Gates with the same order number are alternatives for that step, e.g. two entrance gates both set to 1.</p>
      @if (!gates().length) {
        <p class="empty">No gates yet. Add your first gate, e.g. “Main Gate”, order 1.</p>
      } @else {
        <div class="table-wrap">
          <table class="tbl">
            <thead><tr><th class="num">Order</th><th>Gate</th><th class="num">Devices</th><th></th></tr></thead>
            <tbody>
              @for (g of gates(); track g.id) {
                <tr>
                  <td data-l="Order" class="num"><span class="order-badge">{{ g.order }}</span></td>
                  <td data-l="Gate"><strong>{{ g.name }}</strong></td>
                  <td data-l="Devices" class="num">{{ g.deviceCount ?? 0 }}</td>
                  <td class="act">
                    <button class="btn small ghost" (click)="openGate(g)">Edit</button>
                    <button class="btn small danger" (click)="removeGate(g)">Delete</button>
                  </td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      }
    </section>

    <!-- Devices -->
    <section class="card">
      <div class="row-between">
        <h2>Paired devices <span class="pill">{{ list().length }}</span></h2>
        <button class="btn small primary" (click)="openPair()" [disabled]="!gates().length">+ Pair new device</button>
      </div>
      <p class="muted">Only these devices can scan passes, each at its own gate. Removing a device stops it from scanning immediately.</p>
      @if (!list().length) {
        <p class="empty">{{ gates().length ? 'No devices paired yet. Pair the phone or tablet used at each gate.' : 'Add a gate first, then pair devices to it.' }}</p>
      } @else {
        <div class="table-wrap">
          <table class="tbl">
            <thead><tr><th>Device</th><th>Gate</th><th>Assigned to</th><th>Paired</th><th>Last used</th><th class="num">Scans</th><th></th></tr></thead>
            <tbody>
              @for (d of list(); track d.id) {
                <tr>
                  <td data-l="Device"><strong>{{ d.name }}</strong>
                    @if (d.lockedUntil) { <span class="tag bad">PIN locked</span> }
                  </td>
                  <td data-l="Gate">
                    @if (d.gate) { <span class="order-badge">{{ d.gate.order }}</span> {{ d.gate.name }} }
                    @else { <span class="tag bad">No gate</span> }
                  </td>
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

    <!-- Gate dialog -->
    @if (gateForm()) {
      <div class="modal-bg" (click)="gateForm.set(false)">
        <form class="modal" (click)="$event.stopPropagation()" (ngSubmit)="saveGate()">
          <div class="row-between">
            <h2>{{ editingGate() ? 'Edit gate' : 'Add gate' }}</h2>
            <button type="button" class="x" (click)="gateForm.set(false)" aria-label="Close">×</button>
          </div>
          <label>Gate name
            <input name="gname" [(ngModel)]="gName" placeholder="e.g. Main Gate" maxlength="60" required />
          </label>
          <label>Order
            <input name="gorder" type="number" min="1" max="99" step="1" inputmode="numeric" [(ngModel)]="gOrder" required />
            <small class="muted">1 is the first gate a visitor passes. Use the same number for alternative gates at the same step.</small>
          </label>
          @if (formError()) { <p class="error">{{ formError() }}</p> }
          <button class="btn primary block" [disabled]="busy()">Save gate</button>
        </form>
      </div>
    }

    <!-- Device pair / edit dialog -->
    @if (form()) {
      <div class="modal-bg" (click)="closeForm()">
        <div class="modal" (click)="$event.stopPropagation()">
          <div class="row-between">
            <h2>{{ editing() ? 'Edit device' : pairing() ? 'Scan with the gate device' : 'Pair new device' }}</h2>
            <button class="x" (click)="closeForm()" aria-label="Close">×</button>
          </div>

          @if (pairing(); as p) {
            @if (p.done) {
              <div class="banner good"><strong>Paired</strong><span>“{{ p.done.name }}” can now scan at {{ p.done.gate?.name }}.</span></div>
              <button class="btn primary block mt" (click)="closeForm()">Done</button>
            } @else if (p.expired || remainingMs() <= 0) {
              <div class="banner bad"><strong>Code expired</strong><span>Create a new pairing code.</span></div>
              <button class="btn primary block mt" (click)="pairing.set(null)">Start again</button>
            } @else {
              <ol class="steps">
                <li>On the gate phone, open <strong>{{ origin }}</strong> (or scan this QR with its camera).</li>
                <li>Tap <strong>Scan pairing QR</strong>, or type the code below.</li>
              </ol>
              <img [src]="p.qr" alt="Pairing QR code" class="pair-qr" />
              <p class="pair-code">{{ p.code.slice(0, 4) }}-{{ p.code.slice(4) }}</p>
              <p class="muted center">Single use · expires in {{ remaining() }}</p>
              <p class="muted center small">Waiting for the device…</p>
            }
          } @else {
            <form (ngSubmit)="submitForm()">
              <label>Gate
                <select name="gate" [(ngModel)]="fGate" required>
                  <option value="" disabled>Choose a gate…</option>
                  @for (g of gates(); track g.id) { <option [value]="g.id">{{ g.order }}. {{ g.name }}</option> }
                </select>
              </label>
              <label>Device name
                <input name="name" [(ngModel)]="fName" placeholder="e.g. Main Gate – Phone 1" maxlength="60" required />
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

  gates = signal<Gate[]>([]);
  list = signal<Device[]>([]);
  error = signal('');
  msg = signal('');
  form = signal(false);
  editing = signal<Device | null>(null);
  pairing = signal<Pairing | null>(null);
  gateForm = signal(false);
  editingGate = signal<Gate | null>(null);
  formError = signal('');
  busy = signal(false);
  now = signal(Date.now());
  fName = '';
  fGate = '';
  fAssigned = '';
  gName = '';
  gOrder: number | null = null;

  private tick = setInterval(() => this.now.set(Date.now()), 1000);
  private poll?: ReturnType<typeof setInterval>;

  remainingMs = computed(() => {
    const p = this.pairing();
    return p ? new Date(p.expiresAt).getTime() - this.now() : 0;
  });
  remaining = computed(() => fmtDuration(this.remainingMs()));

  constructor() { this.load(); }

  load() {
    Promise.all([this.api.gates(), this.api.devices()])
      .then(([g, d]) => { this.gates.set(g); this.list.set(d); })
      .catch((e) => this.error.set(errorMessage(e)));
  }

  /* ---- gates ---- */
  openGate(g?: Gate) {
    this.editingGate.set(g ?? null);
    this.gName = g?.name ?? '';
    const max = Math.max(0, ...this.gates().map((x) => x.order));
    this.gOrder = g?.order ?? max + 1;
    this.formError.set('');
    this.gateForm.set(true);
  }

  async saveGate() {
    this.formError.set('');
    this.busy.set(true);
    try {
      const data = { name: this.gName, order: Number(this.gOrder) };
      const g = this.editingGate();
      if (g) await this.api.updateGate(g.id, data); else await this.api.createGate(data);
      this.msg.set(`Gate “${data.name}” saved.`);
      this.gateForm.set(false);
      this.load();
    } catch (e) {
      this.formError.set(errorMessage(e));
    } finally {
      this.busy.set(false);
    }
  }

  async removeGate(g: Gate) {
    if (!confirm(`Delete gate “${g.name}”?`)) return;
    this.error.set('');
    try {
      await this.api.deleteGate(g.id);
      this.msg.set(`Gate “${g.name}” deleted.`);
      this.load();
    } catch (e) { this.error.set(errorMessage(e)); }
  }

  /* ---- devices ---- */
  openPair() {
    this.editing.set(null);
    this.pairing.set(null);
    this.fName = this.fAssigned = '';
    this.fGate = this.gates().length === 1 ? this.gates()[0].id : '';
    this.formError.set('');
    this.form.set(true);
  }

  openEdit(d: Device) {
    this.editing.set(d);
    this.pairing.set(null);
    this.fName = d.name;
    this.fGate = d.gate?.id ?? '';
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
    if (!this.fGate) { this.formError.set('Choose the gate this device will scan at.'); return; }
    this.busy.set(true);
    const data = { name: this.fName, gateId: this.fGate, assignedTo: this.fAssigned };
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
