# SendToPhone PWA

Standalone **Next.js App Router PWA + Vercel Blob + Daily Cleanup Cron** companion for ClipCat AI.
Designed to live in its own GitHub repository and deploy directly to **Vercel Hobby (free tier)**.

---

## Features

- **Direct Client-to-Blob Uploads**: PC reel creator sends MP4s straight to Vercel Blob (`multipart: true` automatically for files >100 MB), never passing video bytes through Vercel Serverless Functions (bypasses the 4.5 MB limit with zero upload data transfer billing).
- **Android Home-Screen PWA**: Includes `manifest.webmanifest`, `192x192` & `512x512` PNG icons, and a service worker (`public/sw.js`) that never caches videos or API routes.
- **Passcode Auth**: Server-verified passcode login with signed `HttpOnly` cookie required for listing and deleting clips.
- **Fresh-Tap Instagram Share + SHA-256 Check**: Fetches the untouched MP4 on clip open with live progress, verifies its `SHA-256` against the PC manifest, checks `navigator.canShare({ files: [file] })`, and enables one-tap **Share to Instagram** alongside **Copy caption**, **Download MP4**, and **Delete now**.
- **Storage Guard (900 MB / 1 GB Hobby Limit)**: Checks total Blob usage on demand before upload (no polling) and warns before deleting oldest clips.
- **Auto-Delete After 7 Days**: `vercel.json` runs `GET /api/cron/cleanup` daily (`0 3 * * *` UTC), deleting both `.mp4` and `.json` blobs older than `CLIP_TTL_DAYS` (default `7`). Cloud-only deletion; your PC files remain untouched.

---

## 1. Environment Variables

Copy `.env.example` to `.env.local` for local testing, and set the same variables in **Vercel Project Settings -> Environment Variables**:

| Variable | Description |
| :--- | :--- |
| `BLOB_READ_WRITE_TOKEN` | Token from **Vercel Storage -> Create Blob Store (Public access)** |
| `PWA_PASSCODE` | Passcode you enter on Android to unlock the PWA |
| `UPLOAD_SECRET` | Random shared secret required by `/api/upload-token`, `/api/storage`, `/api/clips/register` |
| `SESSION_SECRET` | Random 32+ char secret for signing the PWA `HttpOnly` session cookie |
| `CRON_SECRET` | Bearer secret sent automatically by Vercel Cron to `/api/cron/cleanup` |
| `ALLOWED_LOCAL_ORIGIN` | Allowed localhost origins for CORS (default: `http://localhost:3000,http://127.0.0.1:3000`) |
| `CLIP_TTL_DAYS` | Days before cron deletes cloud clips (`7` for production; e.g. `0.001` temporarily for cron testing) |

---

## 2. Deploy `SendToPhone` to Vercel Hobby

1. Push the `SendToPhone/` folder to its own GitHub repository.
2. Import that repo into **Vercel** (Hobby plan, Root Directory `.`).
3. Create a **Vercel Blob** store (`Public` access mode; URLs use unguessable random suffixes and metadata/actions stay behind passcode auth) and attach it to the project so `BLOB_READ_WRITE_TOKEN` is provisioned.
4. Set `PWA_PASSCODE`, `UPLOAD_SECRET`, `SESSION_SECRET`, `CRON_SECRET`, `ALLOWED_LOCAL_ORIGIN`, and `CLIP_TTL_DAYS=7` in Vercel Environment Variables.
5. Deploy. Note the deployed HTTPS URL (e.g. `https://send-to-phone-abc.vercel.app`).

---

## 3. Connect Your Local PC Reel Creator

In `apps/web/.env.local` (or the root `Vir/.env` file), add:

```env
SEND_TO_PHONE_PWA_URL=https://send-to-phone-abc.vercel.app
SEND_TO_PHONE_SECRET=<exact same value as UPLOAD_SECRET on Vercel>
```

Restart `apps/web` (`pnpm --dir apps/web dev` or `build && start`). Every rendered clip in **Studio 1**, **Studio 2**, and **Export & Files** now shows a **Send to phone** button with a caption box, 900 MB storage guard, upload progress, and retry.

> Secrets stay strictly inside server-side Next.js route handlers (`apps/web/src/app/api/send-to-phone/*`) and are never exposed to the browser bundle.

---

## 4. Install on Android & Post to Instagram

1. Open your deployed `https://...vercel.app` URL in **Chrome on Android**.
2. Enter your `PWA_PASSCODE` to unlock.
3. Tap the browser menu (`⋮`) -> **Add to Home screen** / **Install app**.
4. Open a synced clip to fetch the original MP4 (`SHA-256 Verified`), tap **Share to Instagram**, and pick **Reels** or **Stories**. (If you also added a caption, it is copied automatically to your clipboard for pasting into Instagram.)

---

## 5. Testing Daily Cleanup & Verification Locally

Run the built-in unit tests in `SendToPhone/`:

```bash
pnpm --dir SendToPhone test
```

To verify the 7-day cleanup against your deployed Blob store manually:
1. Temporarily set `CLIP_TTL_DAYS=0.001` (~86 seconds) on Vercel and redeploy.
2. Upload a test clip from your PC, wait ~2 minutes, then trigger the cron endpoint with `CRON_SECRET`:
   ```bash
   curl -H "Authorization: Bearer YOUR_CRON_SECRET" https://send-to-phone-abc.vercel.app/api/cron/cleanup
   ```
3. Confirm both `.mp4` and `.json` files are deleted, then set `CLIP_TTL_DAYS=7` back and redeploy.
