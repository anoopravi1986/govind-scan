import type { Config, Context } from '@netlify/functions';
import { MongoClient, ObjectId, type Db } from 'mongodb';
import { createHash, createHmac, randomBytes, randomInt, scryptSync, timingSafeEqual } from 'node:crypto';

/* ------------------------------------------------------------------ *
 *  Environment
 *    MONGODB_URI          (required) MongoDB connection string
 *    MONGODB_DB           (optional) database name, default "guestpass"
 *    JWT_SECRET           (required) long random string for signing logins
 *    SUPERADMIN_USERNAME  (required on first run) super admin login
 *    SUPERADMIN_PASSWORD  (required on first run) super admin password
 * ------------------------------------------------------------------ */

const env = (k: string) => (globalThis as any).Netlify?.env?.get(k) ?? process.env[k];

const DUPLICATE_WINDOW_MS = 30_000; // ignore repeat scans within 30 s (page refresh / double scan)
const TOKEN_TTL_S = 7 * 24 * 3600;
const DEFAULT_TZ = 'Asia/Kolkata';
const DEFAULT_COUNTRY_CODE = '91';
const DEFAULT_MESSAGE = 'Hello {name}, your visitor pass for {date} ({guests}): {link}\nShow the QR from this link at each gate.';
const MAX_BULK_ROWS = 500;
const PAIRING_TTL_MS = 10 * 60_000; // pairing code / QR valid for 10 minutes
const UNLOCK_IDLE_MS = 30 * 60_000; // PIN unlock lasts 30 min after the last scan
const PIN_MAX_FAILS = 5;
const PIN_LOCKOUT_MS = 15 * 60_000;

/* ----------------------------- types ------------------------------ */

type Role = 'superadmin' | 'admin';
interface UserDoc {
  _id: ObjectId;
  username: string;
  name: string;
  passwordHash: string;
  role: Role;
  createdAt: Date;
  createdBy?: string;
}
interface Scan {
  at: Date;
  gateId?: string;
  gate?: string;
  order?: number;
  deviceId?: string;
  device?: string;
  checkpoint?: string;
  by?: string;
}
interface GateDoc {
  _id: ObjectId;
  name: string;
  order: number; // 1 = first gate; gates sharing a number are alternatives for the same step
  createdAt: Date;
  createdBy: string;
}
interface DeviceDoc {
  _id: ObjectId;
  gateId: string | null;
  name: string;
  checkpoint: string;
  assignedTo: string;
  tokenHash: string;
  pairedBy: { name: string; username: string };
  pairedAt: Date;
  lastUsedAt: Date | null;
  scanCount: number;
  pinFails: number;
  lockedUntil: Date | null;
  unlockedUntil: Date | null;
  unlockedPinVersion: number | null;
}
interface PairingDoc {
  _id: string; // the pairing code
  gateId: string;
  name: string;
  checkpoint: string;
  assignedTo: string;
  createdBy: { name: string; username: string };
  createdAt: Date;
  expiresAt: Date;
  usedAt?: Date;
  deviceId?: string;
}
interface VisitDoc {
  _id: string;
  name: string;
  autoName: boolean;
  guests: number;
  phone: string;
  date: string; // YYYY-MM-DD in settings timezone
  createdAt: Date;
  createdBy: { id: string; name: string; username: string };
  scans: Scan[];
  batchId?: string;
  send?: SendInfo;
}
interface SendInfo {
  status: 'pending' | 'sent' | 'failed';
  at?: Date;
  by?: string;
  method?: 'auto' | 'manual';
  error?: string;
}
interface BatchDoc {
  _id: ObjectId;
  fileName: string;
  createdAt: Date;
  createdBy: { name: string; username: string };
  imported: number;
  skipped: number;
}
interface SettingsDoc {
  _id: 'global';
  maxScans: number | null;
  validityHours: number | null;
  timezone: string;
  pinEnabled?: boolean;
  pinHash?: string | null;
  pinVersion?: number;
  countryCode?: string;
  messageTemplate?: string;
  sendDelayMin?: number;
  sendDelayMax?: number;
  dailySendLimit?: number | null;
  stopAfterFailures?: number;
  updatedAt?: Date;
  updatedBy?: string;
}

/* ------------------------------ db -------------------------------- */

let dbPromise: Promise<Db> | null = null;
function getDb(): Promise<Db> {
  if (!dbPromise) {
    const uri = env('MONGODB_URI');
    if (!uri) throw new HttpError(500, 'MONGODB_URI is not configured');
    const client = new MongoClient(uri, { maxPoolSize: 5, serverSelectionTimeoutMS: 8000 });
    dbPromise = client
      .connect()
      .then(async (c) => {
        const db = c.db(env('MONGODB_DB') || 'guestpass');
        await Promise.all([
          db.collection('users').createIndex({ username: 1 }, { unique: true }),
          db.collection('visits').createIndex({ date: 1, createdAt: 1 }),
          db.collection('visits').createIndex({ name: 1 }),
          db.collection('devices').createIndex({ tokenHash: 1 }, { unique: true }),
          db.collection('visits').createIndex({ phone: 1, date: 1 }),
          db.collection('visits').createIndex({ batchId: 1 }),
        ]);
        await ensureSuperAdmin(db);
        return db;
      })
      .catch((e) => {
        dbPromise = null;
        throw e;
      });
  }
  return dbPromise;
}

const users = (db: Db) => db.collection<UserDoc>('users');
const visits = (db: Db) => db.collection<VisitDoc>('visits');
const settingsCol = (db: Db) => db.collection<SettingsDoc>('settings');
const counters = (db: Db) => db.collection<{ _id: string; seq: number }>('counters');
const devices = (db: Db) => db.collection<DeviceDoc>('devices');
const pairings = (db: Db) => db.collection<PairingDoc>('pairings');
const gates = (db: Db) => db.collection<GateDoc>('gates');
const batches = (db: Db) => db.collection<BatchDoc>('batches');

