/**
 * LEGO Scanner – Apps Script backend.
 *
 * Bound to the LEGO Inventory sheet (Extensions → Apps Script).
 * Deploy as a web app: Execute as "Me", access "Anyone".
 *
 * Script properties (Project Settings → Script properties):
 *   PASSCODE           required: the app must send this with every request
 *   BRICKSET_API_KEY   optional: set names and prices from Brickset
 *   BRICKOWL_API_KEY   optional: barcode lookups for sets missing from the catalogue
 *   SHEET_ID           optional: only for a standalone (not bound) script
 *
 * The app sends POST requests with a text/plain JSON body:
 *   { action, passcode, name, ...payload }
 * Actions: ping, scan, setNumber, details, condition, undo.
 *
 * The sheet gets a "LEGO Scanner" menu for the Brick Owl ID map,
 * retrying rows that were not found and the Summary tab.
 *
 * Set details are looked up one set at a time, when a box is scanned.
 * The Catalogue tab only caches sets that were looked up; there is no bulk import.
 */

const INVENTORY = 'Inventory';
const CATALOGUE = 'Catalogue';
const BRICKOWL_MAP = 'BrickOwlMap';
const SUMMARY = 'Summary';
const UNDO_WINDOW_MS = 15 * 60 * 1000; // a box can be cancelled for 15 minutes

// Columns the script writes or reads in the Inventory tab (by header name).
const REQUIRED_INVENTORY = [
  'item_id',
  'scanned_at',
  'scanned_by',
  'barcode',
  'copy_number',
  'condition',
  'set_number',
  'name',
  'theme',
  'release_year',
  'pieces',
  'minifigs',
  'retail_price_eur',
  'image_url',
  'brickset_url',
  'lookup_status',
  'status',
];
// Catalogue columns (a cache of looked-up sets); missing ones are added automatically.
const CATALOGUE_HEADERS = [
  'ean',
  'upc',
  'set_number',
  'name',
  'theme',
  'year',
  'pieces',
  'minifigs',
  'retail_price_eur',
  'image_url',
  'brickset_url',
  'brickowl_id',
];
// Stored as text so leading zeros survive.
const TEXT_COLUMNS = ['barcode', 'set_number', 'ean', 'upc', 'boid', 'brickowl_id'];

const MISSING_PARTS = ['complete', 'some missing', 'not checked'];
// new = sealed; opened = opened, with its box; bagged = no box, kept in plastic bags.
const CONDITIONS = ['new', 'opened', 'bagged'];
const RUN_LIMIT_MS = 4.5 * 60 * 1000; // stay under Apps Script's 6-minute limit

// ======================================================================
// Web app
// ======================================================================

function doGet() {
  return json_({
    status: 'ok',
    message: 'LEGO Scanner script is running. The app talks to it with POST.',
  });
}

function doPost(e) {
  let req;
  try {
    req = JSON.parse(e.postData.contents);
  } catch (err) {
    return json_({ status: 'error', message: 'Bad request.' });
  }

  const expected = prop_('PASSCODE');
  if (!expected)
    return json_({ status: 'error', message: 'No PASSCODE set in the script properties.' });
  if (req.passcode !== expected)
    return json_({ status: 'error', code: 'auth', message: 'Wrong passcode.' });

  try {
    switch (req.action) {
      case 'ping':
        // sheetUrl: for the app's "Open sheet" link. Only sent with the right passcode.
        return json_({
          status: 'ok',
          sheet: spreadsheet_().getName(),
          sheetUrl: spreadsheet_().getUrl(),
        });
      case 'scan':
        return json_(handleScan_(req));
      case 'setNumber':
        return json_(handleSetNumber_(req));
      case 'details':
        return json_(withLock_(() => handleDetails_(req)));
      case 'condition':
        return json_(withLock_(() => handleCondition_(req)));
      case 'undo':
        return json_(withLock_(() => handleUndo_(req)));
      default:
        return json_({ status: 'error', message: 'Unknown action.' });
    }
  } catch (err) {
    return json_({ status: 'error', message: String((err && err.message) || err) });
  }
}

// ======================================================================
// Actions
// ======================================================================

