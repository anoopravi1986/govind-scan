import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../core/api.service';
import { errorMessage } from '../core/format';

@Component({
  selector: 'app-settings',
  imports: [FormsModule],
  template: `
    <h1>Settings</h1>
    <form class="card" (ngSubmit)="save()">
      <h2>QR code rules</h2>
      <p class="muted">These apply to every visitor pass. Leave a field blank for no limit.</p>

      <label>Number of scans allowed per QR code
        <input name="maxScans" type="number" min="1" step="1" inputmode="numeric" [(ngModel)]="maxScans" placeholder="No limit" />
      </label>

      <label>Validity after first scan (hours)
        <input name="hours" type="number" min="0.1" step="0.1" inputmode="decimal" [(ngModel)]="validityHours" placeholder="No limit" />
        <small class="muted">The clock starts at the first scan. With no limit, the pass works until the end of the visit date.</small>
      </label>

      <label>Timezone
        <input name="tz" list="tzlist" [(ngModel)]="timezone" />
        <datalist id="tzlist">
          @for (z of zones; track z) { <option [value]="z"></option> }
        </datalist>
        <small class="muted">Decides when “today” starts and ends.</small>
      </label>

      <h2 class="mt">Checkpoint PIN</h2>
      <p class="muted">Only paired devices can scan. With the PIN on, staff must also enter the PIN on the device before scanning.
        It stays unlocked until 30 minutes pass without a scan, or until they tap Lock.</p>
      <label class="switch">
        <input type="checkbox" name="pinEnabled" [(ngModel)]="pinEnabled" />
        <span>Require checkpoint PIN on scanning devices</span>
      </label>
      <label>{{ pinSet() ? 'Change PIN' : 'Set PIN' }} <span class="opt">4–8 digits{{ pinSet() ? ', leave blank to keep the current PIN' : '' }}</span>
        <input name="pin" type="password" inputmode="numeric" autocomplete="new-password" maxlength="8" [(ngModel)]="pin"
               [placeholder]="pinSet() ? '••••  (PIN is set)' : 'e.g. 4826'" />
        <small class="muted">Changing the PIN locks every device until the new PIN is entered.</small>
      </label>

      @if (error()) { <p class="error">{{ error() }}</p> }
      @if (saved()) { <p class="ok">Saved.</p> }
      <button class="btn primary" [disabled]="busy()">Save settings</button>
    </form>

    <form class="card" (ngSubmit)="changePw()">
      <h2>Change my password</h2>
      <div class="grid2">
        <label>Current password <input name="cur" type="password" [(ngModel)]="curPw" autocomplete="current-password" /></label>
        <label>New password <input name="new" type="password" [(ngModel)]="newPw" autocomplete="new-password" /></label>
      </div>
      @if (pwMsg()) { <p [class]="pwOk() ? 'ok' : 'error'">{{ pwMsg() }}</p> }
      <button class="btn ghost">Update password</button>
    </form>
  `,
})
export class SettingsComponent {
  private api = inject(ApiService);
  maxScans = signal<number | null>(null);
  validityHours = signal<number | null>(null);
  timezone = signal('Asia/Kolkata');
  pinEnabled = signal(false);
  pinSet = signal(false);
  pin = signal('');
  zones: string[] = (Intl as any).supportedValuesOf?.('timeZone') ?? ['Asia/Kolkata', 'Asia/Kuwait', 'UTC'];
  error = signal('');
  saved = signal(false);
  busy = signal(false);
  curPw = '';
  newPw = '';
  pwMsg = signal('');
  pwOk = signal(false);

  constructor() {
    this.api.settings().then((s) => {
      this.maxScans.set(s.maxScans);
      this.validityHours.set(s.validityHours);
      this.timezone.set(s.timezone);
      this.pinEnabled.set(s.pinEnabled);
      this.pinSet.set(s.pinSet);
    }).catch((e) => this.error.set(errorMessage(e)));
  }

  async save() {
    this.error.set('');
    this.saved.set(false);
    this.busy.set(true);
    try {
      const blank = (x: any) => (x === '' || x === undefined ? null : x);
      const r = await this.api.saveSettings({
        maxScans: blank(this.maxScans()), validityHours: blank(this.validityHours()), timezone: this.timezone(),
        pinEnabled: this.pinEnabled(), pin: this.pin() || undefined,
      });
      this.pinSet.set(r.pinSet);
      this.pin.set('');
      this.saved.set(true);
    } catch (e) {
      this.error.set(errorMessage(e));
    } finally {
      this.busy.set(false);
    }
  }

  async changePw() {
    this.pwMsg.set('');
    try {
      await this.api.changeOwnPassword(this.curPw, this.newPw);
      this.pwOk.set(true);
      this.pwMsg.set('Password updated.');
      this.curPw = this.newPw = '';
    } catch (e) {
      this.pwOk.set(false);
      this.pwMsg.set(errorMessage(e));
    }
  }
}
