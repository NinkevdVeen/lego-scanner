# Development

How the project is built, and how to run and test it locally. For the backend in detail, see [backend.md](backend.md).

## Project structure

```
index.html            the app (all screens)
css/app.css           styles, light and dark
js/settings.js        name, script link and passcode, stored on the phone only
js/api.js             calls the Apps Script, or the demo backend
js/mock-backend.js    demo backend: same answers as the script, rows kept in the browser
js/scanner.js         wrapper around the scanner library
js/app.js             screen flow
manifest.webmanifest  app name and icons for "Add to Home screen"
icons/                app icons
apps-script/Code.gs   backend, pasted into the sheet's Apps Script
docs/                 user manual, development and backend notes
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

1. In the **test** copy of the sheet: **Extensions → Apps Script**, paste in `Code.gs`, save.
2. Add the script property `PASSCODE`, and optionally `BRICKSET_API_KEY` and `BRICKOWL_API_KEY`.
3. Deploy as a web app (execute as **Me**, access **Anyone**) and put the `/exec` link in the app's Settings.

Full setup, the request format, sheet requirements, security notes and troubleshooting: **[backend.md](backend.md)**.
