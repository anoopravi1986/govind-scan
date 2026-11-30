import { Component, ElementRef, OnDestroy, inject, signal, viewChild } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import QrScanner from 'qr-scanner';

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
  imports: [RouterLink],
  template: `
    <main class="front">
      <header class="front-head">
        <h1>Visitor check-in</h1>
        <p class="muted">Scan a visitor's QR pass to record their entry at this checkpoint.</p>
      </header>

      <div class="scanner" [class.on]="scanning()">
        <video #video playsinline muted></video>
        @if (!scanning()) {
          <div class="scanner-idle">
            <svg viewBox="0 0 24 24" width="64" height="64" aria-hidden="true"><path fill="currentColor" d="M3 3h6v2H5v4H3V3Zm12 0h6v6h-2V5h-4V3ZM3 15h2v4h4v2H3v-6Zm16 0h2v6h-6v-2h4v-4ZM7 7h4v4H7V7Zm6 0h4v4h-4V7Zm-6 6h4v4H7v-4Zm8 0h2v2h-2v-2Zm-2 2h2v2h-2v-2Z"/></svg>
          </div>
        }
      </div>

      @if (error()) { <p class="error center">{{ error() }}</p> }

      @if (!scanning()) {
        <button class="btn primary big block" (click)="start()">Scan QR code</button>
      } @else {
        <button class="btn ghost block" (click)="stop()">Stop camera</button>
      }
      <label class="btn ghost block file-btn">
        Scan from a photo
        <input type="file" accept="image/*" (change)="fromFile($event)" hidden />
      </label>

      <a routerLink="/admin" class="admin-link">Admin panel</a>
    </main>
  `,
})
export class ScanHomeComponent implements OnDestroy {
  private router = inject(Router);
  private video = viewChild.required<ElementRef<HTMLVideoElement>>('video');
  private scanner?: QrScanner;
  scanning = signal(false);
  error = signal('');

  async start() {
    this.error.set('');
    try {
      if (!this.scanner) {
        this.scanner = new QrScanner(this.video().nativeElement, (r) => this.handle(r.data), {
          preferredCamera: 'environment',
          highlightScanRegion: true,
          highlightCodeOutline: true,
          returnDetailedScanResult: true,
          maxScansPerSecond: 8,
        });
      }
      await this.scanner.start();
      this.scanning.set(true);
    } catch (e: any) {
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
