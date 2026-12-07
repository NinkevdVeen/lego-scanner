# Development

How the project is built, and how to run and test it locally. For the backend in detail, see [backend.md](backend.md).

## Project structure

```
index.html                   the app (all screens)
css/app.css                  styles, light and dark
js/settings.js               name, script link and passcode, stored on the phone only
js/api.js                    calls the Apps Script, or the demo backend
js/mock-backend.js           demo backend: same answers as the script, rows kept in the browser
js/scanner.js                wrapper around the scanner library
js/app.js                    screen flow
manifest.webmanifest         app name and icons for "Add to Home screen"
icons/                       app icons
apps-script/Code.gs          backend, pasted into the sheet's Apps Script
apps-script/Debug.gs         debug helpers for the Apps Script editor (optional)
apps-script/appsscript.json  script manifest (used by clasp)
apps-script/example.env.js   template for env.js (optional clasp deploys)
scripts/deploy-script.js     optional clasp deploy helper
package.json                 npm scripts: optional clasp deploys and formatting
.editorconfig                basic formatting rules for every editor
.prettierrc.json             Prettier settings (code formatting)
docs/                        user manual, development and backend notes
```

## Scanner library

- Uses [html5-qrcode](https://github.com/mebjas/html5-qrcode) 2.3.8, **loaded from the unpkg CDN** for now (see `index.html`).
- **This may change later.** The library hasn't had a release since April 2023, and loading code from a CDN means trusting that server. Options:
  - copy `html5-qrcode.min.js` into the repo instead of using the CDN
  - switch to [Quagga2](https://github.com/ericblade/quagga2), which is maintained and reads 1D barcodes such as EAN and UPC
  - use Chrome's built-in [BarcodeDetector](https://developer.mozilla.org/docs/Web/API/Barcode_Detection_API) directly (Android with Google Play services), with a library as fallback
- The app already asks html5-qrcode to use BarcodeDetector where the phone supports it.
- All library calls are in `js/scanner.js`, so a switch only touches that file and the `<script>` tag.

## Local development

- Open `index.html` from IntelliJ with **Open in Browser**. It is served on `http://localhost:63342/...`, which counts as a secure context, so the camera works.
- **Demo mode:** leave the script link empty in Settings. Rows are kept in the browser, and a "Simulate a scan" field appears so you can test without a camera.
  - Demo barcodes that are "found": `5702017000001`, `5702017000002`. Any other barcode goes to screen 4.
  - Demo set numbers: `00001`, `00002`, `00003`. These are made up, not real sets.
  - To clear demo rows: in DevTools, run `localStorage.removeItem('lego-scanner-demo-rows')`.
- To test on a phone, connect it by USB and use port forwarding in `chrome://inspect/#devices`, then open the forwarded `localhost` port in Chrome on the phone.
- Test against a copy of the sheet, not the real inventory.

## Backend setup (Apps Script)

The backend is `apps-script/Code.gs`, pasted into the sheet's Apps Script and deployed as a web app. Short version:

1. In the **test** copy of the sheet: **Extensions → Apps Script**, paste in `Code.gs` (and `Debug.gs` as a second file, if you want the debug helpers), save.
2. Add the script property `PASSCODE`, and optionally `BRICKSET_API_KEY` and `BRICKOWL_API_KEY`.
3. Deploy as a web app (execute as **Me**, access **Anyone**) and put the `/exec` link in the app's Settings.

Full setup, the request format, sheet requirements, security notes and troubleshooting: **[backend.md](backend.md)**.

## Updating the backend after a change

**Node, npm and clasp are not needed** to run, test or deploy this project. The manual route always works; the clasp route only saves copy-pasting.

### By hand (no tools needed)

1. Open the sheet's script (**Extensions → Apps Script**).
2. Replace the contents of `Code.gs` (and `Debug.gs`, if you use it) with the files from `apps-script/`, and save.
3. **Deploy → Manage deployments →** pencil **→ Version: New version → Deploy.** The `/exec` link stays the same.

### Optional: with clasp

[clasp](https://github.com/google/clasp) is Google's command-line tool for Apps Script. With it, one command uploads `apps-script/` and updates the existing deployment.

**One-time setup**

1. Install [Node.js](https://nodejs.org/), then clasp: `npm install -g @google/clasp`.
2. Turn on the **Google Apps Script API** at [script.google.com/home/usersettings](https://script.google.com/home/usersettings).
3. Log in: `clasp login` (opens a browser; the login is saved in `~/.clasprc.json`, outside the repo).
4. Copy the settings file and fill in your IDs:
   ```
   cp apps-script/example.env.js apps-script/env.js
   ```
   - `scriptId`: Apps Script editor → **Project Settings** (gear) → **Script ID**
   - `deploymentId`: **Deploy → Manage deployments** → your web app → **Deployment ID**
   - Fill in `test` (the test sheet's script) and, when you're ready, `prod` (the real sheet's script).

`apps-script/env.js` is in `.gitignore`. **Never commit it**: the deployment ID is part of the web app link, which together with the passcode lets anyone add rows.

**Each change**

| Command               | What it does                                                                                                                           |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run push:test`   | Uploads `apps-script/` to the test script. The web app keeps running its deployed version (handy for trying `Debug.gs` in the editor). |
| `npm run deploy:test` | Uploads, then points the test web app at the new code.                                                                                 |
| `npm run deploy:prod` | The same for the real sheet; asks you to type `prod` first.                                                                            |

In IntelliJ: right-click `package.json` → **Show npm Scripts**, then double-click a script to run it.

**Good to know**

- **A push replaces every file in the online script** with the files in `apps-script/`. Anything that only exists in the online editor is removed. Keep all script code in the repo.
- Only `Code.gs`, `Debug.gs` and `appsscript.json` are uploaded (see `apps-script/.claspignore`); `env.js` and the example stay local.
- `appsscript.json` is the script's manifest: time zone, V8 runtime, and the web app settings (execute as the deploying user, access for anyone). A push overwrites the manifest in the online script with this one.
- Script properties (passcode, API keys) are **not** touched by a push.
- The deploy command was renamed in clasp 3 (`deploy` → `create-deployment`); `scripts/deploy-script.js` picks the right one. If updating the deployment fails, the code is still uploaded: finish by hand with step 3 above.
- clasp describes itself as "not an officially supported Google product", though Google's Apps Script documentation covers it.

## Formatting

The project uses [EditorConfig](https://editorconfig.org/) for the basics (2 spaces, LF line endings, UTF-8, final newline) and [Prettier](https://prettier.io/) for code style (single quotes, semicolons, trailing commas, 100 characters per line). Like clasp, Prettier is optional: the app works without Node.

- `.editorconfig`: read by IntelliJ (and most editors) without a plugin.
- `.prettierrc.json`: Prettier's settings. `*.gs` files are formatted as JavaScript.
- `.prettierignore`: files Prettier leaves alone (icons, `node_modules/`, `package-lock.json`, your `env.js`).

**One-time setup**

1. Install Node.js (if you haven't for clasp).
2. In the project folder: `npm install` (installs Prettier from `package.json`).
3. IntelliJ: **Settings → Languages & Frameworks → JavaScript → Prettier** → **Automatic Prettier configuration**, and tick **Run on save**. In **Run for files**, include `gs` and `md`, for example `**/*.{js,gs,css,html,json,md}`.

**Commands**

| Command                | What it does                                   |
| ---------------------- | ---------------------------------------------- |
| `npm run format`       | Formats every file Prettier knows              |
| `npm run format:check` | Only checks; lists files that aren't formatted |

In IntelliJ you can also use **Reformat with Prettier** on a file or folder.
