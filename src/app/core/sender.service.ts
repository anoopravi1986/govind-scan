import { Injectable, signal } from '@angular/core';

export interface SendResult { ok: boolean; error?: string; fatal?: boolean }

/** Talks to the "Guest Pass WhatsApp Sender" Chrome extension (see /extension). */
@Injectable({ providedIn: 'root' })
export class SenderService {
  readonly installed = signal(false);
  readonly version = signal('');
  private pending = new Map<string, (res: any) => void>();
  private seq = 0;

  constructor() {
    window.addEventListener('message', (e) => {
      if (e.source !== window || e.origin !== location.origin) return;
      const d = e.data;
      if (!d || d.source !== 'gp-ext') return;
      if (d.type === 'hello') {
        this.installed.set(true);
        this.version.set(d.version || '');
        return;
      }
      const cb = d.reqId && this.pending.get(d.reqId);
      if (cb) {
        this.pending.delete(d.reqId);
        cb(d.res);
      }
    });
    this.detect();
  }

  private request<T>(type: string, payload: Record<string, unknown>, timeoutMs: number): Promise<T | null> {
    const reqId = `r${Date.now()}_${++this.seq}`;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(reqId);
        resolve(null);
      }, timeoutMs);
      this.pending.set(reqId, (res) => {
        clearTimeout(timer);
        resolve(res);
      });
      window.postMessage({ source: 'gp-panel', reqId, type, ...payload }, location.origin);
    });
  }

  async detect(): Promise<boolean> {
    const res = await this.request<{ ok: boolean; version: string }>('ping', {}, 1200);
    if (res?.ok) {
      this.installed.set(true);
      this.version.set(res.version || '');
    }
    return this.installed();
  }

  async sendOne(phone: string, text: string): Promise<SendResult> {
    const res = await this.request<SendResult>('sendOne', { phone, text }, 180_000);
    return res ?? { ok: false, error: 'No answer from the extension (is it installed and enabled?)', fatal: true };
  }
}

/** Link that opens a chat with the message typed in (WhatsApp Web on computers, the app on phones). */
export function whatsappLink(phone: string, text: string): string {
  const mobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
  return mobile
    ? `https://wa.me/${phone}?text=${encodeURIComponent(text)}`
    : `https://web.whatsapp.com/send?phone=${phone}&text=${encodeURIComponent(text)}`;
}