function handleScan_(req) {
  const barcode = clean_(req.barcode);
  const setNumber = clean_(req.setNumber);
  if (!barcode && !setNumber) throw new Error('Send a barcode or a set number.');

  // 1. Quick duplicate check before any lookups, so a NO costs no API calls.
  if (!req.confirm) {
    const dup = duplicateResponse_(findMatches_(inventory_().rows(), barcode, setNumber));
    if (dup) return dup;
  }

  // 2. Lookups happen outside the lock; they may call Brickset or Brick Owl.
  const found = safeLookup_({ barcode: barcode, setNumber: setNumber });

  // 3. Check again while holding the lock, then save.
  return withLock_(() => {
    const inv = inventory_();
    const matches = findMatches_(inv.rows(), barcode, setNumber);
    if (!req.confirm) {
      const dup = duplicateResponse_(matches);
      if (dup) return dup;
    }

    const row = Object.assign(
      {
        item_id: Utilities.getUuid(),
        scanned_at: new Date(),
        scanned_by: clean_(req.name) || 'unknown',
        barcode: barcode,
        copy_number: matches.length + 1,
        condition: '',
        set_number: setNumber,
        status: 'owned',
      },
      lookupFields_(found, setNumber ? 'typed by hand' : null),
    );

    inv.append(row);
    return { status: 'saved', item: toItem_(row, found), recent: recentLabels_(inv.rows()) };
  });
}

function handleSetNumber_(req) {
  const setNumber = clean_(req.setNumber);
  const itemId = clean_(req.itemId);
  if (!setNumber) throw new Error('Send a set number.');

  const found = safeLookup_({ setNumber: setNumber });

  return withLock_(() => {
    const inv = inventory_();
    const hit = inv.findById(itemId);
    if (!hit) throw new Error('Row not found. It may have been deleted from the sheet.');
    const changes = Object.assign({ set_number: setNumber }, lookupFields_(found, 'typed by hand'));
    inv.update(hit.rowNumber, changes);
    return {
      status: 'saved',
      item: toItem_(Object.assign({}, hit.row, changes), found),
      recent: recentLabels_(inv.rows()),
    };
  });
}

/**
 * Saves the optional details from the saved screen ("Save & scan next box").
 * Only fields that are sent and not empty are written; others stay as they are.
 * Answers with `skipped`: fields that have no column in the Inventory tab.
 */
function handleDetails_(req) {
  const inv = inventory_();
  const hit = inv.findById(clean_(req.itemId));
  if (!hit) throw new Error('Row not found. It may have been deleted from the sheet.');
  const d = req.details || {};
  const changes = {};

  const condition = clean_(d.condition);
  if (condition) {
    if (CONDITIONS.indexOf(condition) < 0)
      throw new Error('Condition must be new, opened or bagged.');
    changes.condition = condition;
    if (condition === 'new') {
      // Sealed: everything is in the box.
      Object.assign(changes, { has_box: true, has_instructions: true, missing_parts: 'complete' });
    } else {
      if (typeof d.hasBox === 'boolean') changes.has_box = d.hasBox;
      if (typeof d.hasInstructions === 'boolean') changes.has_instructions = d.hasInstructions;
      const parts = clean_(d.missingParts);
      if (parts) {
        if (MISSING_PARTS.indexOf(parts) < 0)
          throw new Error('Parts must be one of: ' + MISSING_PARTS.join(', ') + '.');
        changes.missing_parts = parts;
      }
    }
  }

  if (d.purchasePrice !== undefined && d.purchasePrice !== null && d.purchasePrice !== '') {
    const price = Number(d.purchasePrice);
    if (!isFinite(price) || price < 0) throw new Error('Purchase price must be a number.');
    changes.purchase_price = price;
  }
  const date = clean_(d.purchaseDate);
  if (date) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date))
      throw new Error('Purchase date must look like 2026-12-31.');
    const parts = date.split('-').map(Number);
    changes.purchase_date = new Date(parts[0], parts[1] - 1, parts[2]);
  }
  ['shop', 'storage_location', 'notes'].forEach((field) => {
    const key = field === 'storage_location' ? 'storageLocation' : field;
    const value = clean_(d[key]).slice(0, 500);
    if (value) changes[field] = value;
  });

  const skipped = inv.update(hit.rowNumber, changes);
  return {
    status: 'ok',
    saved: Object.keys(changes).filter((f) => skipped.indexOf(f) < 0),
    skipped: skipped,
  };
}