async function allGates(db: Db): Promise<GateDoc[]> {
  return gates(db).find().sort({ order: 1, name: 1 }).toArray();
}
function publicGate(g: GateDoc) {
  return { id: g._id.toHexString(), name: g.name, order: g.order };
}
async function gateById(db: Db, id: unknown): Promise<GateDoc | null> {
  return typeof id === 'string' && ObjectId.isValid(id) ? gates(db).findOne({ _id: new ObjectId(id) }) : null;
}

async function ensureSuperAdmin(db: Db) {
  const existing = await users(db).findOne({ role: 'superadmin' });
  if (existing) return;
  const u = (env('SUPERADMIN_USERNAME') || '').trim().toLowerCase();
  const p = env('SUPERADMIN_PASSWORD') || '';
  if (!u || !p) return; // login will fail until configured
  await users(db).updateOne(
    { username: u },
    {
      $setOnInsert: {
        _id: new ObjectId(),
        username: u,
        name: 'Super Admin',
        passwordHash: hashPassword(p),
        role: 'superadmin',
        createdAt: new Date(),
      },
    },
    { upsert: true },
  );
}

async function getSettings(db: Db): Promise<SettingsDoc> {
  const s = await settingsCol(db).findOne({ _id: 'global' });
  return {
    _id: 'global', maxScans: null, validityHours: null, timezone: DEFAULT_TZ, pinEnabled: false, pinHash: null, pinVersion: 0,
    countryCode: DEFAULT_COUNTRY_CODE, messageTemplate: DEFAULT_MESSAGE, sendDelayMin: 20, sendDelayMax: 60,
    dailySendLimit: 100, stopAfterFailures: 3,
    ...(s ?? {}),
  };
}

/* ---------------------------- crypto ------------------------------ */

function hashPassword(pw: string): string {
  const salt = randomBytes(16);
  const hash = scryptSync(pw, salt, 64);
  return `${salt.toString('hex')}:${hash.toString('hex')}`;
}
function verifyPassword(pw: string, stored: string): boolean {
  const [saltHex, hashHex] = stored.split(':');
  if (!saltHex || !hashHex) return false;
  const hash = scryptSync(pw, Buffer.from(saltHex, 'hex'), 64);
  const expected = Buffer.from(hashHex, 'hex');
  return expected.length === hash.length && timingSafeEqual(expected, hash);
}

const b64url = (b: Buffer | string) => Buffer.from(b).toString('base64url');
function jwtSecret(): string {
  const s = env('JWT_SECRET');
  if (!s) throw new HttpError(500, 'JWT_SECRET is not configured');
  return s;
}
function signToken(payload: Record<string, unknown>): string {
  const header = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = b64url(JSON.stringify({ ...payload, exp: Math.floor(Date.now() / 1000) + TOKEN_TTL_S }));
  const sig = createHmac('sha256', jwtSecret()).update(`${header}.${body}`).digest('base64url');
  return `${header}.${body}.${sig}`;
}
function verifyToken(token: string): { sub: string } | null {
  const [h, b, s] = token.split('.');
  if (!h || !b || !s) return null;
  const expected = createHmac('sha256', jwtSecret()).update(`${h}.${b}`).digest();
  const given = Buffer.from(s, 'base64url');
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const payload = JSON.parse(Buffer.from(b, 'base64url').toString());
    if (typeof payload.exp !== 'number' || payload.exp < Date.now() / 1000) return null;
    return payload;
  } catch {
    return null;
  }
}

/* ----------------------------- time ------------------------------- */

function isValidTz(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}
function dateIn(tz: string, d = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}
function addDays(date: string, n: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
function tzOffsetMs(tz: string, instant: number): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric',
    hour: 'numeric', minute: 'numeric', second: 'numeric',
  }).formatToParts(new Date(instant));
  const g = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const asUtc = Date.UTC(g('year'), g('month') - 1, g('day'), g('hour'), g('minute'), g('second'));
  return asUtc - Math.floor(instant / 1000) * 1000;
}
/** The instant the given calendar date ends (next local midnight) in tz. */
function endOfDay(date: string, tz: string): number {
  const utcMidnight = Date.parse(`${addDays(date, 1)}T00:00:00Z`);
  let t = utcMidnight - tzOffsetMs(tz, utcMidnight);
  const off2 = tzOffsetMs(tz, t);
  t = utcMidnight - off2;
  return t;
}

/* ---------------------------- helpers ----------------------------- */

class HttpError extends Error {
  status: number;
  code?: string;
  constructor(status: number, message: string, code?: string) { super(message); this.status = status; this.code = code; }
}
const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  });

async function body<T = any>(req: Request): Promise<T> {
  try { return (await req.json()) as T; } catch { throw new HttpError(400, 'Invalid JSON body'); }
}
const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const isDate = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);

function publicUser(u: UserDoc) {
  return { id: u._id.toHexString(), username: u.username, name: u.name, role: u.role, createdAt: u.createdAt, createdBy: u.createdBy };
}

async function requireUser(db: Db, req: Request, role?: Role): Promise<UserDoc> {
  const auth = req.headers.get('authorization') || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  const payload = token ? verifyToken(token) : null;
  if (!payload || !ObjectId.isValid(payload.sub)) throw new HttpError(401, 'Please log in');
  const user = await users(db).findOne({ _id: new ObjectId(payload.sub) });
  if (!user) throw new HttpError(401, 'Account no longer exists');
  if (role === 'superadmin' && user.role !== 'superadmin') throw new HttpError(403, 'Super admin only');
  return user;
}

/** Digits only, with the default country code added when the number has none. '' if blank; null if invalid. */
function normalizePhone(raw: unknown, cc: string): string | null {
  let t = String(raw ?? '').trim();
  if (!t) return '';
  const plus = t.startsWith('+');
  t = t.replace(/\D/g, '');
  if (!t) return null;
  if (!plus && t.startsWith('00')) t = t.slice(2);
  else if (!plus && t.startsWith('0') && t.length >= 9) t = cc + t.replace(/^0+/, '');
  else if (!plus && t.length <= 10) t = cc + t;
  return t.length >= 8 && t.length <= 15 ? t : null;
}

