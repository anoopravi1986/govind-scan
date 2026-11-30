import type { Config, Context } from '@netlify/functions';
import { MongoClient, ObjectId, type Db } from 'mongodb';
import { createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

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
interface Scan { at: Date }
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
}
interface SettingsDoc {
  _id: 'global';
  maxScans: number | null;
  validityHours: number | null;
  timezone: string;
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
  return s ?? { _id: 'global', maxScans: null, validityHours: null, timezone: DEFAULT_TZ };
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
  constructor(status: number, message: string) { super(message); this.status = status; }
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

function visitSummary(v: VisitDoc & { scanCount?: number }) {
  return {
    id: v._id, name: v.name, guests: v.guests, phone: v.phone, date: v.date,
    createdAt: v.createdAt, createdBy: v.createdBy,
    scanCount: v.scanCount ?? v.scans?.length ?? 0,
  };
}

/* ------------------------- pass / scan logic ----------------------- */

type PassState = 'not_yet' | 'active' | 'expired' | 'completed';

function evaluate(v: VisitDoc, s: SettingsDoc, now = Date.now()) {
  const tz = s.timezone;
  const today = dateIn(tz, new Date(now));
  const first = v.scans[0];
  const windowEnd =
    first && s.validityHours ? first.at.getTime() + s.validityHours * 3_600_000 : endOfDay(v.date, tz);
  let state: PassState;
  if (s.maxScans && v.scans.length >= s.maxScans) state = 'completed';
  else if (!first && today < v.date) state = 'not_yet';
  else if (!first && today > v.date) state = 'expired';
  else if (now >= windowEnd) state = 'expired';
  else state = 'active';
  return { state, windowEnd, today };
}

function passView(v: VisitDoc, s: SettingsDoc, result: 'recorded' | 'duplicate' | 'rejected' | 'viewed') {
  const { state, windowEnd } = evaluate(v, s);
  return {
    result,
    state,
    visit: { name: v.name, guests: v.guests, date: v.date },
    scans: v.scans.map((x, i) => ({ n: i + 1, at: x.at })),
    maxScans: s.maxScans,
    validityHours: s.validityHours,
    windowEnd: new Date(windowEnd).toISOString(),
    timezone: s.timezone,
    serverNow: new Date().toISOString(),
  };
}

async function recordScan(db: Db, id: string) {
  const s = await getSettings(db);
  for (let attempt = 0; attempt < 5; attempt++) {
    const v = await visits(db).findOne({ _id: id });
    if (!v) throw new HttpError(404, 'This QR code is not valid');
    const now = Date.now();
    const { state } = evaluate(v, s, now);
    if (state !== 'active') return passView(v, s, 'rejected');
    const last = v.scans[v.scans.length - 1];
    if (last && now - last.at.getTime() < DUPLICATE_WINDOW_MS) return passView(v, s, 'duplicate');

    // Optimistic concurrency: only push if nobody else pushed since we read.
    const n = v.scans.length;
    const res = await visits(db).findOneAndUpdate(
      { _id: id, [`scans.${n}`]: { $exists: false } } as any,
      { $push: { scans: { at: new Date(now) } } },
      { returnDocument: 'after' },
    );
    if (res) return passView(res, s, 'recorded');
  }
  throw new HttpError(409, 'Busy, please scan again');
}

/* ----------------------------- routes ------------------------------ */

async function route(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const parts = url.pathname.replace(/^\/api\/?/, '').split('/').filter(Boolean);
  const m = req.method.toUpperCase();
  const [a, b, c] = parts;

  if (a === 'health') return json({ ok: true });

  const db = await getDb();

  /* ---- public: scanning ---- */
  if (a === 'scan' && b) {
    if (m === 'POST') return json(await recordScan(db, b));
    if (m === 'GET') {
      const v = await visits(db).findOne({ _id: b });
      if (!v) throw new HttpError(404, 'This QR code is not valid');
      return json(passView(v, await getSettings(db), 'viewed'));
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
      return json({ maxScans: s.maxScans, validityHours: s.validityHours, timezone: s.timezone, today, tomorrow: addDays(today, 1) });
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
      const doc = {
        maxScans: num(inp.maxScans, 'Number of scans', true),
        validityHours: num(inp.validityHours, 'Validity hours', false),
        timezone, updatedAt: new Date(), updatedBy: me.username,
      };
      await settingsCol(db).updateOne({ _id: 'global' }, { $set: doc }, { upsert: true });
      return json({ ...doc });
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
      const phone = String(inp.phone || '').replace(/[^\d+]/g, '');
      let name = String(inp.name || '').trim().slice(0, 100);
      let autoName = false;
      if (!name) {
        const ctr = await counters(db).findOneAndUpdate(
          { _id: `visitor:${date}` }, { $inc: { seq: 1 } }, { upsert: true, returnDocument: 'after' },
        );
        name = `Visitor(${ctr?.seq ?? 1})`;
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
      const proj = { name: 1, guests: 1, phone: 1, date: 1, createdAt: 1, createdBy: 1, scanCount: { $size: '$scans' } };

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
      const { state, windowEnd } = evaluate(v, s);
      return json({ ...visitSummary(v), scans: v.scans.map((x, i) => ({ n: i + 1, at: x.at })), state, windowEnd: new Date(windowEnd).toISOString(), maxScans: s.maxScans, timezone: s.timezone });
    }
  }

  throw new HttpError(404, 'Not found');
}

export default async (req: Request, _context: Context) => {
  try {
    return await route(req);
  } catch (e: any) {
    if (e instanceof HttpError) return json({ error: e.message }, e.status);
    console.error(e);
    return json({ error: 'Server error, please try again' }, 500);
  }
};

export const config: Config = { path: '/api/*' };