/** The most recent distinct shops and storage locations, newest first, for the app's "Recent labels". */
function recentLabels_(rows, limit) {
  const n = limit || 4;
  const pick = (field) => {
    const seen = [];
    for (let i = rows.length - 1; i >= 0 && seen.length < n; i--) {
      const v = String(rows[i][field] || '').trim();
      if (v && !seen.some((s) => s.toLowerCase() === v.toLowerCase())) seen.push(v);
    }
    return seen;
  };
  return { shop: pick('shop'), storageLocation: pick('storage_location') };
}

function handleCondition_(req) {
  const condition = clean_(req.condition);
  if (CONDITIONS.indexOf(condition) < 0)
    throw new Error('Condition must be new, opened or bagged.');
  const inv = inventory_();
  const hit = inv.findById(clean_(req.itemId));
  if (!hit) throw new Error('Row not found. It may have been deleted from the sheet.');
  inv.update(hit.rowNumber, { condition: condition });
  return { status: 'ok' };
}

/** Removes a box the same person saved in the last 15 minutes (the app's cancel X). */
function handleUndo_(req) {
  const inv = inventory_();
  const hit = inv.findById(clean_(req.itemId));
  if (!hit) return { status: 'ok', removed: false }; // already gone
  const raw = inv.rawRow(hit.rowNumber);
  const savedAt =
    raw.scanned_at instanceof Date ? raw.scanned_at.getTime() : Date.parse(raw.scanned_at);
  const sameName = String(raw.scanned_by) === (clean_(req.name) || 'unknown');
  if (!sameName || !(Date.now() - savedAt <= UNDO_WINDOW_MS)) {
    throw new Error(
      'Only a box you saved in the last 15 minutes can be cancelled. Remove it in the sheet instead.',
    );
  }
  inv.remove(hit.rowNumber);
  return { status: 'ok', removed: true };
}

// Barcode scans match on barcode; typed entries without a barcode match on set number.
function findMatches_(rows, barcode, setNumber) {
  if (barcode)
    return rows.filter((r) => r.barcode && barcodeKey_(r.barcode) === barcodeKey_(barcode));
  const want = normalizeSetNumber_(setNumber);
  return rows.filter((r) => r.set_number && normalizeSetNumber_(r.set_number) === want);
}

function duplicateResponse_(matches) {
  if (!matches.length) return null;
  const last = matches[matches.length - 1];
  return {
    status: 'duplicate',
    count: matches.length,
    lastBy: last.scanned_by,
    name: last.name || '',
    setNumber: last.set_number || '',
  };
}

// ======================================================================
// Lookups: Catalogue tab → Brick Owl (barcode → set number) → Brickset (set number)
// ======================================================================

/** Never throws: a failed lookup must not stop a box from being saved. */
function safeLookup_(q) {
  try {
    return lookup_(q);
  } catch (err) {
    console.warn('Lookup failed: ' + err);
    return null;
  }
}

/**
 * Returns { cat, source, boid } or null.
 * source: 'catalogue' | 'brickset' | 'brickowl'
 */
function lookup_(q) {
  let cat = findCatalogue_(q);
  if (cat) return { cat: cat, source: 'catalogue' };

  if (q.setNumber) {
    cat = bricksetBySetNumber_(q.setNumber);
    return cat ? { cat: cat, source: 'brickset' } : null;
  }

  if (q.barcode && prop_('BRICKOWL_API_KEY')) {
    const hits = brickOwlSetNumbers_(q.barcode);
    for (let i = 0; i < hits.length; i++) {
      cat =
        findCatalogue_({ setNumber: hits[i].setNumber }) || bricksetBySetNumber_(hits[i].setNumber);
      if (cat) {
        rememberBarcode_(cat, q.barcode, hits[i].boid);
        return { cat: cat, source: 'brickowl', boid: hits[i].boid };
      }
    }
    if (hits.length) {
      // Brick Owl knows the set number, but Brickset has no details for it.
      return { cat: { set_number: hits[0].setNumber }, source: 'brickowl', boid: hits[0].boid };
    }
  }
  return null;
}

