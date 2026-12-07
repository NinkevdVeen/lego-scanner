# Apps Script backend (`apps-script/Code.gs`)

The backend for LEGO Scanner. It runs as a Google Apps Script **bound to the inventory spreadsheet**, receives requests from the app, and reads and writes rows in the sheet. There is no other server.

Useful for anyone who wants a Google Sheet as a small database behind a static web page.

## What it does

- Accepts `POST` requests from the app, with a JSON body sent as `text/plain`.
- Rejects every request without the right passcode.
- Saves one row per scanned box in the `Inventory` tab.
- Checks for duplicates before saving, while holding a lock, so two phones can't both add a "first" copy.
- Looks up the set name, price and picture: first in the `Catalogue` tab, then through Brick Owl (barcode → set number) and Brickset (set number → details).
- Updates a row later with a set number, or with the details from the saved screen (condition, contents, purchase, storage, notes).
- Removes a box again when the person who saved it cancels within 15 minutes.
- Builds a `Summary` tab with counts, totals and what's still missing.

## Setup

1. Open the spreadsheet (use a **test copy** while developing) → **Extensions → Apps Script**.
2. Replace the contents of `Code.gs` with [`apps-script/Code.gs`](../apps-script/Code.gs) from this repo, and save.
3. **Project Settings → Script properties → Add script property:**
   - `PASSCODE` (required): a long passcode you choose. The app must send it with every request.
   - `BRICKSET_API_KEY` (optional): your [Brickset API key](https://brickset.com/article/52666/brickset-web-services). Needed for set names, prices and pictures.
   - `BRICKOWL_API_KEY` (optional): your [Brick Owl API key](https://www.brickowl.com/api_docs). Needed to look up barcodes that aren't in the catalogue.
   - `SHEET_ID` (optional): only needed if the script is _not_ bound to the sheet (a standalone script). Use the ID from the sheet's URL.

   Without the two API keys the app still works: boxes are saved, but names and prices stay empty.

   The script also stores `BRICKOWL_MAP_UPDATED` itself (when the Brick Owl map was last downloaded).

4. **Deploy → New deployment →** type **Web app**:
   - Execute as: **Me**
   - Who has access: **Anyone**
5. **Deploy**, then allow the permissions. Google may show a warning because the script isn't verified; for your own script, continue via **Advanced**.
6. Copy the web app link (ends in `/exec`) and enter it, with the passcode and a name, in the app's Settings. **Test connection** should show the sheet's name.

### After changing the code

**Deploy → Manage deployments →** edit (pencil) → **Version: New version → Deploy**. The `/exec` link stays the same. Saving the code alone does **not** update what the link runs.

To skip the copy-pasting, see the optional clasp route in [development.md](development.md#updating-the-backend-after-a-change).

### Debug helpers

`apps-script/Debug.gs` has `debugLookup()`: paste it in as a second script file, set a barcode at the top, run it from the editor and read the **Execution log**. It walks through the properties, the Brickset key and usage, the Catalogue cache, Brick Owl, the BrickOwlMap tab and Brickset, and never logs keys.

## Sheet requirements

The script finds columns **by header name** in row 1, so their order doesn't matter and extra columns are fine.

**`Inventory` tab**, required headers:

```
item_id, scanned_at, scanned_by, barcode, copy_number, condition, set_number,
name, theme, release_year, pieces, minifigs, retail_price_eur, image_url,
brickset_url, lookup_status, status
```

If any are missing, every request returns an error naming them.

**`Catalogue` tab** (created automatically): a cache of sets the script has looked up, so a second copy or a retry doesn't call Brickset again. It only holds sets that were scanned; the script never downloads Brickset's whole catalogue. Headers:

```
ean, upc, set_number, name, theme, year, pieces, minifigs, retail_price_eur,
image_url, brickset_url, brickowl_id
```

Missing headers are added automatically. Set numbers use Brickset's format with a variant (`75192-1`); a typed `75192` matches `75192-1`.

**`BrickOwlMap` tab** (hidden, created by the script): Brick Owl ID → set number, downloaded from Brick Owl.

## Requests

Every request is a `POST` to the `/exec` link with a JSON body:

```json
{ "action": "scan", "passcode": "…", "name": "Ninke", "barcode": "5702017000001" }
```

It is sent with `Content-Type: text/plain` so the browser doesn't send a CORS preflight, which Apps Script web apps don't answer. The script reads the body from `e.postData.contents`.

| Action      | Extra fields                                           | Answer                                                                                                                                                                                                                                                     |
| ----------- | ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ping`      | none                                                   | `{ status: "ok", sheet: "<spreadsheet name>", sheetUrl: "<spreadsheet link>" }`. The app uses `sheetUrl` for its **Open sheet** link and keeps it on the phone, not in the repo. It asks once per script link, and again when Settings are opened or saved |
| `scan`      | `barcode` **or** `setNumber`, optional `confirm: true` | `duplicate` (see below) or `{ status: "saved", item }`                                                                                                                                                                                                     |
| `setNumber` | `itemId`, `setNumber`                                  | `{ status: "saved", item }`                                                                                                                                                                                                                                |
| `details`   | `itemId`, `details` (see below)                        | `{ status: "ok", saved: [...], skipped: [...] }`                                                                                                                                                                                                           |
| `condition` | `itemId`, `condition` (`new`, `opened` or `bagged`)    | `{ status: "ok" }` (older app versions; the app now uses `details`)                                                                                                                                                                                        |
| `undo`      | `itemId`                                               | `{ status: "ok", removed: true }`, or `removed: false` if the row was already gone                                                                                                                                                                         |

Errors come back as `{ status: "error", message }`; a wrong passcode adds `code: "auth"`. The HTTP status is 200 either way, so the app checks `status`.

### `scan` in detail

1. Takes the script lock (waits up to 15 seconds, then answers "busy").
2. Looks for existing rows:
   - with a **barcode**: rows with the same barcode. A 13-digit EAN starting with `0` counts as the same code as the 12-digit UPC-A without it.
   - with only a **set number** (typed by hand): rows with the same `set_number`.
3. If there are matches and `confirm` isn't `true`, it saves nothing and answers:
   ```json
   { "status": "duplicate", "count": 1, "lastBy": "Ninke", "name": "…", "setNumber": "…" }
   ```
   The app asks "Store it again?" and repeats the request with `confirm: true` on YES.
4. Otherwise it appends a row:
   - `item_id`: `Utilities.getUuid()`
   - `scanned_at`: now; `scanned_by`: the `name` sent by the app
   - `copy_number`: number of matches + 1
   - set details from the lookups (see [Set names and prices](#set-names-and-prices)), if found
   - `lookup_status`: `found`, `not found`, or `typed by hand`
   - `status`: `owned`
5. Answers with the saved item:
   ```json
   {
     "status": "saved",
     "item": {
       "itemId": "…",
       "barcode": "…",
       "setNumber": "…",
       "name": "…",
       "retailPriceEur": 19.99,
       "imageUrl": "…",
       "bricksetUrl": "…",
       "copyNumber": 1,
       "lookupStatus": "found",
       "condition": "",
       "source": "catalogue",
       "boid": ""
     }
   }
   ```

`barcode` and `set_number` cells are formatted as plain text before writing, so leading zeros survive.

### `details` in detail

Sent by **Save & scan next box** on the saved screen. All fields are optional; only fields that are sent and not empty are written, so empty fields never overwrite what's in the sheet.

```json
{
  "action": "details",
  "itemId": "…",
  "details": {
    "condition": "opened",
    "hasBox": true,
    "hasInstructions": false,
    "missingParts": "some missing",
    "purchasePrice": 49.99,
    "purchaseDate": "2026-11-30",
    "shop": "LEGO Store",
    "storageLocation": "Shelf 1",
    "notes": "Box dented"
  }
}
```

| Field                              | Column                                         | Rules                                                                       |
| ---------------------------------- | ---------------------------------------------- | --------------------------------------------------------------------------- |
| `condition`                        | `condition`                                    | `new` (sealed), `opened` (with box) or `bagged` (no box, in plastic bags)   |
| (condition `new`)                  | `has_box`, `has_instructions`, `missing_parts` | set to `TRUE`, `TRUE`, `complete` (sealed)                                  |
| `hasBox`, `hasInstructions`        | `has_box`, `has_instructions`                  | `true`/`false`; only with `opened` or `bagged`. Works with checkbox columns |
| `missingParts`                     | `missing_parts`                                | `complete`, `some missing` or `not checked`; only with `opened` or `bagged` |
| `purchasePrice`                    | `purchase_price`                               | a number of 0 or more                                                       |
| `purchaseDate`                     | `purchase_date`                                | `yyyy-mm-dd`, written as a date                                             |
| `shop`, `storageLocation`, `notes` | `shop`, `storage_location`, `notes`            | text, at most 500 characters                                                |

These columns are optional in the sheet. A field whose column is missing is listed in `skipped` and not saved; the app says which.

**Recent labels:** `scan` and `setNumber` answers also carry `recent: { shop: [...], storageLocation: [...] }`: the last four distinct shops and storage locations in the Inventory tab, newest first. The app shows them as buttons under those fields.

### `undo` in detail

Used by the app's cancel button (the X in the header) on the saved and not-found screens. The script deletes the row only if:

- the `name` sent with the request matches the row's `scanned_by`, and
- `scanned_at` is less than 15 minutes ago.

Otherwise it answers with an error, and the row has to be removed in the sheet by hand. This keeps the cancel button from deleting older records.

## Set names and prices

### Lookup order

When a box is scanned (or a set number typed), the script looks for details in this order. A failed lookup never stops the box from being saved.

1. **`Catalogue` tab** (sets looked up before), by barcode (EAN or UPC) or set number. No API calls.
2. **Brick Owl**, for barcodes not in the catalogue: `catalog/id_lookup` turns the barcode into Brick Owl IDs, and the `BrickOwlMap` tab turns those into set numbers. The details then come from step 1 or 3, and the barcode is saved in the catalogue so the next scan of that set matches locally.
3. **Brickset** `getSets` by set number, for sets not yet in the catalogue. The result is added to the catalogue.

`lookup_status` in the Inventory tab shows the result: `found`, `found via Brick Owl`, `typed by hand` or `not found`.

The price is Brickset's LEGO.com **Germany** retail price, used as the euro figure.

### Sheet menu

Reload the sheet after pasting the code; a **LEGO Scanner** menu appears.

| Menu item                | What it does                                                                                                                                      |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| Refresh Brick Owl ID map | Downloads Brick Owl's ID → set number list into the hidden `BrickOwlMap` tab. Done automatically on first use; refresh now and then for new sets. |
| Retry rows not found     | Runs the lookups again for Inventory rows with `lookup_status` = `not found`.                                                                     |
| Build Summary tab        | Creates or rebuilds the `Summary` tab (see below).                                                                                                |

The first time you use the menu, Google asks for permission to connect to external services.

### Summary tab

**LEGO Scanner → Build Summary tab** creates a `Summary` tab with live formulas, so it updates by itself as rows change. Run it again after adding or renaming Inventory columns.

It counts **owned** boxes (`status` = `owned`) and shows:

- **Boxes:** owned, all statuses, new, opened, bagged
- **Value:** total retail value; total current value and total purchase price if those columns exist
- **Still to fill in:** boxes without a set number, name, retail price, condition, and (if the columns exist) current value, purchase price, receipt link or photo link
- **Lookup: not found:** boxes the lookups couldn't identify

Formulas find columns by header name when the tab is built, so the column order doesn't matter. Rebuilding clears the tab, so don't add your own notes there.

### Manual lookup with a formula

For checking things by hand, a formula can look a value up in the `Catalogue` tab. Use it in a **separate column** (or a separate tab), not in the columns the app fills.

The column letters below assume the default headers: in `Inventory`, `barcode` is column D and `set_number` is G; in `Catalogue`, `ean` is A, `upc` B, `set_number` C, `name` D and `retail_price_eur` I. Adjust them if your columns differ. The examples are for row 2; drag down to copy.

Name by barcode (tries EAN first, then UPC):

```
=IFNA(XLOOKUP(D2, Catalogue!A:A, Catalogue!D:D), IFNA(XLOOKUP(D2, Catalogue!B:B, Catalogue!D:D), "not found"))
```

Retail price by barcode: the same formula with `Catalogue!I:I` instead of `Catalogue!D:D`.

Name by set number:

```
=IFNA(XLOOKUP(G2, Catalogue!C:C, Catalogue!D:D), "not found")
```

Notes:

- **Separators:** with a Dutch (or other European) locale, Sheets uses `;` instead of `,` between arguments.
- **Formulas change with the catalogue.** If a catalogue row is updated, the result changes with it. For the insurance record, the app and the **Retry rows not found** menu write fixed values instead. To keep a formula's result, copy it and use **Edit → Paste special → Values only**.
- **Exact matches only:** a 13-digit EAN starting with `0` won't match the same code stored as a 12-digit UPC. The script handles that; the formula doesn't.
- **Set number format:** the catalogue uses Brickset's `75192-1`. A typed `75192` won't match in the formula (the script does match it).

### Limits

- **Brickset:** individual keys allow up to 100 API calls a day. The script calls Brickset once per set the first time it's looked up; after that, the `Catalogue` tab answers. When the limit is reached, boxes are still saved as `not found`; use **Retry rows not found** the next day.
- **No bulk download:** the script never imports Brickset's whole catalogue. Brickset's key is meant for light use, and the code is public.
- **Brick Owl:** `catalog/id_lookup` allows 10,000 requests a day; `catalog/id_list` (the map download) only 100 a day.
- **Brick Owl item details** (`catalog/lookup`) are not available without catalogue approval, which is why the script maps IDs to set numbers and takes the details from Brickset.

### Credit

Brick Owl requires a credit and link when its data is shown. The app shows "Barcode matched via Brick Owl" with a link on the saved screen when a set was found that way.

Brick Owl also asks for a User-Agent unique to each tool. Apps Script sends its own User-Agent, which can't be changed; Brick Owl accepted it in testing.

## Security model

- The web app runs **as the sheet owner** and is reachable by **anyone with the link**. The passcode is the only gate, so keep both the link and the passcode private.
- The passcode and API keys live in **Script properties**, never in the code or the repo. The Brick Owl key is sent in a header, not in the URL, so it doesn't end up in logs.
- People with **edit access to the sheet** can open and change the script too (bound scripts share the sheet's access list). Only share the sheet with people you trust.
- Because the script runs as the owner, it can't see who is calling. The app sends a `name`, which is trusted as given; it's a label, not authentication.
- `doGet` only says the script is running; it reveals nothing about the sheet.

## Troubleshooting

| Symptom                                                 | Likely cause                                                                                                                                         |
| ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| "Wrong passcode."                                       | Passcode in the app differs from `PASSCODE` in Script properties.                                                                                    |
| "No PASSCODE set in the script properties."             | Step 3 of setup was skipped.                                                                                                                         |
| "Missing columns in Inventory: …"                       | A header is misspelled or missing in row 1.                                                                                                          |
| "No "Inventory" tab in the sheet."                      | Tab renamed, or the script isn't bound to this sheet (set `SHEET_ID`).                                                                               |
| Changes to the code have no effect                      | A new deployment **version** wasn't created.                                                                                                         |
| "Unexpected answer from the script" in the app          | The link isn't the `/exec` web app link, or access isn't set to **Anyone**.                                                                          |
| "The sheet is busy"                                     | Another request held the lock for 15 seconds; try again.                                                                                             |
| Names and prices stay empty                             | `BRICKSET_API_KEY` missing or wrong, or Brickset's daily limit reached. Check **Executions** in the Apps Script editor for "Lookup failed" warnings. |
| "Lookup failed" with "API limit exceeded" in Executions | Brickset's daily limit. Run **Retry rows not found** tomorrow.                                                                                       |
| "Brick Owl 403: Access Denied"                          | `BRICKOWL_API_KEY` wrong, or the endpoint isn't available for your key.                                                                              |
| No **LEGO Scanner** menu                                | Reload the sheet after saving the code.                                                                                                              |

## References

- [Apps Script web apps](https://developers.google.com/apps-script/guides/web)
- [Container-bound scripts](https://developers.google.com/apps-script/guides/bound)
- [Create and manage deployments](https://developers.google.com/apps-script/concepts/deployments)
- [LockService](https://developers.google.com/apps-script/reference/lock/lock-service)
- [PropertiesService](https://developers.google.com/apps-script/reference/properties/properties-service)
- [Brickset API v3](https://brickset.com/article/52664/api-version-3-documentation)
- [Brick Owl API](https://www.brickowl.com/api_docs)
