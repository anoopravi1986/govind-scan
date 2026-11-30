import { Component, ElementRef, OnDestroy, computed, inject, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import QrScanner from 'qr-scanner';
import { DeviceService, pairCodeFrom } from '../core/device.service';
import { errorMessage, fmtDateTime } from '../core/format';

/** Extracts the pass id from a scanned QR (".../v/<id>" URL or bare id). */
export function passIdFrom(text: string): string | null {
  const t = text.trim();
  try {
    const u = new URL(t);
    const m = u.pathname.match(/\/v\/([A-Za-z0-9_-]{10,64})\/?$/);
    return m ? m[1] : null;
  } catch {
    return /^[A-Za-z0-9_-]{16,64}$/.test(t) ? t : null;
  }
}

@Component({
  selector: 'app-scan-home',
  imports: [RouterLink, FormsModule],
  template: `
    <main class="front">
      <header class="front-head">
        <h1>Visitor check-in</h1>
        @if (dev.mode() === 'ready' || dev.mode() === 'locked') {
          <div class="device-badge">
            <span class="dot" [class.on]="dev.mode() === 'ready'"></span>
            <div>
              <strong>{{ d()?.name }}</strong>
              <small>{{ deviceLine() }}</small>
            </div>
            @if (dev.mode() === 'ready' && dev.status()?.pinRequired) {
              <button class="btn small ghost" (click)="lock()">Lock</button>
            }
          </div>
        }
      </header>

      @switch (dev.mode()) {
        @case ('loading') { <div class="card center"><p class="muted">Checking this device…</p></div> }

        @case ('error') {
          <p class="error">{{ dev.loadError() }}</p>
          <button class="btn primary block" (click)="dev.refresh()">Try again</button>
        }

        @case ('unpaired') {
          <section class="card">
            <h2>This device is not authorized</h2>
            <p class="muted">Only paired checkpoint devices can scan visitor passes. Ask an admin to open
              <strong>Devices → Pair new device</strong>, then scan the pairing QR or type the code here.</p>
            <form class="pair-form" (ngSubmit)="pairWithCode()">
              <input name="code" [(ngModel)]="code" placeholder="Pairing code, e.g. ABCD-2345" autocapitalize="characters" autocomplete="off" />
              <button class="btn primary" [disabled]="busy()">Pair</button>
            </form>
          </section>
        }

        @case ('locked') {
          <form class="card pin-card" (ngSubmit)="unlock()">
            <h2>Enter checkpoint PIN</h2>
            <p class="muted">Scanning is locked on this device.</p>
            <input name="pin" type="password" inputmode="numeric" autocomplete="off" maxlength="8"
                   class="pin-input" [(ngModel)]="pin" placeholder="••••" autofocus />
            <button class="btn primary big block" [disabled]="busy() || !pin">Unlock</button>
          </form>
        }

        @case ('no_gate') {
          <div class="banner warn">
            <strong>No gate assigned</strong>
            <span>“{{ d()?.name }}” is paired but not assigned to a gate. Ask an admin to assign it on the Devices page.</span>
          </div>
          <button class="btn ghost block" (click)="dev.refresh()">Check again</button>
        }

        @case ('locked_out') {
          <div class="banner bad">
            <strong>Device locked</strong>
            <span>Too many wrong PIN attempts. Try again after {{ lockedUntilText() }}, or ask an admin to unblock it.</span>
          </div>
          <button class="btn ghost block" (click)="dev.refresh()">Check again</button>
        }
      }

      @if (dev.mode() === 'ready' || dev.mode() === 'unpaired') {
        <div class="scanner" [class.on]="scanning()" [hidden]="dev.mode() === 'unpaired' && !scanning()">
          <video #video playsinline muted></video>
          @if (!scanning()) {
            <div class="scanner-idle">
              <svg viewBox="0 0 24 24" width="64" height="64" aria-hidden="true"><path fill="currentColor" d="M3 3h6v2H5v4H3V3Zm12 0h6v6h-2V5h-4V3ZM3 15h2v4h4v2H3v-6Zm16 0h2v6h-6v-2h4v-4ZM7 7h4v4H7V7Zm6 0h4v4h-4V7Zm-6 6h4v4H7v-4Zm8 0h2v2h-2v-2Zm-2 2h2v2h-2v-2Z"/></svg>
            </div>
          }
        </div>
      }

      @if (error()) { <p class="error center">{{ error() }}</p> }
      @if (info()) { <p class="ok center">{{ info() }}</p> }

      @if (dev.mode() === 'ready') {
        @if (!scanning()) {
          <button class="btn primary big block" (click)="start()">Scan QR code</button>
        } @else {
          <button class="btn ghost block" (click)="stop()">Stop camera</button>
        }
        <label class="btn ghost block file-btn">
          Scan from a photo
          <input type="file" accept="image/*" (change)="fromFile($event)" hidden />
        </label>
      }
      @if (dev.mode() === 'unpaired') {
        @if (!scanning()) {
          <button class="btn ghost block" (click)="start()">Scan pairing QR</button>
        } @else {
          <button class="btn ghost block" (click)="stop()">Stop camera</button>
        }
      }

      <a routerLink="/admin" class="admin-link">Admin panel</a>
    </main>
  `,
})
export class ScanHomeComponent implements OnDestroy {
  dev = inject(DeviceService);
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  private video = viewChild<ElementRef<HTMLVideoElement>>('video');
  private scanner?: QrScanner;
  scanning = signal(false);
  busy = signal(false);
  error = signal('');
  info = signal('');
  code = '';
  pin = '';

  d = computed(() => this.dev.status()?.device);
  deviceLine = computed(() => {
    const d = this.d();
    return d ? [d.gate ? `${d.gate.name} (gate order ${d.gate.order})` : null, d.assignedTo].filter(Boolean).join(' · ') : '';
  });
  lockedUntilText = computed(() => {
    const s = this.dev.status();
    return s?.device.lockedUntil ? fmtDateTime(s.device.lockedUntil, s.timezone) : 'a few minutes';
  });

  constructor() {
    this.dev.refresh();
  }

  private next(): string | null {
    const n = this.route.snapshot.queryParamMap.get('next');
    return n && n.startsWith('/v/') ? n : null;
  }

  async pairWithCode(raw = this.code) {
    const code = pairCodeFrom(raw);
    this.error.set('');
    if (!code) { this.error.set('Enter the 8-character pairing code.'); return; }
    this.busy.set(true);
    try {
      const d = await this.dev.pair(code);
      this.code = '';
      this.info.set(`Paired as “${d.name}”.`);
    } catch (e) {
      this.error.set(errorMessage(e));
    } finally {
      this.busy.set(false);
    }
  }

  async unlock() {
    this.error.set('');
    this.busy.set(true);
    try {
      await this.dev.unlock(this.pin);
      this.pin = '';
      const n = this.next();
      if (n && this.dev.mode() === 'ready') this.router.navigateByUrl(n);
    } catch (e) {
      this.pin = '';
      this.error.set(errorMessage(e));
    } finally {
      this.busy.set(false);
    }
  }

  async lock() {
    this.stop();
    this.info.set('');
    await this.dev.lock();
  }

  async start() {
    this.error.set('');
    this.info.set('');
    const el = this.video()?.nativeElement;
    if (!el) return;
    try {
      if (!this.scanner) {
        this.scanner = new QrScanner(el, (r) => this.handle(r.data), {
          preferredCamera: 'environment',
          highlightScanRegion: true,
          highlightCodeOutline: true,
          returnDetailedScanResult: true,
          maxScansPerSecond: 8,
        });
      }
      this.scanning.set(true);
      await this.scanner.start();
    } catch (e: any) {
      this.scanning.set(false);
      this.error.set(
        String(e).includes('NotAllowed') || String(e).includes('Permission')
          ? 'Camera permission was denied. Allow camera access in the browser and try again.'
          : 'Could not start the camera. You can scan from a photo instead.',
      );
    }
  }

  stop() {
    this.scanner?.stop();
    this.scanning.set(false);
  }

  async fromFile(ev: Event) {
    const input = ev.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    this.error.set('');
    try {
      const r = await QrScanner.scanImage(file, { returnDetailedScanResult: true });
      this.handle(r.data);
    } catch {
      this.error.set('No QR code found in that photo.');
    }
  }

  private handle(text: string) {
    if (this.dev.mode() === 'unpaired') {
      const code = pairCodeFrom(text);
      if (!code) { this.error.set('That is not a pairing QR. Ask an admin for one.'); return; }
      this.stop();
      this.pairWithCode(code);
      return;
    }
    const id = passIdFrom(text);
    if (!id) {
      this.error.set('That QR code is not a visitor pass.');
      return;
    }
    this.stop();
    this.router.navigate(['/v', id]);
  }

  ngOnDestroy() {
    this.scanner?.destroy();
  }
}