/** Inventory fields to write for a lookup result. */
function lookupFields_(found, statusOverride) {
  const fields = { lookup_status: statusOverride || 'not found' };
  if (!found) return fields;
  const c = found.cat;
  Object.assign(fields, {
    set_number: c.set_number || '',
    name: c.name || '',
    theme: c.theme || '',
    release_year: c.year || '',
    pieces: c.pieces || '',
    minifigs: c.minifigs || '',
    retail_price_eur: c.retail_price_eur || '',
    image_url: c.image_url || '',
    brickset_url: c.brickset_url || '',
  });
  if (found.boid) fields.brickowl_id = found.boid; // written only if the column exists
  if (!statusOverride)
    fields.lookup_status = found.source === 'brickowl' ? 'found via Brick Owl' : 'found';
  return fields;
}

// ---------- Catalogue tab ----------

function catalogueSheet_() {
  const ss = spreadsheet_();
  const sheet = ss.getSheetByName(CATALOGUE) || ss.insertSheet(CATALOGUE);
  ensureHeaders_(sheet, CATALOGUE_HEADERS);
  return sheet;
}

function readCatalogue_() {
  const sheet = spreadsheet_().getSheetByName(CATALOGUE);
  if (!sheet || sheet.getLastRow() < 2) return { sheet: sheet, headers: [], rows: [] };
  // getValues keeps prices as numbers (display values follow the sheet's locale, e.g. "19,99").
  const values = sheet.getDataRange().getValues();
  const headers = values.shift().map((h) => String(h).trim());
  const rows = values.map((v) => {
    const r = {};
    headers.forEach((h, i) => {
      if (h) r[h] = TEXT_COLUMNS.indexOf(h) >= 0 ? String(v[i]) : v[i];
    });
    return r;
  });
  return { sheet: sheet, headers: headers, rows: rows };
}

function findCatalogue_(q) {
  const list = readCatalogue_().rows;
  if (q.barcode) {
    const k = barcodeKey_(q.barcode);
    return (
      list.find(
        (r) => (r.ean && barcodeKey_(r.ean) === k) || (r.upc && barcodeKey_(r.upc) === k),
      ) || null
    );
  }
  if (q.setNumber) {
    const want = normalizeSetNumber_(q.setNumber);
    return list.find((r) => r.set_number && normalizeSetNumber_(r.set_number) === want) || null;
  }
  return null;
}

/** Adds or updates catalogue rows, matched on set_number. */
function upsertCatalogue_(entries) {
  if (!entries.length) return;
  const sheet = catalogueSheet_();
  const headers = sheet
    .getRange(1, 1, 1, sheet.getLastColumn())
    .getValues()[0]
    .map((h) => String(h).trim());
  const last = sheet.getLastRow();
  const values = last > 1 ? sheet.getRange(2, 1, last - 1, headers.length).getValues() : [];
  const snCol = headers.indexOf('set_number');
  const index = {};
  values.forEach((v, i) => {
    if (v[snCol]) index[String(v[snCol])] = i;
  });

  entries.forEach((e) => {
    if (!e.set_number) return;
    const i = index[e.set_number];
    if (i === undefined) {
      index[e.set_number] = values.length;
      values.push(headers.map((h) => (e[h] !== undefined && e[h] !== null ? e[h] : '')));
    } else {
      headers.forEach((h, j) => {
        // Keep values already in the sheet (for example a barcode learned from Brick Owl).
        if (e[h] !== undefined && e[h] !== null && e[h] !== '') values[i][j] = e[h];
      });
    }
  });

  formatTextColumns_(sheet, headers, values.length + 1);
  sheet.getRange(2, 1, values.length, headers.length).setValues(values);
  SpreadsheetApp.flush();
}

/** Saves a barcode found through Brick Owl, so the next scan of that box matches locally. */
function rememberBarcode_(cat, barcode, boid) {
  const entry = { set_number: cat.set_number, brickowl_id: boid };
  if (barcode.length === 12 && !cat.upc) entry.upc = barcode;
  if (barcode.length !== 12 && !cat.ean) entry.ean = barcode;
  upsertCatalogue_([entry]);
}

