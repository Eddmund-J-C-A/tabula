# Scribae Tabula

Sheets (`tabula.html`), Docs (`docs.html`), a launcher (`index.html`) and an admin console (`admin.html`) on GitHub Pages,
with an optional free backend on Cloudflare (`cloudflare/`) for accounts, per-user Drive, API keys and credits.

## Backend setup (Cloudflare, free, no card)
Run these in a terminal inside the `cloudflare/` folder. You need Node.js on your computer.
1. Create a free account at dash.cloudflare.com and verify your email.
2. `npx wrangler login` (authorise in the browser).
3. `npx wrangler d1 create scribae`, then copy the `database_id` it prints into `wrangler.toml`.
4. In `wrangler.toml` set `ALLOWED_ORIGINS` to your site's origin, e.g. `https://yourname.github.io` (no path, no trailing slash; comma-separate several).
5. `npx wrangler deploy`. The first time it may ask you to pick a `workers.dev` name. It prints your API address.
6. Secrets (paste a value when asked):
   - `node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"` to make a random value, then `npx wrangler secret put SESSION_SECRET`
   - `npx wrangler secret put SETUP_CODE` (any code you choose; it only lets you create the first admin)
7. Open `<your address>/api/ping`. You should see `{"ok":1,"open":true,"setup":true}` (this also creates the tables).
8. Put the address in `config.js` (`api:'https://scribae-api.<you>.workers.dev'`), commit and push.
9. Open `admin.html` on your site and use "Create the first admin" with your setup code. Afterwards you can run `npx wrangler secret delete SETUP_CODE`.

## Running it
- Update the backend: edit `worker.js`, run `npx wrangler deploy`.
- Logs: `npx wrangler tail`.
- Backup: `npx wrangler d1 export scribae --remote --output=backup.sql` (do this regularly).
- Keep `SESSION_SECRET` the same. Changing it signs everyone out and drops undelivered keys.

## How it works
- Passwords are stretched in the browser (PBKDF2, 600,000 rounds). The Worker only receives that derived key and stores a cheap hash of it, which keeps it inside the free plan's CPU limit. Nobody, including admins, can read passwords. Admin "Reset password" issues a one-time code valid for 24 hours; the user enters it under "Reset with code" in the sign-in box.
- Each user's files are stored under their own id. Free-plan limits: 100,000 requests a day, Sheets/Docs up to about 1.2 MB, other files up to 10 MB (sent in 256 KB parts), 50 MB per user (change `QUOTA` and `MAXF` at the top of `worker.js`), hourly scheduled jobs.
- **Credits** are a per-user balance. The admin grants them (once or on a schedule); an integration spends them with `POST /api/credits/spend {amount}` using a key with the `credits` permission.
- **API keys** (`scr_...`) are created by each user (Account > API keys) with read / write / credits permissions and an optional expiry. They work on `/api/files`, `/api/me` (read) and `/api/credits/spend` only. Only a hash is stored, so a key is shown once. Never put a key in a public site; each person pastes their own into an integration.
- **Key delivery:** the admin can deliver every active user a fresh read/write key now or every N days. It waits, encrypted, in the user's inbox until they view and dismiss it; the admin never sees key values.
- Launcher: `index.html` is the start page. Its Admin link only appears for signed-in admins.

## Drive and the launcher
- `index.html` lists **every** file in your Drive (docs and sheets together) with filter, search, Export, Delete and Import. Clicking a file opens it in the right app.
- Where files live: in your account when you are signed in, otherwise in this browser. After signing in, the launcher offers to move browser-only files into your account.
- Inside Docs or Sheets, Drive → "Save changes" updates the open file; "Save as new file" makes another one. Starting a New document or opening a file from your computer unlinks it, so it can never overwrite an earlier Drive file by accident.
- Export: "Original file" downloads the native file straight away; other formats (Excel, ODS, CSV, Word, text...) open the file in the matching app, which converts it.
- Import: native `.tabula.json` / `.scribae-doc.json` files go straight into Drive. Spreadsheets (`.csv .tsv .xlsx .xls .ods`) and documents (`.docx .html .md .txt`) are opened by the right app, which saves them to Drive. Mixed selections finish from the banner on the launcher.