async function autoVisitorName(db: Db, date: string): Promise<string> {
  const ctr = await counters(db).findOneAndUpdate(
    { _id: `visitor:${date}` }, { $inc: { seq: 1 } }, { upsert: true, returnDocument: 'after' },
  );
  return `Visitor(${ctr?.seq ?? 1})`;
}

function fmtLongDate(date: string): string {
  return new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
    .format(new Date(`${date}T00:00:00Z`));
}

function buildMessage(tpl: string, v: Pick<VisitDoc, '_id' | 'name' | 'guests' | 'date'>, origin: string): string {
  const vals: Record<string, string> = {
    name: v.name, date: fmtLongDate(v.date), guests: `${v.guests} ${v.guests === 1 ? 'guest' : 'guests'}`, link: `${origin}/v/${v._id}`,
  };
  return tpl.replace(/\{(name|date|guests|link)\}/g, (_, k) => vals[k]);
}

/** Start of "today" in the settings timezone, as an instant. */
function startOfToday(tz: string): Date {
  return new Date(endOfDay(addDays(dateIn(tz), -1), tz));
}

function visitSummary(v: VisitDoc & { scanCount?: number }) {
  return {
    id: v._id, name: v.name, guests: v.guests, phone: v.phone, date: v.date,
    createdAt: v.createdAt, createdBy: v.createdBy,
    scanCount: v.scanCount ?? v.scans?.length ?? 0,
    send: v.send ?? null,
  };
}

/* ----------------------------- devices ----------------------------- */

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
const PAIR_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const newPairCode = () => Array.from({ length: 8 }, () => PAIR_ALPHABET[randomInt(PAIR_ALPHABET.length)]).join('');
const normCode = (c: unknown) => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

function publicDevice(d: DeviceDoc, gateList: GateDoc[] = []) {
  const g = gateList.find((x) => x._id.toHexString() === d.gateId);
  return {
    id: d._id.toHexString(), name: d.name, assignedTo: d.assignedTo,
    gate: g ? publicGate(g) : null,
    pairedBy: d.pairedBy, pairedAt: d.pairedAt, lastUsedAt: d.lastUsedAt, scanCount: d.scanCount,
    lockedUntil: d.lockedUntil && d.lockedUntil.getTime() > Date.now() ? d.lockedUntil : null,
  };
}

/** The paired device making this request (X-Device-Token header). */
async function requireDevice(db: Db, req: Request): Promise<DeviceDoc> {
  const token = req.headers.get('x-device-token') || '';
  const d = token ? await devices(db).findOne({ tokenHash: sha256(token) }) : null;
  if (!d) throw new HttpError(401, 'This device is not authorized to scan. Ask an admin to pair it.', 'device_unpaired');
  return d;
}

function deviceLockState(d: DeviceDoc, s: SettingsDoc, now = Date.now()) {
  const pinRequired = !!(s.pinEnabled && s.pinHash);
  const lockedOut = !!(d.lockedUntil && d.lockedUntil.getTime() > now);
  const unlocked = !pinRequired || (
    !!d.unlockedUntil && d.unlockedUntil.getTime() > now && d.unlockedPinVersion === (s.pinVersion ?? 0)
  );
  return { pinRequired, lockedOut, unlocked };
}

/** A paired device, assigned to a gate, allowed to scan right now (PIN unlocked if PIN is on). */
async function requireReadyDevice(db: Db, req: Request, s: SettingsDoc): Promise<{ d: DeviceDoc; gate: GateDoc }> {
  const d = await requireDevice(db, req);
  const st = deviceLockState(d, s);
  if (st.lockedOut) throw new HttpError(423, 'Too many wrong PIN attempts. Try again later.', 'pin_locked_out');
  if (!st.unlocked) throw new HttpError(423, 'Enter the checkpoint PIN to unlock scanning.', 'pin_required');
  const gate = await gateById(db, d.gateId);
  if (!gate) throw new HttpError(409, 'This device is not assigned to a gate. Ask an admin to assign one on the Devices page.', 'device_no_gate');
  return { d, gate };
}

/* ------------------------- pass / scan logic ----------------------- */

type PassState = 'not_yet' | 'active' | 'expired' | 'completed';

/** Gate steps in order; gates sharing an order number are alternatives for that step. */
function stepsOf(gateList: GateDoc[]) {
  const orders = [...new Set(gateList.map((g) => g.order))].sort((a, b) => a - b);
  return orders.map((order, i) => ({ step: i + 1, order, gates: gateList.filter((g) => g.order === order) }));
}

function evaluate(v: VisitDoc, s: SettingsDoc, gateList: GateDoc[], now = Date.now()) {
  const tz = s.timezone;
  const today = dateIn(tz, new Date(now));
  const first = v.scans[0];
  const windowEnd =
    first && s.validityHours ? first.at.getTime() + s.validityHours * 3_600_000 : endOfDay(v.date, tz);
  const steps = stepsOf(gateList);
  const done = new Set(v.scans.map((x) => x.order).filter((o): o is number => typeof o === 'number'));
  const next = steps.find((st) => !done.has(st.order)) ?? null;
  let state: PassState;
  if (steps.length && !next) state = 'completed';
  else if (!first && today < v.date) state = 'not_yet';
  else if (!first && today > v.date) state = 'expired';
  else if (now >= windowEnd) state = 'expired';
  else state = 'active';
  return { state, windowEnd, today, steps, next };
}

const scanRow = (x: Scan, i: number) => ({
  n: i + 1, at: x.at, gate: x.gate ?? x.checkpoint ?? null, order: x.order ?? null, device: x.device ?? null, by: x.by ?? null,
});

type ScanResult = 'recorded' | 'duplicate' | 'rejected' | 'viewed';