// ---------- Brickset ----------

function brickset_(method, params) {
  const key = prop_('BRICKSET_API_KEY');
  if (!key) throw new Error('No BRICKSET_API_KEY in the script properties.');
  // Built by hand: UrlFetchApp leaves out fields with an empty value, and Brickset
  // requires userHash to be present even when it's empty.
  const body = [
    'apiKey=' + encodeURIComponent(key),
    'userHash=',
    'params=' + encodeURIComponent(JSON.stringify(params || {})),
  ].join('&');
  const res = UrlFetchApp.fetch('https://brickset.com/api/v3.asmx/' + method, {
    method: 'post',
    contentType: 'application/x-www-form-urlencoded',
    payload: body,
    muteHttpExceptions: true,
  });
  const text = res.getContentText();
  let data;
  try {
    data = JSON.parse(text);
  } catch (err) {
    // Not JSON: show the start of Brickset's answer (it never contains the key).
    throw new Error(
      'Brickset answered with HTTP ' + res.getResponseCode() + ': ' + text.slice(0, 200),
    );
  }
  if (data.status !== 'success') throw new Error('Brickset: ' + (data.message || 'error'));
  return data;
}

function bricksetToCatalogue_(s) {
  const de = s.LEGOCom && s.LEGOCom.DE;
  const bc = s.barcode || {};
  return {
    ean: bc.EAN || '',
    upc: bc.UPC || '',
    set_number: s.number + '-' + s.numberVariant,
    name: s.name || '',
    theme: s.theme || '',
    year: s.year || '',
    pieces: s.pieces || '',
    minifigs: s.minifigs || '',
    retail_price_eur: de && de.retailPrice ? de.retailPrice : '',
    image_url: (s.image && s.image.imageURL) || '',
    brickset_url: s.bricksetURL || '',
  };
}

/** Looks one set up on Brickset and adds it to the catalogue. */
function bricksetBySetNumber_(setNumber) {
  if (!prop_('BRICKSET_API_KEY')) return null;
  const data = brickset_('getSets', { setNumber: normalizeSetNumber_(setNumber) });
  const s = (data.sets || [])[0];
  if (!s) return null;
  const entry = bricksetToCatalogue_(s);
  upsertCatalogue_([entry]);
  return entry;
}

// ---------- Brick Owl ----------

function brickOwl_(path, params) {
  const key = prop_('BRICKOWL_API_KEY');
  if (!key) throw new Error('No BRICKOWL_API_KEY in the script properties.');
  const query = Object.keys(params || {})
    .map((k) => encodeURIComponent(k) + '=' + encodeURIComponent(params[k]))
    .join('&');
  const res = UrlFetchApp.fetch(
    'https://api.brickowl.com/v1/' + path + (query ? '?' + query : ''),
    {
      headers: { Authorization: 'Bearer ' + key }, // header, not URL: URLs end up in logs
      muteHttpExceptions: true,
    },
  );
  let data;
  try {
    data = JSON.parse(res.getContentText());
  } catch (err) {
    throw new Error('Brick Owl answered with HTTP ' + res.getResponseCode() + '.');
  }
  if (res.getResponseCode() !== 200) {
    throw new Error('Brick Owl ' + res.getResponseCode() + ': ' + (data.error || 'error'));
  }
  return data;
}

/** Barcode → [{ boid, setNumber }] using id_lookup and the BrickOwlMap tab. */
function brickOwlSetNumbers_(barcode) {
  const idType = barcode.length === 12 ? 'upc' : 'ean';
  const boids =
    brickOwl_('catalog/id_lookup', { id: barcode, type: 'Set', id_type: idType }).boids || [];
  if (!boids.length) return [];

  let map = spreadsheet_().getSheetByName(BRICKOWL_MAP);
  if (!map || map.getLastRow() < 2) {
    refreshBrickOwlMap_();
    map = spreadsheet_().getSheetByName(BRICKOWL_MAP);
  }

  const out = [];
  const col = map.getRange(2, 1, map.getLastRow() - 1, 1);
  boids.forEach((boid) => {
    col
      .createTextFinder(String(boid))
      .matchEntireCell(true)
      .findAll()
      .forEach((cell) => {
        out.push({
          boid: String(boid),
          setNumber: String(map.getRange(cell.getRow(), 2).getDisplayValue()),
        });
      });
  });
  return out;
}

