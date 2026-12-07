# Guest Pass

Visitor QR pass system: Angular front end + a Netlify Function API backed by MongoDB.

## What's inside

| Path | What it is |
| --- | --- |
| `/` | Front: checkpoint scanner (camera, or scan from a photo) |
| `/v/<id>` | Visitor pass page: records a scan, shows visitor details, scan table and time remaining |
| `/admin` | Admin panel: new guest entry → QR pass → share on WhatsApp |
| `/admin/visits` | Today's + upcoming visits (with creator), filter by name/date, link to archive |
| `/admin/visits/archive` | Past visits (move here automatically once the date passes) |
| `/admin/devices` | Admins & super admin: manage gates (name + order); pair devices to a gate, edit, remove, unblock |
| `/pair?code=…` | Opened by a pairing QR to authorize a device |
| `/admin/bulk` | Super admin only: upload a visitor sheet (Excel/CSV), preview, import; upload history |
| `/admin/bulk/<id>` | Super admin only: send queue – manual "Send" per visitor, or Auto-send through the Chrome extension |
| `/admin/admins` | Super admin only: add / remove admins, reset passwords |
| `/admin/settings` | Super admin only: validity hours, timezone, checkpoint PIN |
| `netlify/functions/api.mts` | The whole API, served at `/api/*` |

## Rules

- **Guest name** blank → `Visitor(n)` (n counts up per visit date).
- **Number of guests** blank → 1.
- **Date** is required: Today (default), Tomorrow, or a calendar date. Past dates are refused.
- **Gates** decide how many scans a pass gets: one per gate step, in order. Gates sharing an order number are alternatives for the same step (e.g. two entrance gates both set to 1).
- **Validity hours** (blank = unlimited) is a global setting, applied at scan time.
- The pass can first be scanned **only on its visit date**. The validity clock starts at the first scan. With no hour limit, the pass works until the end of the visit date.
- A pass is accepted **once per gate step**. Scanning at a later gate before an earlier one is refused ("wrong gate"); scanning again at a gate already passed is refused ("already used"). The same device re-scanning within 30 seconds shows a warning instead of a second entry.
- "Today" is calculated in the timezone set in Settings (default `Asia/Kolkata`).

## Who can scan

- Only **paired devices** can scan, and every device is assigned to one gate. An admin creates a pairing code on the Gates & devices page (single use, valid 10 minutes); the checkpoint phone scans the pairing QR or types the code. The device keeps a secret key in its browser; the server stores only its hash. Removing a device revokes it immediately.
- Optional **checkpoint PIN** (Settings, super admin): paired devices must also enter the PIN. It stays unlocked until 30 minutes pass without a scan, or until staff tap Lock. 5 wrong attempts lock the device for 15 minutes (admins can unblock it). Changing the PIN re-locks every device.
- A paired, unlocked device records the scan immediately if the pass is due at its gate. Each scan stores the gate, device and assigned person.
- Anyone else opening a pass link (e.g. the guest with their own camera) sees only a neutral "Visitor pass" page; nothing is recorded.

## Bulk upload & WhatsApp sending (super admin)

- **Sheet:** columns *Name, Mobile, Total guests, Date of visit* (any order; a template is on the page). Only the date is required.
  Mobile numbers without a country code get the default from Settings (91). Dates: Excel dates, `30-11-2026`, `2026-11-30`, `30 Nov 2026`.
  Max 500 rows per upload. Rows with errors, past dates or duplicates (same mobile + date as an existing pass or an earlier row) are skipped.
- **Message:** set in Settings → WhatsApp sending, with `{name}`, `{date}`, `{guests}` and `{link}` (required). The link opens the
  visitor's own QR pass card (with *Save image*); opening it never records a scan.
- **Send queue:** "Send" opens the chat with the message typed in (WhatsApp Web on computers, the app on phones) and marks it sent.
- **Auto-send:** needs the bundled Chrome extension (`/extension`, downloadable from the send queue page). Random delay between
  messages, daily limit and pause-after-failures are in Settings. WhatsApp does not allow automated sending; the sending number
  can be restricted, so use a dedicated number and sensible limits.

## Environment variables (set in Netlify → Site configuration → Environment variables)

| Name | Required | Notes |
| --- | --- | --- |
| `MONGODB_URI` | yes | e.g. `mongodb+srv://user:pass@cluster.xxxx.mongodb.net/?retryWrites=true&w=majority` |
| `MONGODB_DB` | no | database name, default `guestpass` |
| `JWT_SECRET` | yes | long random string (e.g. `openssl rand -hex 32`) |
| `SUPERADMIN_USERNAME` | yes (first run) | the single super admin is created from these on the first request |
| `SUPERADMIN_PASSWORD` | yes (first run) | can be changed later in Settings → Change my password |

If you use MongoDB Atlas, allow access from anywhere (`0.0.0.0/0`) in Network Access, because Netlify Functions don't have fixed IPs.

Collections are created automatically: `users`, `visits`, `settings`, `counters`, `gates`, `devices`, `pairings`, `batches`.

## Deploy to Netlify

1. Push this folder to a Git repo and import it in Netlify (or run `netlify deploy --build --prod`).
2. Build settings come from `netlify.toml` (`npm run build`, publish `dist/guestpass/browser`).
3. Add the environment variables above, then redeploy.
4. Open `/admin`, log in with the super admin account and create admins.

## Local development

```bash
npm install
npm install -g netlify-cli
cp .env.example .env   # fill in values
netlify dev            # Angular + /api on http://localhost:8888
```

## WhatsApp sharing

On phones, **Share on WhatsApp** opens the share sheet with the QR pass image attached. On desktop, the image is downloaded and a WhatsApp chat opens (to the guest's number if one was entered, including country code); you attach the image there.
