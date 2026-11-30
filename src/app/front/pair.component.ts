import { Component, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { DeviceService, pairCodeFrom } from '../core/device.service';
import { errorMessage } from '../core/format';

/** Opened from a pairing QR with the phone's own camera: /pair?code=XXXXXXXX */
@Component({
  selector: 'app-pair',
  imports: [RouterLink],
  template: `
    <main class="front">
      @if (error()) {
        <div class="banner bad"><strong>Pairing failed</strong><span>{{ error() }}</span></div>
        <a routerLink="/" class="btn primary big block">Go to scanner</a>
      } @else {
        <div class="card center"><p class="muted">Pairing this device…</p></div>
      }
    </main>
  `,
})
export class PairComponent {
  private dev = inject(DeviceService);
  private router = inject(Router);
  error = signal('');

  constructor() {
    const code = pairCodeFrom(inject(ActivatedRoute).snapshot.queryParamMap.get('code') || '');
    if (!code) {
      this.error.set('This pairing link is incomplete.');
      return;
    }
    this.dev.pair(code)
      .then(() => this.router.navigateByUrl('/', { replaceUrl: true }))
      .catch((e) => this.error.set(errorMessage(e)));
  }
}
