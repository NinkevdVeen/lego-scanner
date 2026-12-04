// Demo backend: behaves like the Apps Script, but keeps rows in this browser.
// Used when no script link is set, so the UI can be tested without a sheet.
const MockBackend = (() => {
  const KEY = 'lego-scanner-demo-rows';

  // Made-up catalogue entries for testing. Not real LEGO sets.
  const CATALOGUE = [
    { ean: '5702017000001', upc: '673419000001', set_number: '00001', name: 'Demo set: Small house', retail_price_eur: 19.99 },
    { ean: '5702017000002', upc: '673419000002', set_number: '00002', name: 'Demo set: Fire station', retail_price_eur: 59.99 },
    { ean: '', upc: '', set_number: '00003', name: 'Demo set: Old train (no barcode)', retail_price_eur: 89.99 },
  ];

  const wait = (ms) => new Promise((r) => setTimeout(r, ms));

  function rows() {
    try { return JSON.parse(localStorage.getItem(KEY) || '[]'); } catch { return []; }
  }
  function store(list) {
    try { localStorage.setItem(KEY, JSON.stringify(list)); } catch { /* demo only */ }
  }

  // A 13-digit EAN that starts with 0 is the same code as a 12-digit UPC-A.
  function barcodeKey(code) {
    const c = String(code || '').trim();
    return c.length === 13 && c.startsWith('0') ? c.slice(1) : c;
  }

  function findCatalogue({ barcode, setNumber }) {
    if (barcode) {
      const k = barcodeKey(barcode);
      return CATALOGUE.find((c) => (c.ean && barcodeKey(c.ean) === k) || (c.upc && c.upc === k)) || null;
    }
    if (setNumber) return CATALOGUE.find((c) => c.set_number === setNumber) || null;
    return null;
  }

  function toItem(r) {
    return {
      itemId: r.item_id,
      barcode: r.barcode,
      setNumber: r.set_number,
      name: r.name,
      retailPriceEur: r.retail_price_eur,
      imageUrl: r.image_url,
      copyNumber: r.copy_number,
      lookupStatus: r.lookup_status,
      condition: r.condition,
    };
  }

  function uuid() {
    return (crypto.randomUUID && crypto.randomUUID()) ||
      'demo-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }

  async function handle(action, req) {
    await wait(350); // feel like a network call
    const list = rows();

    if (action === 'ping') return { status: 'ok', sheet: 'Demo (this browser only)' };

    if (action === 'scan') {
      const barcode = String(req.barcode || '').trim();
      const setNumber = String(req.setNumber || '').trim();
      if (!barcode && !setNumber) return { status: 'error', message: 'Send a barcode or a set number.' };

      const matches = barcode
        ? list.filter((r) => r.barcode && barcodeKey(r.barcode) === barcodeKey(barcode))
        : list.filter((r) => r.set_number === setNumber);

      if (matches.length && !req.confirm) {
        const last = matches[matches.length - 1];
        return {
          status: 'duplicate',
          count: matches.length,
          lastBy: last.scanned_by,
          name: last.name || '',
          setNumber: last.set_number || '',
        };
      }

      const cat = findCatalogue({ barcode, setNumber });
      const row = {
        item_id: uuid(),
        scanned_at: new Date().toISOString(),
        scanned_by: req.name || 'unknown',
        barcode,
        copy_number: matches.length + 1,
        condition: '',
        set_number: setNumber || (cat ? cat.set_number : ''),
        name: cat ? cat.name : '',
        retail_price_eur: cat ? cat.retail_price_eur : '',
        image_url: '',
        lookup_status: setNumber ? 'typed by hand' : (cat ? 'found' : 'not found'),
        status: 'owned',
      };
      list.push(row);
      store(list);
      return { status: 'saved', item: toItem(row) };
    }

    if (action === 'setNumber') {
      const row = list.find((r) => r.item_id === req.itemId);
      if (!row) return { status: 'error', message: 'Row not found.' };
      const setNumber = String(req.setNumber || '').trim();
      const cat = findCatalogue({ setNumber });
      row.set_number = setNumber;
      row.lookup_status = 'typed by hand';
      if (cat) { row.name = cat.name; row.retail_price_eur = cat.retail_price_eur; }
      store(list);
      return { status: 'saved', item: toItem(row) };
    }

    if (action === 'condition') {
      if (!['new', 'opened'].includes(req.condition)) return { status: 'error', message: 'Condition must be new or opened.' };
      const row = list.find((r) => r.item_id === req.itemId);
      if (!row) return { status: 'error', message: 'Row not found.' };
      row.condition = req.condition;
      store(list);
      return { status: 'ok' };
    }

    if (action === 'undo') {
      const i = list.findIndex((r) => r.item_id === req.itemId);
      if (i < 0) return { status: 'ok', removed: false };
      const row = list[i];
      if (row.scanned_by !== (req.name || 'unknown') || Date.now() - Date.parse(row.scanned_at) > 15 * 60 * 1000) {
        return { status: 'error', message: 'Only a box you saved in the last 15 minutes can be cancelled. Remove it in the sheet instead.' };
      }
      list.splice(i, 1);
      store(list);
      return { status: 'ok', removed: true };
    }

    return { status: 'error', message: 'Unknown action.' };
  }

  function reset() { store([]); }

  return { handle, reset, rows };
})();
