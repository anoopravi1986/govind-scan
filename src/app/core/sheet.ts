import { BulkRowIn } from './models';

type Cell = string | number | boolean | Date | null | undefined;

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const pad = (n: number) => String(n).padStart(2, '0');

function ymd(y: number, m: number, d: number): string | null {
  if (y < 100) y += 2000;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return `${y}-${pad(m)}-${pad(d)}`;
}

/** Accepts Excel dates, Excel serial numbers, 30-11-2026, 30/11/2026, 2026-11-30, 30 Nov 2026, today, tomorrow. */
export function parseSheetDate(v: Cell, today: string, tomorrow: string): string | null {
  if (v instanceof Date && !isNaN(v.getTime())) return ymd(v.getUTCFullYear(), v.getUTCMonth() + 1, v.getUTCDate());
  if (typeof v === 'number' && v > 20000 && v < 80000) {
    const d = new Date(Math.round((v - 25569) * 86400000));
    return ymd(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
  }
  const t = String(v ?? '').trim().toLowerCase();
  if (!t) return null;
  if (t === 'today') return today;
  if (t === 'tomorrow') return tomorrow;
  let m = t.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (m) return ymd(+m[1], +m[2], +m[3]);
  m = t.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/); // day first (dd-mm-yyyy)
  if (m) return ymd(+m[3], +m[2], +m[1]);
  m = t.match(/^(\d{1,2})[\s\-/]*([a-z]{3,9})[\s\-/,]*(\d{2,4})$/);
  if (m) {
    const mi = MONTHS.indexOf(m[2].slice(0, 3));
    return mi >= 0 ? ymd(+m[3], mi + 1, +m[1]) : null;
  }
  return null;
}

const COLS: Record<keyof Omit<BulkRowIn, 'row' | 'dateError'>, RegExp> = {
  date: /date/,
  name: /name/,
  guests: /guest|person|people|pax|member|total/,
  phone: /mobile|phone|whats\s*app|contact|number|cell/,
};

/** Turns sheet rows (first sheet, any order of columns) into upload rows. */
export function rowsFromSheet(data: Cell[][], today: string, tomorrow: string): BulkRowIn[] {
  // Find the header row within the first 10 rows.
  let headerIdx = -1;
  let map: Partial<Record<keyof typeof COLS, number>> = {};
  for (let i = 0; i < Math.min(10, data.length); i++) {
    const cells = (data[i] || []).map((c) => String(c ?? '').trim().toLowerCase());
    const m: typeof map = {};
    cells.forEach((c, j) => {
      if (!c) return;
      // Order matters: "Guest name" is a name, "Number of guests" is guests, "Mobile number" is the phone.
      if (m.date === undefined && COLS.date.test(c)) m.date = j;
      else if (m.name === undefined && COLS.name.test(c)) m.name = j;
      else if (m.guests === undefined && COLS.guests.test(c)) m.guests = j;
      else if (m.phone === undefined && COLS.phone.test(c)) m.phone = j;
    });
    if (m.date !== undefined && (m.name !== undefined || m.phone !== undefined)) {
      headerIdx = i;
      map = m;
      break;
    }
  }
  if (headerIdx < 0) throw new Error('Could not find the header row. Use the template: Name, Mobile, Total guests, Date of visit.');

  const out: BulkRowIn[] = [];
  for (let i = headerIdx + 1; i < data.length; i++) {
    const r = data[i] || [];
    const get = (k: keyof typeof COLS) => (map[k] === undefined ? undefined : r[map[k]!]);
    const raw = [get('name'), get('phone'), get('guests'), get('date')];
    if (raw.every((c) => c === null || c === undefined || String(c).trim() === '')) continue; // empty row
    const dateCell = get('date');
    const date = parseSheetDate(dateCell, today, tomorrow);
    out.push({
      row: i + 1,
      name: String(get('name') ?? '').trim(),
      phone: String(get('phone') ?? '').trim(),
      guests: String(get('guests') ?? '').trim(),
      date: date ?? '',
      ...(date ? {} : { dateError: String(dateCell ?? '').trim() ? `Date “${String(dateCell).trim()}” not understood (use dd-mm-yyyy)` : 'Date of visit is missing' }),
    });
  }
  return out;
}

export async function readSheetFile(file: File): Promise<Cell[][]> {
  const name = file.name.toLowerCase();
  if (name.endsWith('.csv') || file.type === 'text/csv') {
    const Papa = (await import('papaparse')).default;
    const text = await file.text();
    const res = Papa.parse<string[]>(text.replace(/^﻿/, ''), { skipEmptyLines: false });
    return res.data;
  }
  if (name.endsWith('.xlsx')) {
    const { readSheet } = await import('read-excel-file/browser');
    return (await readSheet(file)) as Cell[][];
  }
  throw new Error('Please upload an Excel (.xlsx) or CSV file. Old .xls files: open in Excel and “Save as” .xlsx.');
}
