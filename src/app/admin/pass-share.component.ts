import { Component, effect, input, output, signal } from '@angular/core';
import { Visit } from '../core/models';
import { fmtDate } from '../core/format';
import { renderPassCard } from '../core/pass-card';

/** Shows the visitor-pass QR with WhatsApp share + download buttons. */
@Component({
  selector: 'app-pass-share',
  template: `
    <div class="pass-share">
      @if (img(); as src) {
        <img [src]="src" alt="Visitor pass QR code" class="pass-img" />
      } @else {
        <div class="pass-img placeholder">Generating QR…</div>
      }
      <div class="pass-actions">
        <button class="btn whatsapp" (click)="shareWhatsApp()" [disabled]="!blob">
          <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path fill="currentColor" d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2Zm0 18.2a8.2 8.2 0 0 1-4.2-1.1l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2Zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8-.2-.1-.4-.1-.6.1l-.8 1c-.1.2-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.3-.4.3-.4.7-1.3.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2 5.2 5.2 0 0 0 1.1 2.8 11.9 11.9 0 0 0 4.6 4c1.7.7 2.3.8 3.2.7.5-.1 1.5-.6 1.7-1.2.2-.6.2-1.1.2-1.2-.1-.1-.3-.2-.5-.3Z"/></svg>
          Share on WhatsApp
        </button>
        <button class="btn ghost" (click)="download()" [disabled]="!blob">Download image</button>
        @if (closable()) { <button class="btn ghost" (click)="closed.emit()">Close</button> }
      </div>
      @if (hint()) { <p class="hint">{{ hint() }}</p> }
    </div>
  `,
})
export class PassShareComponent {
  visit = input.required<Visit>();
  closable = input(false);
  closed = output<void>();

  img = signal<string | null>(null);
  hint = signal('');
  blob: Blob | null = null;

  constructor() {
    effect(() => {
      const v = this.visit();
      this.img.set(null);
      this.blob = null;
      this.hint.set('');
      renderPassCard(v).then((r) => {
        if (this.visit() !== v) return;
        this.blob = r.blob;
        this.img.set(r.dataUrl);
      });
    });
  }

  private get fileName() {
    return `visitor-pass-${this.visit().name.replace(/[^\w-]+/g, '_')}-${this.visit().date}.png`;
  }

  private get message() {
    const v = this.visit();
    return `Hello ${v.name}, here is your visitor pass for ${fmtDate(v.date)} (${v.guests} ${v.guests === 1 ? 'guest' : 'guests'}). Please show this QR code at the entrance and at each checkpoint.`;
  }

  async shareWhatsApp() {
    if (!this.blob) return;
    const file = new File([this.blob], this.fileName, { type: 'image/png' });
    const nav = navigator as Navigator & { canShare?: (d: any) => boolean };
    // Phones: the share sheet sends the QR image itself straight into WhatsApp.
    if (nav.canShare?.({ files: [file] })) {
      try {
        await nav.share({ files: [file], text: this.message });
        return;
      } catch (e: any) {
        if (e?.name === 'AbortError') return;
      }
    }
    // Desktop fallback: download the image, open the WhatsApp chat, user attaches it.
    this.download();
    const phone = this.visit().phone.replace(/\D/g, '');
    const url = `https://wa.me/${phone}?text=${encodeURIComponent(this.message)}`;
    window.open(url, '_blank', 'noopener');
    this.hint.set('The QR image was downloaded. Attach it in the WhatsApp chat that just opened.');
  }

  download() {
    if (!this.blob) return;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(this.blob);
    a.download = this.fileName;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }
}