function passView(v: VisitDoc, s: SettingsDoc, gateList: GateDoc[], result: ScanResult, extra: { reason?: string; message?: string; here?: GateDoc } = {}) {
  const { state, windowEnd, steps, next } = evaluate(v, s, gateList);
  return {
    result,
    state,
    reason: extra.reason ?? null,
    message: extra.message ?? null,
    here: extra.here ? publicGate(extra.here) : null,
    nextGates: next ? next.gates.map((g) => g.name) : [],
    visit: { name: v.name, guests: v.guests, date: v.date },
    steps: steps.map((st) => {
      const sc = v.scans.find((x) => x.order === st.order);
      return { step: st.step, order: st.order, gates: st.gates.map((g) => g.name), scan: sc ? scanRow(sc, v.scans.indexOf(sc)) : null };
    }),
    scans: v.scans.map(scanRow),
    validityHours: s.validityHours,
    windowEnd: new Date(windowEnd).toISOString(),
    timezone: s.timezone,
    serverNow: new Date().toISOString(),
  };
}

async function recordScan(db: Db, id: string, s: SettingsDoc, d: DeviceDoc, gate: GateDoc) {
  const gateList = await allGates(db);
  for (let attempt = 0; attempt < 5; attempt++) {
    const v = await visits(db).findOne({ _id: id });
    if (!v) throw new HttpError(404, 'This QR code is not valid');
    const now = Date.now();
    const view = (r: ScanResult, reason?: string, message?: string) => passView(v, s, gateList, r, { reason, message, here: gate });

    // Already passed this gate's step?
    const prev = v.scans.find((x) => x.order === gate.order);
    if (prev) {
      // Same device re-scanning within seconds (e.g. camera read twice): warn, never admit again.
      if (prev.deviceId === d._id.toHexString() && now - prev.at.getTime() < DUPLICATE_WINDOW_MS) {
        return view('duplicate', undefined,
          `Scanned on this device at ${fmtClock(prev.at, s.timezone)} just now. Do not admit anyone else with this pass.`);
      }
      return view('rejected', 'already_passed',
        `This pass was already scanned at ${prev.gate ?? 'this gate'} (${fmtClock(prev.at, s.timezone)}). Each gate allows it only once.`);
    }
    const { state, next } = evaluate(v, s, gateList, now);
    if (state !== 'active') return view('rejected');
    if (next && next.order !== gate.order) {
      return view('rejected', 'wrong_gate',
        `Wrong gate. This pass must be scanned at ${next.gates.map((g) => g.name).join(' or ')} first.`);
    }

    // Optimistic concurrency: only push if nobody else pushed since we read.
    const n = v.scans.length;
    const res = await visits(db).findOneAndUpdate(
      { _id: id, [`scans.${n}`]: { $exists: false } } as any,
      { $push: { scans: {
        at: new Date(now), gateId: gate._id.toHexString(), gate: gate.name, order: gate.order,
        deviceId: d._id.toHexString(), device: d.name, by: d.assignedTo,
      } } },
      { returnDocument: 'after' },
    );
    if (res) {
      await devices(db).updateOne(
        { _id: d._id },
        { $set: { lastUsedAt: new Date(now), ...(s.pinEnabled ? { unlockedUntil: new Date(now + UNLOCK_IDLE_MS) } : {}) }, $inc: { scanCount: 1 } },
      );
      return passView(res, s, gateList, 'recorded', { here: gate });
    }
  }
  throw new HttpError(409, 'Busy, please scan again');
}

function fmtClock(d: Date, tz: string) {
  return new Intl.DateTimeFormat('en-GB', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: tz }).format(d);
}

/* ----------------------------- routes ------------------------------ */