/** Downloads Brick Owl's ID → set number list into a hidden tab. Uses 1 of 100 daily calls. */
function refreshBrickOwlMap_() {
  const data = brickOwl_('catalog/id_list', { type: 'Set', id_type: 'set_number' });
  const pairs = [];
  Object.keys(data.boids || {}).forEach((boid) => {
    (data.boids[boid] || []).forEach((sn) => pairs.push([boid, sn]));
  });
  const ss = spreadsheet_();
  const sheet = ss.getSheetByName(BRICKOWL_MAP) || ss.insertSheet(BRICKOWL_MAP);
  sheet.clearContents();
  sheet.getRange(1, 1, pairs.length + 1, 2).setNumberFormat('@');
  sheet.getRange(1, 1, pairs.length + 1, 2).setValues([['boid', 'set_number']].concat(pairs));
  sheet.hideSheet();
  PropertiesService.getScriptProperties().setProperty(
    'BRICKOWL_MAP_UPDATED',
    new Date().toISOString(),
  );
  SpreadsheetApp.flush();
  return pairs.length;
}

// ======================================================================
// Sheet menu
// ======================================================================

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('LEGO Scanner')
    .addItem('Refresh Brick Owl ID map', 'refreshBrickOwlMap')
    .addItem('Retry rows not found', 'retryNotFound')
    .addItem('Build Summary tab', 'buildSummary')
    .addToUi();
}

function refreshBrickOwlMap() {
  const n = refreshBrickOwlMap_();
  notify_('Brick Owl ID map updated: ' + n + ' entries.');
}

/** Tries the lookups again for Inventory rows with lookup_status "not found". */
function retryNotFound() {
  const started = Date.now();
  const inv = inventory_();
  const rows = inv.rows();
  let tried = 0;
  let fixed = 0;

  for (let i = 0; i < rows.length; i++) {
    if (Date.now() - started > RUN_LIMIT_MS) break;
    const r = rows[i];
    if (r.lookup_status !== 'not found' || !r.barcode) continue;
    tried++;
    const found = safeLookup_({ barcode: r.barcode });
    if (!found) continue;
    withLock_(() => inv.update(i + 2, lookupFields_(found, null)));
    fixed++;
  }
  notify_('Retried ' + tried + ' rows; found ' + fixed + '.');
}

/**
 * (Re)builds the Summary tab with live formulas on the Inventory tab.
 * Columns are found by header name, so the formulas follow the sheet's layout.
 * Optional columns (purchase_price, current_value_eur, receipt_link, photo_link) are used if present.
 */
