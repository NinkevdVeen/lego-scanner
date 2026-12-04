# LEGO Scanner

A small web app for building an inventory of a private LEGO collection, for insurance purposes. It runs in Chrome on Android, scans the barcode on a LEGO box with the phone camera, and saves it to a private Google Sheet through a Google Apps Script.

Status: in progress. Scanning, the duplicate check, New/Opened and manual entry work, and can be tried in **demo mode** without a sheet. Set names and prices are looked up through Brickset and Brick Owl (needs API keys).

## How it fits together

- **This repo:** static HTML and JavaScript, published with GitHub Pages (HTTPS, which the camera needs).
- **Google Sheet:** the database. Private, shared only with the people who use the app.
- **Apps Script:** attached to the sheet. Receives scans, checks for duplicates, writes rows.

## Never commit

This repository is public. Keep these out of it:

- the Apps Script web app link
- the passcode
- API keys (Brickset, Brick Owl)
- any collection data, receipts or photos

The link and passcode are entered once in the app's settings screen on each phone. API keys live in the script's properties.

-----

## Documentation

- **[User manual](docs/user-manual.md):** setting up the app on a phone and scanning boxes.
- **[Development](docs/development.md):** project structure, scanner library, local testing and backend setup.
- **[Backend](docs/backend.md):** how `Code.gs` works, its requests, security notes and troubleshooting.