## Folders, any file, and credit costs
- **Folders and any file type.** The Drive holds Sheets, Docs, folders and any other file. In the launcher: New folder, Upload (files stay exactly as they are), Upload folder (keeps the structure), and drag and drop onto the file list. Rows have Export or Download, and More (Rename, Move to..., Delete). Clicking a stored image, PDF, text, audio or video file previews it. **Import** is different from Upload: it converts spreadsheets and documents into editable Sheets and Docs.
- **Saving keeps the folder.** "Save as new file" in an app puts the copy next to the original.
- **Credit costs (admin console > Credit costs).** Switch charging on, then set for each kind of item (Sheets, Docs, Folders, Images, Video, Audio, PDF, Archives, Text and code, Other) a price per new item and a price per MB (rounded up to a whole credit). Saving an existing Sheet or Doc is charged only for **growth** beyond what has already been paid for: the admin sets credits per MB of growth and the minimum growth (KB) that triggers a charge. Shrinking is free, regrowing to a size already paid for is free, and many small saves cannot dodge the charge. Admins are never charged, and browser-only (local mode) files are free. If a save fails after the charge, the credits are handed back.
- **Chats between users (reserved).** The admin can already set a price per chat message. `POST /api/pricing/quote {"type":"chat"}` returns it, and `paying()` in `worker.js` is the helper a future chat endpoint will use to charge it.
- Users see the prices and their recent charges under Account > Credits; the admin sees every charge under "Recent credit use". Uploads check the price first and stop before sending data if the balance is too low.
- **Upgrading an existing deployment:** run `npx wrangler deploy`. The database upgrades itself the first time the site loads.

## API Drive viewer
`api-drive.html` connects with an API key (no sign-in) to browse a Drive: folders, previews, downloads, and "open a private copy" in Sheets or Docs. A key with `write` permission also gets upload, new folder, rename, move and delete. Uploads made with a key are charged to the key's owner.

## Folder-limited API keys and the Chronicle add-on
- **Limit a key to one folder** (Account > API keys > "Limit this key to one folder"). Such a key sees only that folder and what is inside it, and can read, upload, rename, move and delete only there. It cannot touch anything else in the Drive, cannot create items at the top level, and cannot delete or rename its own folder. Use one for every add-on or outside app, so a leaked key exposes one folder, not everything.
- **Pages with the origin `null`** (add-ons loaded from a `data:` address, such as the Chronicle add-on) are allowed by adding `null` to `ALLOWED_ORIGINS` in `wrangler.toml`, e.g. `"https://YOURNAME.github.io,null"`. Every request still needs a key.
- **Scriptorium Drive add-on for "Chronicle of the Thumb of Maltos"** lives in `addons-source/scriptorium-drive/`. It backs up and restores the timeline and articles through a folder-limited key. Setup, install and safety notes are in `addons-source/Scriptorium-Drive-add-on-guide.md`.

## Integrating another app
- Embed `tabula.html` / `docs.html` in an iframe and list your site in `embedOrigins` (config.js). Send `{scribae:'open',content,name}` or `{scribae:'get'}`; replies are `{scribae:'doc',kind,name,content}`.
- REST API (Bearer session token or API key): `/api/me`, `/api/files` (GET/POST), `/api/files/:id` (GET/DELETE), `/api/credits/spend` (POST). Files are `{id,name,kind:'sheet'|'doc',content}` where content is the native JSON.

## Offline
Open the site once online, then Install / Add to Home Screen. A service worker caches the app. Drop `xlsx.full.min.js` (SheetJS 0.18.5) next to the files for a fully self-contained copy.

## legacy/
`legacy/server.js` is the earlier Node server for a VPS. It does not speak the new browser-side password protocol, so don't use it with these pages.
