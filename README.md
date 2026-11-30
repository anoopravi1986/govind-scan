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
| `/admin/devices` | Admins & super admin: pair checkpoint devices, see details, edit, remove, unblock |
| `/pair?code=…` | Opened by a pairing QR to authorize a device |
| `/admin/admins` | Super admin only: add / remove admins, reset passwords |
| `/admin/settings` | Super admin only: scans per QR, validity hours, timezone, checkpoint PIN |
| `netlify/functions/api.mts` | The whole API, served at `/api/*` |

## Rules

- **Guest name** blank → `Visitor(n)` (n counts up per visit date).
- **Number of guests** blank → 1.
- **Date** is required: Today (default), Tomorrow, or a calendar date. Past dates are refused.
- **Scans per QR** (blank = unlimited) and **validity hours** (blank = unlimited) are global settings, applied at scan time.
- The pass can first be scanned **only on its visit date**. The validity clock starts at the first scan. With no hour limit, the pass works until the end of the visit date.
- Repeat scans within 30 seconds (e.g. a double scan or a page refresh) are not counted twice.
- "Today" is calculated in the timezone set in Settings (default `Asia/Kolkata`).

## Who can scan

- Only **paired devices** can scan. An admin creates a pairing code on the Devices page (single use, valid 10 minutes); the checkpoint phone scans the pairing QR or types the code. The device keeps a secret key in its browser; the server stores only its hash. Removing a device revokes it immediately.
- Optional **checkpoint PIN** (Settings, super admin): paired devices must also enter the PIN. It stays unlocked until 30 minutes pass without a scan, or until staff tap Lock. 5 wrong attempts lock the device for 15 minutes (admins can unblock it). Changing the PIN re-locks every device.
- A paired, unlocked device records the scan immediately. Each scan stores the device, checkpoint and assigned person.
- Anyone else opening a pass link (e.g. the guest with their own camera) sees only a neutral "Visitor pass" page; nothing is recorded.

## Environment variables (set in Netlify → Site configuration → Environment variables)

| Name | Required | Notes |
| --- | --- | --- |
| `MONGODB_URI` | yes | e.g. `mongodb+srv://user:pass@cluster.xxxx.mongodb.net/?retryWrites=true&w=majority` |
| `MONGODB_DB` | no | database name, default `guestpass` |
| `JWT_SECRET` | yes | long random string (e.g. `openssl rand -hex 32`) |
| `SUPERADMIN_USERNAME` | yes (first run) | the single super admin is created from these on the first request |
| `SUPERADMIN_PASSWORD` | yes (first run) | can be changed later in Settings → Change my password |

If you use MongoDB Atlas, allow access from anywhere (`0.0.0.0/0`) in Network Access, because Netlify Functions don't have fixed IPs.

Collections are created automatically: `users`, `visits`, `settings`, `counters`, `devices`, `pairings`.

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
