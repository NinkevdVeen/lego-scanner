/**
 * Debug helpers. Run from the Apps Script editor (choose the function, then Run)
 * and read the Execution log. They use the latest SAVED code, not the deployed version.
 * Nothing here logs API keys or the passcode.
 */

/**
 * Runs the lookup chain for one barcode and logs each step.
 * Writes nothing to Inventory; only step 7 may add the set to the Catalogue cache, like a real scan.
 */
function debugLookup() {
  const BARCODE = '5702015353991'; // ← debug barcode (a real set); change it to test another box
  const EXTRA_SET_NUMBERS = []; // ← optional, e.g. ['76029-1'], to test Brickset without Brick Owl

  const p = PropertiesService.getScriptProperties();

  // 1. Properties
  Logger.log(
    '1. Properties: PASSCODE %s, BRICKSET_API_KEY %s, BRICKOWL_API_KEY %s',
    p.getProperty('PASSCODE') ? 'set' : 'MISSING',
    p.getProperty('BRICKSET_API_KEY') ? 'set' : 'MISSING',
    p.getProperty('BRICKOWL_API_KEY') ? 'set' : 'MISSING',
  );

  // 2. Brickset key and usage (raw answers, so errors show Brickset's own message)
  rawBrickset_('2a. checkKey', 'checkKey', {});
  rawBrickset_('2b. getKeyUsageStats', 'getKeyUsageStats', {});

  // 3. Catalogue cache
  try {
    const cat = findCatalogue_({ barcode: BARCODE });
    Logger.log(
      '3. Catalogue cache: %s',
      cat ? JSON.stringify(cat) : 'not in cache (normal for a first scan)',
    );
  } catch (e) {
    Logger.log('3. Catalogue cache ERROR: %s', e);
  }

  // 4. Brick Owl: barcode → Brick Owl IDs
  let boids = [];
  try {
    const idType = BARCODE.length === 12 ? 'upc' : 'ean';
    const res = brickOwl_('catalog/id_lookup', { id: BARCODE, type: 'Set', id_type: idType });
    boids = res.boids || [];
    Logger.log('4. Brick Owl id_lookup (%s): %s', idType, JSON.stringify(res));
  } catch (e) {
    Logger.log('4. Brick Owl id_lookup ERROR: %s', e);
  }

  // 5. BrickOwlMap tab: Brick Owl ID → set number
  let setNumbers = [];
  try {
    const map = spreadsheet_().getSheetByName(BRICKOWL_MAP);
    Logger.log(
      '5a. BrickOwlMap tab: %s',
      map
        ? map.getLastRow() - 1 + ' rows'
        : 'MISSING (created on first real scan, or via the menu)',
    );
    if (boids.length) {
      const hits = brickOwlSetNumbers_(BARCODE); // downloads the map if it's missing
      setNumbers = hits.map((h) => h.setNumber);
      Logger.log('5b. Set numbers for %s: %s', JSON.stringify(boids), JSON.stringify(hits));
    }
  } catch (e) {
    Logger.log('5. BrickOwlMap ERROR: %s', e);
  }

  // 6. Brickset: set number → details (raw answer, no cache write)
  setNumbers.concat(EXTRA_SET_NUMBERS).forEach((sn) => {
    const data = rawBrickset_('6. getSets(' + sn + ')', 'getSets', {
      userHash: '',
      params: JSON.stringify({ setNumber: normalizeSetNumber_(sn) }),
    });
    const s = data && (data.sets || [])[0];
    if (s) Logger.log('6. → as catalogue row: %s', JSON.stringify(bricksetToCatalogue_(s)));
  });

  // 7. What a scan would get (may add the set to the Catalogue cache)
  try {
    Logger.log('7. lookup_ result: %s', JSON.stringify(lookup_({ barcode: BARCODE })));
  } catch (e) {
    Logger.log('7. lookup_ ERROR: %s', e);
  }
}

/** Calls Brickset directly and logs the HTTP status and the start of the answer. Returns parsed JSON or null. */
function rawBrickset_(label, method, fields) {
  const key = PropertiesService.getScriptProperties().getProperty('BRICKSET_API_KEY');
  if (!key) {
    Logger.log('%s: skipped, no BRICKSET_API_KEY', label);
    return null;
  }
  // Built by hand so empty fields (like userHash) are still sent.
  const all = Object.assign({ apiKey: key }, fields);
  const body = Object.keys(all)
    .map((k) => k + '=' + encodeURIComponent(all[k]))
    .join('&');
  try {
    const r = UrlFetchApp.fetch('https://brickset.com/api/v3.asmx/' + method, {
      method: 'post',
      contentType: 'application/x-www-form-urlencoded',
      payload: body,
      muteHttpExceptions: true,
    });
    const text = r.getContentText();
    Logger.log('%s → HTTP %s: %s', label, r.getResponseCode(), text.slice(0, 500));
    try {
      return JSON.parse(text);
    } catch (e) {
      return null;
    }
  } catch (e) {
    Logger.log('%s ERROR: %s', label, e);
    return null;
  }
}