function buildSummary() {
  const ss = spreadsheet_();
  const inv = ss.getSheetByName(INVENTORY);
  if (!inv) throw new Error('No "' + INVENTORY + '" tab in the sheet.');
  const headers = inv
    .getRange(1, 1, 1, inv.getLastColumn())
    .getValues()[0]
    .map((h) => String(h).trim());
  const ref = (h) => {
    const i = headers.indexOf(h);
    return i < 0
      ? null
      : "'" + INVENTORY + "'!" + columnLetter_(i + 1) + '2:' + columnLetter_(i + 1);
  };
  const id = ref('item_id');
  const status = ref('status');
  const owned = status + ',"owned"';

  const lines = [
    ['Boxes', '', ''],
    ['Boxes owned', '=COUNTIFS(' + owned + ')', 'status = owned'],
    ['Boxes in the sheet (all statuses)', '=COUNTA(' + id + ')', ''],
    ['New (owned)', '=COUNTIFS(' + owned + ',' + ref('condition') + ',"new")', ''],
    ['Opened (owned)', '=COUNTIFS(' + owned + ',' + ref('condition') + ',"opened")', ''],
    ['Bagged, no box (owned)', '=COUNTIFS(' + owned + ',' + ref('condition') + ',"bagged")', ''],
    ['', '', ''],
    ['Value (owned boxes)', '', ''],
    [
      'Total retail value (EUR)',
      '=SUMIFS(' + ref('retail_price_eur') + ',' + owned + ')',
      'LEGO.com Germany retail prices',
    ],
  ];
  if (ref('current_value_eur'))
    lines.push([
      'Total current value (EUR)',
      '=SUMIFS(' + ref('current_value_eur') + ',' + owned + ')',
      'from current_value_eur',
    ]);
  if (ref('purchase_price'))
    lines.push([
      'Total purchase price',
      '=SUMIFS(' + ref('purchase_price') + ',' + owned + ')',
      'from purchase_price',
    ]);

  lines.push(['', '', ''], ['Still to fill in (owned boxes)', '', '']);
  const missing = (label, h, note) => {
    if (ref(h)) lines.push([label, '=COUNTIFS(' + owned + ',' + ref(h) + ',"")', note || '']);
  };
  missing('No set number', 'set_number');
  missing('No name', 'name');
  missing('No retail price', 'retail_price_eur');
  missing('No condition', 'condition', 'new, opened or bagged');
  missing('No current value', 'current_value_eur');
  missing('No purchase price', 'purchase_price');
  missing('No receipt link', 'receipt_link');
  missing('No photo link', 'photo_link');
  lines.push([
    'Lookup: not found',
    '=COUNTIFS(' + owned + ',' + ref('lookup_status') + ',"not found")',
    'try LEGO Scanner → Retry rows not found',
  ]);

  const sheet = ss.getSheetByName(SUMMARY) || ss.insertSheet(SUMMARY);
  sheet.clear();
  sheet
    .getRange(1, 1, lines.length, 3)
    .setValues(lines.map((l) => [l[0], l[1].charAt(0) === '=' ? '' : l[1], l[2]]));
  lines.forEach((l, i) => {
    if (l[1].charAt(0) === '=') sheet.getRange(i + 1, 2).setFormula(l[1]);
  });
  lines.forEach((l, i) => {
    if (l[0] && !l[1]) sheet.getRange(i + 1, 1).setFontWeight('bold');
  });
  sheet.getRange(1, 2, lines.length, 1).setHorizontalAlignment('right');
  lines.forEach((l, i) => {
    if (/EUR|price/.test(l[0])) sheet.getRange(i + 1, 2).setNumberFormat('€ #,##0.00');
  });
  sheet.getRange(1, 3, lines.length, 1).setFontColor('#777777');
  sheet.autoResizeColumns(1, 3);
  notify_('Summary tab built. It updates by itself as rows change.');
}