async function route(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const parts = url.pathname.replace(/^\/api\/?/, '').split('/').filter(Boolean);
  const m = req.method.toUpperCase();
  const [a, b, c] = parts;

  if (a === 'health') return json({ ok: true });

  const db = await getDb();

  /* ---- scanning: paired (and PIN-unlocked) devices only ---- */
  if (a === 'scan' && b) {
    const s = await getSettings(db);
    const { d, gate } = await requireReadyDevice(db, req, s);
    if (m === 'POST') return json(await recordScan(db, b, s, d, gate));
    if (m === 'GET') {
      const v = await visits(db).findOne({ _id: b });
      if (!v) throw new HttpError(404, 'This QR code is not valid');
      return json(passView(v, s, await allGates(db), 'viewed', { here: gate }));
    }
  }

  /* ---- the scanning device itself ---- */
  if (a === 'device') {
    // Pair this browser using a code / pairing QR created by an admin.
    if (b === 'pair' && m === 'POST') {
      const { code } = await body(req);
      const now = new Date();
      const p = await pairings(db).findOneAndUpdate(
        { _id: normCode(code), usedAt: { $exists: false }, expiresAt: { $gt: now } } as any,
        { $set: { usedAt: now } },
        { returnDocument: 'after' },
      );
      if (!p) throw new HttpError(400, 'This pairing code is wrong, already used or expired. Ask an admin for a new one.');
      const token = randomBytes(32).toString('base64url');
      const dev: DeviceDoc = {
        _id: new ObjectId(), gateId: p.gateId ?? null, name: p.name, checkpoint: p.checkpoint, assignedTo: p.assignedTo,
        tokenHash: sha256(token), pairedBy: p.createdBy, pairedAt: now, lastUsedAt: null, scanCount: 0,
        pinFails: 0, lockedUntil: null, unlockedUntil: null, unlockedPinVersion: null,
      };
      await devices(db).insertOne(dev);
      await pairings(db).updateOne({ _id: p._id }, { $set: { deviceId: dev._id.toHexString() } });
      return json({ deviceToken: token, device: publicDevice(dev, await allGates(db)) }, 201);
    }
    const d = await requireDevice(db, req);
    const s = await getSettings(db);
    if (b === 'me' && m === 'GET') {
      const st = deviceLockState(d, s);
      return json({
        device: publicDevice(d, await allGates(db)), ...st,
        unlockedUntil: st.pinRequired && st.unlocked ? d.unlockedUntil : null,
        timezone: s.timezone,
      });
    }
    if (b === 'unlock' && m === 'POST') {
      const st = deviceLockState(d, s);
      if (!st.pinRequired) return json({ ok: true });
      if (st.lockedOut) throw new HttpError(423, 'Too many wrong PIN attempts. Try again later.', 'pin_locked_out');
      const { pin } = await body(req);
      if (!verifyPassword(String(pin || ''), s.pinHash!)) {
        const fails = (d.pinFails || 0) + 1;
        const lock = fails >= PIN_MAX_FAILS;
        await devices(db).updateOne({ _id: d._id }, {
          $set: lock ? { pinFails: 0, lockedUntil: new Date(Date.now() + PIN_LOCKOUT_MS) } : { pinFails: fails },
        });
        if (lock) throw new HttpError(423, `Too many wrong PIN attempts. This device is locked for ${PIN_LOCKOUT_MS / 60000} minutes.`, 'pin_locked_out');
        throw new HttpError(400, `Wrong PIN. ${PIN_MAX_FAILS - fails} attempt(s) left.`, 'pin_wrong');
      }
      const until = new Date(Date.now() + UNLOCK_IDLE_MS);
      await devices(db).updateOne({ _id: d._id }, {
        $set: { pinFails: 0, lockedUntil: null, unlockedUntil: until, unlockedPinVersion: s.pinVersion ?? 0, lastUsedAt: new Date() },
      });
      return json({ ok: true, unlockedUntil: until });
    }
    if (b === 'lock' && m === 'POST') {
      await devices(db).updateOne({ _id: d._id }, { $set: { unlockedUntil: null } });
      return json({ ok: true });
    }
  }

  /* ---- auth ---- */
  if (a === 'auth' && b === 'login' && m === 'POST') {
    const { username, password } = await body<{ username?: string; password?: string }>(req);
    const u = await users(db).findOne({ username: String(username || '').trim().toLowerCase() });
    if (!u || !verifyPassword(String(password || ''), u.passwordHash)) throw new HttpError(401, 'Wrong username or password');
    return json({ token: signToken({ sub: u._id.toHexString() }), user: publicUser(u) });
  }
  if (a === 'auth' && b === 'me' && m === 'GET') {
    return json({ user: publicUser(await requireUser(db, req)) });
  }
  if (a === 'auth' && b === 'password' && m === 'PUT') {
    const me = await requireUser(db, req);
    const { currentPassword, newPassword } = await body(req);
    if (!verifyPassword(String(currentPassword || ''), me.passwordHash)) throw new HttpError(400, 'Current password is wrong');
    if (String(newPassword || '').length < 6) throw new HttpError(400, 'New password must be at least 6 characters');
    await users(db).updateOne({ _id: me._id }, { $set: { passwordHash: hashPassword(newPassword) } });
    return json({ ok: true });
  }

  /* ---- settings ---- */
  if (a === 'settings') {
    if (m === 'GET') {
      await requireUser(db, req);
      const s = await getSettings(db);
      const today = dateIn(s.timezone);
      return json({
        validityHours: s.validityHours, timezone: s.timezone, today, tomorrow: addDays(today, 1),
        pinEnabled: !!s.pinEnabled, pinSet: !!s.pinHash,
        countryCode: s.countryCode, messageTemplate: s.messageTemplate, sendDelayMin: s.sendDelayMin,
        sendDelayMax: s.sendDelayMax, dailySendLimit: s.dailySendLimit, stopAfterFailures: s.stopAfterFailures,
      });
    }
    if (m === 'PUT') {
      const me = await requireUser(db, req, 'superadmin');
      const inp = await body(req);
      const num = (x: unknown, label: string, int: boolean) => {
        if (x === null || x === undefined || x === '') return null;
        const n = Number(x);
        if (!Number.isFinite(n) || n <= 0 || (int && !Number.isInteger(n))) throw new HttpError(400, `${label} must be a positive ${int ? 'whole ' : ''}number or blank`);
        return n;
      };
      const timezone = String(inp.timezone || DEFAULT_TZ);
      if (!isValidTz(timezone)) throw new HttpError(400, 'Unknown timezone');
      const current = await getSettings(db);
      const doc: Partial<SettingsDoc> = {
        validityHours: num(inp.validityHours, 'Validity hours', false),
        timezone, pinEnabled: !!inp.pinEnabled, updatedAt: new Date(), updatedBy: me.username,
      };
      const newPin = String(inp.pin ?? '').trim();
      if (newPin) {
        if (!/^\d{4,8}$/.test(newPin)) throw new HttpError(400, 'Checkpoint PIN must be 4 to 8 digits');
        doc.pinHash = hashPassword(newPin);
        doc.pinVersion = (current.pinVersion ?? 0) + 1; // every device must enter the new PIN
      }
      if (doc.pinEnabled && !doc.pinHash && !current.pinHash) throw new HttpError(400, 'Set a checkpoint PIN before turning it on');
      // WhatsApp sending (fields left out keep their current value)
      if (inp.countryCode !== undefined) {
        const cc = String(inp.countryCode).replace(/\D/g, '');
        if (!/^\d{1,4}$/.test(cc)) throw new HttpError(400, 'Country code must be 1 to 4 digits, e.g. 91');
        doc.countryCode = cc;
      }
      if (inp.messageTemplate !== undefined) {
        const t = String(inp.messageTemplate).trim();
        if (!t.includes('{link}')) throw new HttpError(400, 'The message must include {link} so visitors get their QR');
        if (t.length > 1000) throw new HttpError(400, 'The message is too long (max 1000 characters)');
        doc.messageTemplate = t;
      }
      const intIn = (x: unknown, label: string, min: number, max: number) => {
        const n = Number(x);
        if (!Number.isInteger(n) || n < min || n > max) throw new HttpError(400, `${label} must be a whole number from ${min} to ${max}`);
        return n;
      };
      if (inp.sendDelayMin !== undefined) doc.sendDelayMin = intIn(inp.sendDelayMin, 'Minimum delay', 1, 600);
      if (inp.sendDelayMax !== undefined) doc.sendDelayMax = intIn(inp.sendDelayMax, 'Maximum delay', 1, 600);
      if ((doc.sendDelayMin ?? current.sendDelayMin!) > (doc.sendDelayMax ?? current.sendDelayMax!)) throw new HttpError(400, 'Minimum delay cannot be more than maximum delay');
      if (inp.dailySendLimit !== undefined) doc.dailySendLimit = inp.dailySendLimit === null || inp.dailySendLimit === '' ? null : intIn(inp.dailySendLimit, 'Daily limit', 1, 10000);
      if (inp.stopAfterFailures !== undefined) doc.stopAfterFailures = intIn(inp.stopAfterFailures, 'Stop after failures', 1, 50);
      await settingsCol(db).updateOne({ _id: 'global' }, { $set: doc }, { upsert: true });
      const s2 = await getSettings(db);
      return json({
        validityHours: s2.validityHours, timezone: s2.timezone, pinEnabled: !!s2.pinEnabled, pinSet: !!s2.pinHash,
        countryCode: s2.countryCode, messageTemplate: s2.messageTemplate, sendDelayMin: s2.sendDelayMin,
        sendDelayMax: s2.sendDelayMax, dailySendLimit: s2.dailySendLimit, stopAfterFailures: s2.stopAfterFailures,
      });
    }
  }

  /* ---- admins (super admin only) ---- */
  if (a === 'users') {
    const me = await requireUser(db, req, 'superadmin');
    if (!b && m === 'GET') {
      const list = await users(db).find().sort({ role: -1, createdAt: 1 }).toArray();
      return json(list.map(publicUser));
    }
    if (!b && m === 'POST') {
      const inp = await body(req);
      const username = String(inp.username || '').trim().toLowerCase();
      const name = String(inp.name || '').trim() || username;
      const password = String(inp.password || '');
      if (!/^[a-z0-9._-]{3,32}$/.test(username)) throw new HttpError(400, 'Username: 3–32 letters, numbers, dot, dash or underscore');
      if (password.length < 6) throw new HttpError(400, 'Password must be at least 6 characters');
      const doc: UserDoc = { _id: new ObjectId(), username, name, passwordHash: hashPassword(password), role: 'admin', createdAt: new Date(), createdBy: me.username };
      try { await users(db).insertOne(doc); } catch (e: any) {
        if (e?.code === 11000) throw new HttpError(409, 'That username is already taken');
        throw e;
      }
      return json(publicUser(doc), 201);
    }
    if (b && ObjectId.isValid(b)) {
      const target = await users(db).findOne({ _id: new ObjectId(b) });
      if (!target) throw new HttpError(404, 'Admin not found');
      if (target.role === 'superadmin') throw new HttpError(400, 'The super admin cannot be changed here');
      if (!c && m === 'DELETE') {
        await users(db).deleteOne({ _id: target._id });
        return json({ ok: true });
      }
      if (c === 'password' && m === 'PUT') {
        const { password } = await body(req);
        if (String(password || '').length < 6) throw new HttpError(400, 'Password must be at least 6 characters');
        await users(db).updateOne({ _id: target._id }, { $set: { passwordHash: hashPassword(password) } });
        return json({ ok: true });
      }
    }
  }

  /* ---- devices: admins and super admin ---- */
  if (a === 'devices') {
    const me = await requireUser(db, req);
    if (!b && m === 'GET') {
      const [list, gl] = await Promise.all([devices(db).find().sort({ pairedAt: -1 }).toArray(), allGates(db)]);
      return json(list.map((d) => publicDevice(d, gl)));
    }
    if (b === 'pairings' && !c && m === 'POST') {
      const inp = await body(req);
      const name = String(inp.name || '').trim().slice(0, 60);
      if (!name) throw new HttpError(400, 'Give the device a name, e.g. "Main Gate – Phone 1"');
      const gate = await gateById(db, inp.gateId);
      if (!gate) throw new HttpError(400, 'Choose the gate this device will scan at');
      const doc: PairingDoc = {
        _id: newPairCode(), gateId: gate._id.toHexString(), name,
        checkpoint: String(inp.checkpoint || '').trim().slice(0, 60),
        assignedTo: String(inp.assignedTo || '').trim().slice(0, 60),
        createdBy: { name: me.name, username: me.username },
        createdAt: new Date(), expiresAt: new Date(Date.now() + PAIRING_TTL_MS),
      };
      await pairings(db).insertOne(doc);
      return json({ code: doc._id, expiresAt: doc.expiresAt }, 201);
    }
    if (b === 'pairings' && c && m === 'GET') {
      const p = await pairings(db).findOne({ _id: normCode(c) });
      if (!p) throw new HttpError(404, 'Pairing not found');
      const dev = p.deviceId ? await devices(db).findOne({ _id: new ObjectId(p.deviceId) }) : null;
      return json({ used: !!p.usedAt, expired: !p.usedAt && p.expiresAt.getTime() < Date.now(), device: dev ? publicDevice(dev, await allGates(db)) : null });
    }
    if (b && ObjectId.isValid(b)) {
      const _id = new ObjectId(b);
      const dev = await devices(db).findOne({ _id });
      if (!dev) throw new HttpError(404, 'Device not found');
      if (!c && m === 'DELETE') {
        await devices(db).deleteOne({ _id });
        return json({ ok: true });
      }
      if (!c && m === 'PUT') {
        const inp = await body(req);
        const name = String(inp.name ?? dev.name).trim().slice(0, 60);
        if (!name) throw new HttpError(400, 'Device name is required');
        const gate = await gateById(db, inp.gateId ?? dev.gateId);
        if (!gate) throw new HttpError(400, 'Choose the gate this device will scan at');
        await devices(db).updateOne({ _id }, { $set: {
          gateId: gate._id.toHexString(), name, checkpoint: String(inp.checkpoint ?? dev.checkpoint).trim().slice(0, 60),
          assignedTo: String(inp.assignedTo ?? dev.assignedTo).trim().slice(0, 60),
        } });
        return json(publicDevice((await devices(db).findOne({ _id }))!, await allGates(db)));
      }
      if (c === 'unblock' && m === 'POST') {
        await devices(db).updateOne({ _id }, { $set: { pinFails: 0, lockedUntil: null } });
        return json({ ok: true });
      }
    }
  }

  /* ---- gates: admins and super admin ---- */
  if (a === 'gates') {
    const me = await requireUser(db, req);
    const parse = async () => {
      const inp = await body(req);
      const name = String(inp.name || '').trim().slice(0, 60);
      const order = Number(inp.order);
      if (!name) throw new HttpError(400, 'Gate name is required');
      if (!Number.isInteger(order) || order < 1 || order > 99) throw new HttpError(400, 'Order must be a whole number from 1 to 99');
      return { name, order };
    };
    if (!b && m === 'GET') {
      const [gl, devs] = await Promise.all([allGates(db), devices(db).find().toArray()]);
      return json(gl.map((g) => ({ ...publicGate(g), deviceCount: devs.filter((d) => d.gateId === g._id.toHexString()).length })));
    }
    if (!b && m === 'POST') {
      const { name, order } = await parse();
      const g: GateDoc = { _id: new ObjectId(), name, order, createdAt: new Date(), createdBy: me.username };
      await gates(db).insertOne(g);
      return json(publicGate(g), 201);
    }
    if (b && ObjectId.isValid(b)) {
      const _id = new ObjectId(b);
      if (!(await gates(db).findOne({ _id }))) throw new HttpError(404, 'Gate not found');
      if (m === 'PUT') {
        const { name, order } = await parse();
        await gates(db).updateOne({ _id }, { $set: { name, order } });
        return json({ id: b, name, order });
      }
      if (m === 'DELETE') {
        const used = (await devices(db).find({ gateId: b }).toArray()).length;
        if (used) throw new HttpError(400, `Move or remove the ${used} device(s) assigned to this gate first`);
        await gates(db).deleteOne({ _id });
        return json({ ok: true });
      }
    }
  }

  /* ---- public: the visitor's own pass card (no scan is recorded) ---- */
  if (a === 'pass' && b && m === 'GET') {
    const v = await visits(db).findOne({ _id: b }, { projection: { name: 1, guests: 1, date: 1 } });
    if (!v) throw new HttpError(404, 'This pass link is not valid');
    return json({ id: v._id, name: v.name, guests: v.guests, date: v.date });
  }

  /* ---- bulk upload (super admin only) ---- */
  if (a === 'bulk' && m === 'POST') {
    const me = await requireUser(db, req, 'superadmin');
    const s = await getSettings(db);
    const today = dateIn(s.timezone);
    const inp = await body(req);
    const rows: any[] = Array.isArray(inp.rows) ? inp.rows : [];
    if (!rows.length) throw new HttpError(400, 'The sheet has no rows');
    if (rows.length > MAX_BULK_ROWS) throw new HttpError(400, `Upload at most ${MAX_BULK_ROWS} rows at a time`);
    const dryRun = !!inp.dryRun;
    const cc = s.countryCode || DEFAULT_COUNTRY_CODE;

    // validate + normalize
    const seen = new Set<string>();
    const checked = rows.map((r, i) => {
      const errors: string[] = [];
      const name = String(r?.name ?? '').trim().slice(0, 100);
      const phone = normalizePhone(r?.phone, cc);
      if (phone === null) errors.push('Mobile number looks wrong');
      const gRaw = String(r?.guests ?? '').trim();
      const guests = gRaw === '' ? 1 : Number(gRaw);
      if (!Number.isInteger(guests) || guests < 1 || guests > 500) errors.push('Guests must be a whole number from 1 to 500');
      const date = isDate(r?.date) ? r.date : '';
      if (!date) errors.push(r?.dateError || 'Date of visit is missing or not understood');
      else if (date < today) errors.push('Date of visit is in the past');
      let duplicate: string | null = null;
      if (!errors.length && phone) {
        const key = `${phone}|${date}`;
        if (seen.has(key)) duplicate = 'Same mobile and date as an earlier row';
        seen.add(key);
      }
      return { row: Number(r?.row) || i + 2, name, phone: phone ?? String(r?.phone ?? ''), guests, date, errors, duplicate };
    });
    // duplicates against existing passes
    const keys = checked.filter((c) => !c.errors.length && !c.duplicate && c.phone);
    if (keys.length) {
      const existing = await visits(db)
        .find({ $or: keys.map((c) => ({ phone: c.phone, date: c.date })) } as any, { projection: { phone: 1, date: 1 } })
        .toArray();
      const ex = new Set(existing.map((v) => `${v.phone}|${v.date}`));
      for (const c of keys) if (ex.has(`${c.phone}|${c.date}`)) c.duplicate = 'A pass already exists for this mobile and date';
    }
    const status = (c: (typeof checked)[number]) => (c.errors.length ? 'error' : c.duplicate ? 'duplicate' : 'ok');
    const result = checked.map((c) => ({ ...c, status: status(c) }));
    if (dryRun) return json({ rows: result });

    const ok = result.filter((c) => c.status === 'ok');
    if (!ok.length) throw new HttpError(400, 'No valid rows to import');
    const batch: BatchDoc = {
      _id: new ObjectId(), fileName: String(inp.fileName || 'upload').slice(0, 120), createdAt: new Date(),
      createdBy: { name: me.name, username: me.username }, imported: ok.length, skipped: result.length - ok.length,
    };
    const docs: VisitDoc[] = [];
    for (const c of ok) {
      const autoName = !c.name;
      docs.push({
        _id: randomBytes(16).toString('base64url'),
        name: c.name || (await autoVisitorName(db, c.date)), autoName,
        guests: c.guests, phone: c.phone, date: c.date, createdAt: new Date(),
        createdBy: { id: me._id.toHexString(), name: me.name, username: me.username },
        scans: [], batchId: batch._id.toHexString(),
        ...(c.phone ? { send: { status: 'pending' as const } } : {}),
      });
    }
    await visits(db).insertMany(docs);
    await batches(db).insertOne(batch);
    return json({ batchId: batch._id.toHexString(), imported: batch.imported, skipped: batch.skipped }, 201);
  }

  /* ---- upload history + send queue (super admin only) ---- */
  if (a === 'batches') {
    await requireUser(db, req, 'superadmin');
    const s = await getSettings(db);
    if (!b && m === 'GET') {
      const list = await batches(db).find().sort({ createdAt: -1 }).limit(100).toArray();
      const out = [];
      for (const bt of list) {
        const vs = await visits(db).find({ batchId: bt._id.toHexString() }, { projection: { send: 1 } }).toArray();
        const count = (st: string) => vs.filter((v) => v.send?.status === st).length;
        out.push({
          id: bt._id.toHexString(), fileName: bt.fileName, createdAt: bt.createdAt, createdBy: bt.createdBy,
          imported: bt.imported, skipped: bt.skipped, pending: count('pending'), sent: count('sent'), failed: count('failed'),
        });
      }
      return json(out);
    }
    if (b && ObjectId.isValid(b) && m === 'GET') {
      const bt = await batches(db).findOne({ _id: new ObjectId(b) });
      if (!bt) throw new HttpError(404, 'Upload not found');
      const origin = new URL(req.url).origin;
      const vs = await visits(db).find({ batchId: b }).sort({ createdAt: 1 }).toArray();
      const sentToday = (await visits(db).find({ 'send.status': 'sent', 'send.method': 'auto', 'send.at': { $gte: startOfToday(s.timezone) } } as any, { projection: { _id: 1 } }).toArray()).length;
      return json({
        batch: { id: b, fileName: bt.fileName, createdAt: bt.createdAt, createdBy: bt.createdBy, imported: bt.imported, skipped: bt.skipped },
        items: vs.map((v) => ({ ...visitSummary(v), message: buildMessage(s.messageTemplate || DEFAULT_MESSAGE, v, origin) })),
        sending: { delayMin: s.sendDelayMin, delayMax: s.sendDelayMax, dailyLimit: s.dailySendLimit, stopAfterFailures: s.stopAfterFailures, sentToday },
      });
    }
  }

  /* ---- record a WhatsApp send result (super admin only) ---- */
  if (a === 'visits' && b && c === 'send' && m === 'PUT') {
    const me = await requireUser(db, req, 'superadmin');
    const inp = await body(req);
    const st = String(inp.status);
    if (!['pending', 'sent', 'failed'].includes(st)) throw new HttpError(400, 'Unknown status');
    const send: SendInfo = st === 'pending' ? { status: 'pending' } : {
      status: st as SendInfo['status'], at: new Date(), by: me.username,
      method: inp.method === 'auto' ? 'auto' : 'manual',
      ...(st === 'failed' ? { error: String(inp.error || 'Failed').slice(0, 200) } : {}),
    };
    const r = await visits(db).findOneAndUpdate({ _id: b }, { $set: { send } }, { returnDocument: 'after' });
    if (!r) throw new HttpError(404, 'Visit not found');
    return json({ send });
  }

  /* ---- visits ---- */
  if (a === 'visits') {
    const me = await requireUser(db, req);
    const s = await getSettings(db);
    const today = dateIn(s.timezone);

    if (!b && m === 'POST') {
      const inp = await body(req);
      const date = isDate(inp.date) ? inp.date : null;
      if (!date) throw new HttpError(400, 'Date of visit is required');
      if (date < today) throw new HttpError(400, 'Date of visit cannot be in the past');
      const guests = inp.guests === '' || inp.guests == null ? 1 : Number(inp.guests);
      if (!Number.isInteger(guests) || guests < 1 || guests > 500) throw new HttpError(400, 'Number of guests must be between 1 and 500');
      const phone = normalizePhone(inp.phone, s.countryCode || DEFAULT_COUNTRY_CODE);
      if (phone === null) throw new HttpError(400, 'Mobile number looks wrong');
      let name = String(inp.name || '').trim().slice(0, 100);
      let autoName = false;
      if (!name) {
        name = await autoVisitorName(db, date);
        autoName = true;
      }
      const doc: VisitDoc = {
        _id: randomBytes(16).toString('base64url'),
        name, autoName, guests, phone, date,
        createdAt: new Date(),
        createdBy: { id: me._id.toHexString(), name: me.name, username: me.username },
        scans: [],
      };
      await visits(db).insertOne(doc);
      return json(visitSummary(doc), 201);
    }

    if (!b && m === 'GET') {
      const scope = url.searchParams.get('scope') || 'current';
      const dateF = url.searchParams.get('date');
      const nameF = (url.searchParams.get('name') || '').trim();
      const q: any = {};
      if (nameF) q.name = { $regex: escapeRegex(nameF), $options: 'i' };
      const proj = { name: 1, guests: 1, phone: 1, date: 1, createdAt: 1, createdBy: 1, send: 1, scanCount: { $size: '$scans' } };

      if (scope === 'archive') {
        q.date = { $lt: today };
        if (isDate(dateF)) q.date = dateF < today ? dateF : '__none__';
        const list = await visits(db).find(q, { projection: proj }).sort({ date: -1, createdAt: -1 }).limit(1000).toArray();
        return json({ today, visits: list.map((v: any) => visitSummary(v)) });
      }
      q.date = { $gte: today };
      if (isDate(dateF)) q.date = dateF >= today ? dateF : '__none__';
      const list = await visits(db).find(q, { projection: proj }).sort({ date: 1, createdAt: 1 }).limit(1000).toArray();
      const all = list.map((v: any) => visitSummary(v));
      return json({ today, todayVisits: all.filter((v) => v.date === today), upcoming: all.filter((v) => v.date > today) });
    }

    if (b && m === 'GET') {
      const v = await visits(db).findOne({ _id: b });
      if (!v) throw new HttpError(404, 'Visit not found');
      const { state, windowEnd } = evaluate(v, s, await allGates(db));
      return json({ ...visitSummary(v), scans: v.scans.map(scanRow), state, windowEnd: new Date(windowEnd).toISOString(), timezone: s.timezone });
    }
  }

  throw new HttpError(404, 'Not found');
}

export default async (req: Request, _context: Context) => {
  try {
    return await route(req);
  } catch (e: any) {
    if (e instanceof HttpError) return json({ error: e.message, code: e.code }, e.status);
    console.error(e);
    return json({ error: 'Server error, please try again' }, 500);
  }
};

export const config: Config = { path: '/api/*' };
