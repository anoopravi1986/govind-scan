import { Injectable, computed, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { Device, DeviceStatus } from './models';

const KEY = 'gp_device';

export type DeviceMode = 'loading' | 'unpaired' | 'no_gate' | 'locked' | 'locked_out' | 'ready' | 'error';

/** State of this browser as a checkpoint scanner (paired? PIN unlocked?). */
@Injectable({ providedIn: 'root' })
export class DeviceService {
  private http = inject(HttpClient);
  readonly status = signal<DeviceStatus | null>(null);
  readonly loadError = signal('');
  readonly loaded = signal(false);

  readonly mode = computed<DeviceMode>(() => {
    if (!this.loaded()) return 'loading';
    if (this.loadError()) return 'error';
    const s = this.status();
    if (!s) return 'unpaired';
    if (!s.device.gate) return 'no_gate';
    if (s.lockedOut) return 'locked_out';
    if (!s.unlocked) return 'locked';
    return 'ready';
  });

  get token(): string | null {
    try { return localStorage.getItem(KEY); } catch { return null; }
  }
  get hasToken() { return !!this.token; }

  async refresh(): Promise<DeviceMode> {
    this.loadError.set('');
    if (!this.token) {
      this.status.set(null);
      this.loaded.set(true);
      return this.mode();
    }
    try {
      this.status.set(await firstValueFrom(this.http.get<DeviceStatus>('/api/device/me')));
    } catch (e: any) {
      if (e?.status === 401) this.forget();
      else this.loadError.set('Could not reach the server. Check the internet connection.');
    }
    this.loaded.set(true);
    return this.mode();
  }

  async pair(code: string): Promise<Device> {
    const r = await firstValueFrom(this.http.post<{ deviceToken: string; device: Device }>('/api/device/pair', { code }));
    try { localStorage.setItem(KEY, r.deviceToken); } catch {}
    await this.refresh();
    return r.device;
  }

  async unlock(pin: string) {
    try {
      await firstValueFrom(this.http.post('/api/device/unlock', { pin }));
    } finally {
      await this.refresh();
    }
  }

  async lock() {
    await firstValueFrom(this.http.post('/api/device/lock', {})).catch(() => {});
    await this.refresh();
  }

  forget() {
    try { localStorage.removeItem(KEY); } catch {}
    this.status.set(null);
  }
}

/** "https://site/pair?code=ABCD2345" or "ABCD-2345" -> "ABCD2345" */
export function pairCodeFrom(text: string): string | null {
  const t = text.trim();
  try {
    const u = new URL(t);
    if (u.pathname.replace(/\/$/, '') === '/pair') return (u.searchParams.get('code') || '').toUpperCase().replace(/[^A-Z0-9]/g, '') || null;
    return null;
  } catch {
    const c = t.toUpperCase().replace(/[^A-Z0-9]/g, '');
    return c.length === 8 ? c : null;
  }
}
