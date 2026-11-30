import QRCode from 'qrcode';
import { fmtDate } from './format';

export function passUrl(id: string): string {
  return `${location.origin}/v/${id}`;
}

/** Draws a shareable visitor-pass image (QR + details) and returns it as a PNG blob + data URL. */
export async function renderPassCard(v: { id: string; name: string; guests: number; date: string }) {
  const W = 720, H = 1000, PAD = 60;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#0f3d3e';
  ctx.fillRect(0, 0, W, 150);

  ctx.fillStyle = '#ffffff';
  ctx.font = '600 30px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('VISITOR PASS', W / 2, 70);
  ctx.font = '400 24px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
  ctx.fillText(fmtDate(v.date), W / 2, 112);

  const qrCanvas = document.createElement('canvas');
  await QRCode.toCanvas(qrCanvas, passUrl(v.id), { width: 520, margin: 1, errorCorrectionLevel: 'M' });
  ctx.drawImage(qrCanvas, (W - 520) / 2, 190);

  ctx.fillStyle = '#10201f';
  ctx.font = '700 40px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
  ctx.fillText(truncate(ctx, v.name, W - PAD * 2), W / 2, 790);
  ctx.fillStyle = '#4b5a59';
  ctx.font = '400 28px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
  ctx.fillText(`${v.guests} ${v.guests === 1 ? 'guest' : 'guests'}`, W / 2, 840);
  ctx.font = '400 22px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
  ctx.fillText('Show this QR code at each checkpoint', W / 2, 930);

  const dataUrl = canvas.toDataURL('image/png');
  const blob: Blob = await new Promise((res) => canvas.toBlob((b) => res(b!), 'image/png'));
  return { dataUrl, blob };
}

function truncate(ctx: CanvasRenderingContext2D, text: string, max: number): string {
  if (ctx.measureText(text).width <= max) return text;
  let t = text;
  while (t.length > 1 && ctx.measureText(t + '…').width > max) t = t.slice(0, -1);
  return t + '…';
}