function columnLetter_(n) {
  let s = '';
  while (n > 0) {
    const m = (n - 1) % 26;
    s = String.fromCharCode(65 + m) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

// ======================================================================
// Inventory tab
// ======================================================================

function spreadsheet_() {
  const id = prop_('SHEET_ID');
  return id ? SpreadsheetApp.openById(id) : SpreadsheetApp.getActiveSpreadsheet();
}

function inventory_() {
  const sheet = spreadsheet_().getSheetByName(INVENTORY);
  if (!sheet) throw new Error('No "' + INVENTORY + '" tab in the sheet.');
  const headers = sheet
    .getRange(1, 1, 1, sheet.getLastColumn())
    .getValues()[0]
    .map((h) => String(h).trim());
  const col = {};
  headers.forEach((h, i) => {
    if (h) col[h] = i + 1;
  });
  const missing = REQUIRED_INVENTORY.filter((h) => !col[h]);
  if (missing.length) throw new Error('Missing columns in Inventory: ' + missing.join(', '));

  function toRow(v) {
    const r = {};
    headers.forEach((h, i) => {
      if (h) r[h] = v[i];
    });
    return r;
  }

  function rows() {
    const last = sheet.getLastRow();
    if (last < 2) return [];
    return sheet
      .getRange(2, 1, last - 1, headers.length)
      .getDisplayValues()
      .map(toRow);
  }

  function findById(itemId) {
    if (!itemId) return null;
    const last = sheet.getLastRow();
    if (last < 2) return null;
    const ids = sheet.getRange(2, col.item_id, last - 1, 1).getValues();
    for (let i = ids.length - 1; i >= 0; i--) {
      if (String(ids[i][0]) === itemId) {
        const rowNumber = i + 2;
        return {
          rowNumber: rowNumber,
          row: toRow(sheet.getRange(rowNumber, 1, 1, headers.length).getDisplayValues()[0]),
        };
      }
    }
    return null;
  }

  function append(row) {
    const rowNumber = sheet.getLastRow() + 1;
    TEXT_COLUMNS.forEach((h) => {
      if (col[h]) sheet.getRange(rowNumber, col[h]).setNumberFormat('@');
    });
    const values = headers.map((h) =>
      h && Object.prototype.hasOwnProperty.call(row, h) ? row[h] : '',
    );
    sheet.getRange(rowNumber, 1, 1, headers.length).setValues([values]);
    SpreadsheetApp.flush();
  }

  /** Writes the given fields; returns the names that have no column (skipped). */
  function update(rowNumber, changes) {
    const skipped = [];
    Object.keys(changes).forEach((h) => {
      if (!col[h]) {
        skipped.push(h);
        return;
      }
      const cell = sheet.getRange(rowNumber, col[h]);
      if (TEXT_COLUMNS.indexOf(h) >= 0) cell.setNumberFormat('@');
      cell.setValue(changes[h]);
    });
    SpreadsheetApp.flush();
    return skipped;
  }

  function rawRow(rowNumber) {
    return toRow(sheet.getRange(rowNumber, 1, 1, headers.length).getValues()[0]);
  }

  function remove(rowNumber) {
    sheet.deleteRow(rowNumber);
    SpreadsheetApp.flush();
  }

  return {
    rows: rows,
    findById: findById,
    append: append,
    update: update,
    rawRow: rawRow,
    remove: remove,
  };
}

// ======================================================================
// Helpers
// ======================================================================

function withLock_(fn) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) throw new Error('The sheet is busy. Try again in a moment.');
  try {
    return fn();
  } finally {
    lock.releaseLock();
  }
}

function ensureHeaders_(sheet, wanted) {
  const lastCol = Math.max(sheet.getLastColumn(), 1);
  const current = sheet
    .getRange(1, 1, 1, lastCol)
    .getValues()[0]
    .map((h) => String(h).trim());
  const missing = wanted.filter((h) => current.indexOf(h) < 0);
  if (!missing.length) return;
  const empty = current.every((h) => !h);
  const start = empty ? 1 : lastCol + 1;
  sheet.getRange(1, start, 1, missing.length).setValues([missing]);
}

function formatTextColumns_(sheet, headers, rowCount) {
  headers.forEach((h, i) => {
    if (TEXT_COLUMNS.indexOf(h) >= 0)
      sheet.getRange(1, i + 1, Math.max(rowCount, 2), 1).setNumberFormat('@');
  });
}

// A 13-digit EAN starting with 0 is the same code as a 12-digit UPC-A.
function barcodeKey_(code) {
  const c = String(code || '').trim();
  return c.length === 13 && c.charAt(0) === '0' ? c.slice(1) : c;
}

// "75192" and "75192-1" are the same set; Brickset numbers always have a variant.
function normalizeSetNumber_(sn) {
  const s = String(sn || '').trim();
  return /^\d+$/.test(s) ? s + '-1' : s;
}

function clean_(v) {
  return v === undefined || v === null ? '' : String(v).trim();
}

function prop_(name) {
  return PropertiesService.getScriptProperties().getProperty(name);
}

function notify_(text) {
  console.log(text);
  try {
    spreadsheet_().toast(text, 'LEGO Scanner', 15);
  } catch (err) {
    /* no sheet UI, e.g. run from the editor */
  }
}

function toItem_(r, found) {
  return {
    itemId: r.item_id,
    barcode: r.barcode,
    setNumber: r.set_number,
    name: r.name,
    retailPriceEur: r.retail_price_eur,
    imageUrl: r.image_url,
    bricksetUrl: r.brickset_url,
    copyNumber: Number(r.copy_number) || 1,
    lookupStatus: r.lookup_status,
    condition: r.condition,
    source: found ? found.source : '',
    boid: found && found.boid ? found.boid : '',
  };
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(
    ContentService.MimeType.JSON,
  );
}
