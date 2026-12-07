// Screen flow: settings → 1 scan → (2 duplicate) → 3 saved, or 4 not found / type it instead.
(() => {
  const $ = (id) => document.getElementById(id);

  const state = {
    pending: null, // { barcode, setNumber } waiting for YES/NO
    item: null, // the row just saved
    manualMode: 'notFound', // 'notFound' | 'typeInstead'
    screen: '',
    recent: { shop: [], storageLocation: [] },
    detailsOpen: true,
    busy: false,
  };

  // ---------- helpers ----------
  function show(name) {
    state.screen = name;
    document.querySelectorAll('.screen').forEach((s) => {
      s.hidden = s.id !== `screen-${name}`;
    });
    hideError();
    refreshHome();
    if (name === 'scan') startScanner();
    else Scanner.stop();
  }

  // The header bar goes back to scanning; the X shows when that cancels something.
  function refreshHome() {
    const atHome = state.screen === 'scan' || !Settings.load().configured;
    $('home').classList.toggle('at-home', atHome);
    $('home-x').hidden = atHome;
    $('home').setAttribute(
      'aria-label',
      atHome ? 'LEGO Scanner' : 'Cancel and go back to scanning',
    );
  }

  async function goHome() {
    if (state.busy) return;
    const s = state.screen;
    if (s === 'scan' || !Settings.load().configured) return;

    if (s === 'duplicate') {
      state.pending = null;
      toast('Nothing added.');
      show('scan');
      return;
    }

    // A box that was already saved: cancelling removes it again (undo).
    const savedBox =
      state.item && (s === 'saved' || (s === 'manual' && state.manualMode === 'notFound'));
    if (savedBox) {
      if (!window.confirm('Cancel this scan? The box will be removed from the sheet again.'))
        return;
      await withBusy(null, async () => {
        await Api.undo(state.item.itemId);
        state.item = null;
        toast('Scan cancelled. Nothing saved.');
        show('scan');
      });
      return;
    }

    // Settings, "Type it instead", or a box that's already complete.
    show('scan');
  }

  let toastTimer;
  function toast(text) {
    const el = $('toast');
    el.textContent = text;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.hidden = true;
    }, 3000);
  }
  function showError(text) {
    const el = $('error');
    el.textContent = text;
    el.hidden = false;
    $('toast').hidden = true;
  }
  function hideError() {
    $('error').hidden = true;
  }

  async function withBusy(button, fn, busyLabel = 'Saving…') {
    if (state.busy) return;
    state.busy = true;
    const label = button ? button.textContent : '';
    if (button) {
      button.classList.add('busy');
      button.textContent = busyLabel;
    }
    try {
      await fn();
    } catch (e) {
      showError(
        e instanceof ApiError ? e.message : 'Something went wrong. Nothing was confirmed as saved.',
      );
      console.error(e);
    } finally {
      state.busy = false;
      if (button) {
        button.classList.remove('busy');
        button.textContent = label;
      }
    }
  }

  const BARCODE_LENGTHS = [8, 12, 13];
  function classifyTyped(value) {
    const v = value.replace(/\s+/g, '');
    if (/^\d+$/.test(v) && BARCODE_LENGTHS.includes(v.length)) return { barcode: v };
    return { setNumber: v };
  }

  function formatPrice(p) {
    if (p === '' || p === null || p === undefined || isNaN(Number(p))) return '€ --';
    return '€ ' + Number(p).toFixed(2).replace('.', ',');
  }

  function refreshDemoBadge() {
    const demo = Settings.isDemo();
    $('demo-badge').hidden = !demo;
    $('simulate-form').hidden = !demo;
    refreshSheetLink();
  }

  // "Open sheet" link: the script tells the app its sheet's address (only with the right passcode).
  function refreshSheetLink() {
    const url = Settings.load().sheetUrl;
    const ok = /^https:\/\/docs\.google\.com\/spreadsheets\//.test(url);
    $('open-sheet').hidden = !ok;
    if (ok) $('open-sheet').href = url;
  }

  // A bound script always belongs to the same sheet, so the address only has to be fetched
  // once per script link. `force` (after saving Settings) fetches it again anyway.
  async function updateSheetUrl({ force = false } = {}) {
    const s = Settings.load();
    if (!s.scriptUrl || !s.configured) return;
    if (s.sheetUrl && !force) {
      refreshSheetLink();
      return;
    }
    try {
      const res = await Api.ping();
      if (res.sheetUrl && res.sheetUrl !== s.sheetUrl) Settings.save({ sheetUrl: res.sheetUrl });
    } catch (e) {
      // Not important enough to bother the user: the link just stays as it was.
      console.warn('Could not fetch the sheet link:', e.message);
    }
    refreshSheetLink();
  }

  // ---------- scanning ----------
  function startScanner() {
    Scanner.start('reader', (code) => {
      if (state.busy || $('screen-scan').hidden) return;
      submitScan({ barcode: code }, null);
    });
  }

  async function submitScan(payload, button) {
    await withBusy(button, async () => {
      const res = await Api.scan({ ...payload, confirm: false });
      if (res.status === 'duplicate') {
        state.pending = payload;
        $('dup-name').textContent =
          res.name || (res.setNumber ? `Set ${res.setNumber}` : `Barcode ${payload.barcode || ''}`);
        $('dup-count').textContent =
          res.count === 1 ? '1 copy in the sheet' : `${res.count} copies in the sheet`;
        $('dup-by').textContent = res.lastBy ? `Last added by ${res.lastBy}` : '';
        show('duplicate');
        return;
      }
      afterSaved(res.item, Boolean(payload.setNumber), res.recent);
    });
  }

  function afterSaved(item, typedSetNumber, recent) {
    state.item = item;
    if (recent) state.recent = recent;
    if (item.lookupStatus === 'not found' && !typedSetNumber) {
      openManual('notFound');
    } else {
      openSaved(item);
    }
  }

  // ---------- screen 3 ----------
  function openSaved(item) {
    const pic = $('saved-picture');
    if (item.imageUrl) {
      pic.style.backgroundImage = `url("${encodeURI(item.imageUrl)}")`;
      pic.textContent = '';
    } else {
      pic.style.backgroundImage = '';
      pic.textContent = 'Set picture';
    }
    $('saved-name').textContent = item.name || 'Name not found yet';
    $('saved-meta').textContent =
      `${item.setNumber ? `Set ${item.setNumber}` : `Barcode ${item.barcode}`} · ${formatPrice(item.retailPriceEur)}`;
    $('saved-copy').textContent = item.copyNumber > 1 ? ` · copy ${item.copyNumber}` : '';
    const credit = $('saved-credit');
    credit.innerHTML = '';
    if (item.boid) {
      // Brick Owl asks for a credit and link whenever its data is shown.
      const a = document.createElement('a');
      a.href = `https://www.brickowl.com/boid/${encodeURIComponent(item.boid)}`;
      a.target = '_blank';
      a.rel = 'noopener';
      a.textContent = 'Brick Owl';
      credit.append('Barcode matched via ', a);
      credit.hidden = false;
    } else {
      credit.hidden = true;
    }
    resetDetails();
    show('saved');
  }

  // ---------- screen 3: details form ----------
  function pressOne(selector, pressed) {
    document
      .querySelectorAll(selector)
      .forEach((b) => b.setAttribute('aria-pressed', String(b === pressed)));
  }

  // Contents defaults per condition: opened sets usually keep box and instructions,
  // bagged sets (no box, in plastic bags) usually have neither. The switches can still be changed.
  const CONTENT_DEFAULTS = { opened: true, bagged: false };

  function setCondition(value) {
    const before = currentCondition();
    document
      .querySelectorAll('.seg')
      .forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.condition === value)));
    const showContents = value in CONTENT_DEFAULTS;
    $('contents').hidden = !showContents;
    $('sealed-hint').hidden = value !== 'new';
    $('bagged-hint').hidden = value !== 'bagged';
    if (showContents && value !== before) {
      $('sw-box').setAttribute('aria-checked', String(CONTENT_DEFAULTS[value]));
      $('sw-instructions').setAttribute('aria-checked', String(CONTENT_DEFAULTS[value]));
    }
  }

  function currentCondition() {
    const b = document.querySelector('.seg[aria-pressed="true"]');
    return b ? b.dataset.condition : '';
  }

  function renderRecent(id, values) {
    const box = $(id);
    box.innerHTML = '';
    if (!values || !values.length) {
      box.hidden = true;
      return;
    }
    const label = document.createElement('span');
    label.className = 'muted small';
    label.textContent = 'Recent labels:';
    box.append(label);
    values.forEach((v) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = v; // textContent: values come from the sheet
      b.addEventListener('click', () => {
        $(box.dataset.target).value = v;
      });
      box.append(b);
    });
    box.hidden = false;
  }

  function setDetailsOpen(open) {
    state.detailsOpen = open;
    $('details-form').hidden = !open;
    $('details-toggle').setAttribute('aria-expanded', String(open));
    $('details-chevron').textContent = open ? '▲' : '▼';
  }

  function resetDetails() {
    $('details-form').reset();
    setCondition('');
    $('sw-box').setAttribute('aria-checked', 'true');
    $('sw-instructions').setAttribute('aria-checked', 'true');
    pressOne('.chip', document.querySelector('.chip[data-parts="not checked"]'));
    renderRecent('recent-shop', state.recent.shop);
    renderRecent('recent-location', state.recent.storageLocation);
    setDetailsOpen(state.detailsOpen);
  }

  /** Reads the form. Returns { details } with only the filled-in fields, or { error }. */
  function readDetails() {
    const d = {};
    const condition = currentCondition();
    if (condition) {
      d.condition = condition;
      if (condition in CONTENT_DEFAULTS) {
        d.hasBox = $('sw-box').getAttribute('aria-checked') === 'true';
        d.hasInstructions = $('sw-instructions').getAttribute('aria-checked') === 'true';
        const parts = document.querySelector('.chip[aria-pressed="true"]');
        if (parts) d.missingParts = parts.dataset.parts;
      }
    }
    const priceText = $('d-price').value.replace(/[€\s]/g, '').replace(',', '.');
    if (priceText) {
      const price = Number(priceText);
      if (!isFinite(price) || price < 0)
        return { error: 'The price should be a number, like 49,99.' };
      d.purchasePrice = Math.round(price * 100) / 100;
    }
    if ($('d-date').value) d.purchaseDate = $('d-date').value; // yyyy-mm-dd
    const text = (id) => $(id).value.trim();
    if (text('d-shop')) d.shop = text('d-shop');
    if (text('d-location')) d.storageLocation = text('d-location');
    if (text('d-notes')) d.notes = text('d-notes');
    return { details: d };
  }

  async function saveDetails(e) {
    e.preventDefault();
    const { error, details } = readDetails();
    if (error) {
      showError(error);
      return;
    }
    if (!Object.keys(details).length) {
      toast('Nothing filled in. Box kept as scanned.');
      show('scan');
      return;
    }
    await withBusy($('details-save'), async () => {
      const res = await Api.details(state.item.itemId, details);
      // Remember new labels right away, so the next box can reuse them.
      ['shop', 'storageLocation'].forEach((k) => {
        if (details[k])
          state.recent[k] = [details[k]]
            .concat(state.recent[k].filter((v) => v.toLowerCase() !== details[k].toLowerCase()))
            .slice(0, 4);
      });
      const skipped = res.skipped || [];
      toast(
        skipped.length
          ? `Details saved, except: ${skipped.join(', ')} (no column in the sheet).`
          : 'Details saved.',
      );
      state.item = null;
      show('scan');
    });
  }

  // ---------- screen 4 ----------
  function openManual(mode) {
    state.manualMode = mode;
    const typeInstead = mode === 'typeInstead';
    $('manual-title').textContent = typeInstead ? 'Type it instead' : '4. If not found';
    $('manual-lead').textContent = typeInstead ? 'No barcode to scan?' : 'Barcode not found';
    $('manual-label').textContent = typeInstead ? 'Set number or barcode' : 'Set number on box';
    $('manual-secondary').textContent = typeInstead ? 'Cancel' : 'Save for later';
    $('manual-input').value = '';
    show('manual');
    $('manual-input').focus();
  }

  async function submitManual(e) {
    e.preventDefault();
    const value = $('manual-input').value.trim();
    if (!value) {
      showError('Type the set number printed on the box.');
      return;
    }
    const button = $('manual-submit');

    if (state.manualMode === 'typeInstead') {
      await submitScan(classifyTyped(value), button);
      return;
    }
    // Not found: the row is already saved; add the set number to it.
    await withBusy(button, async () => {
      const res = await Api.setNumber(state.item.itemId, value.replace(/\s+/g, ''));
      afterSaved(res.item, true, res.recent);
    });
  }

  function manualSecondary() {
    if (state.manualMode === 'notFound')
      toast('Barcode saved. Fill in the set later in the sheet.');
    show('scan');
  }

  // ---------- settings ----------
  function openSettings() {
    const s = Settings.load();
    $('set-name').value = s.name;
    $('set-url').value = s.scriptUrl;
    $('set-passcode').value = s.passcode;
    $('settings-cancel').hidden = !s.configured;
    show('settings');
    updateSheetUrl({ force: true }); // refresh the sheet link in the background
  }

  function readSettingsForm() {
    const name = $('set-name').value.trim();
    const scriptUrl = $('set-url').value.trim();
    const passcode = $('set-passcode').value;
    if (!name) return { error: 'Fill in your name.' };
    if (scriptUrl && !/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(scriptUrl)) {
      return {
        error: 'The script link should look like https://script.google.com/macros/s/…/exec',
      };
    }
    if (scriptUrl && !passcode) return { error: 'Fill in the passcode.' };
    return { values: { name, scriptUrl, passcode } };
  }

  function saveSettings(e) {
    e.preventDefault();
    const { error, values } = readSettingsForm();
    if (error) {
      showError(error);
      return;
    }
    const before = Settings.load();
    if (values.scriptUrl !== before.scriptUrl) values.sheetUrl = ''; // another script, maybe another sheet
    if (!Settings.save(values)) {
      showError('Could not save settings on this phone.');
      return;
    }
    updateSheetUrl({ force: true });
    refreshDemoBadge();
    refreshHome();
    toast(
      values.scriptUrl
        ? 'Settings saved.'
        : 'Settings saved. Demo mode: nothing goes to the sheet.',
    );
    show('scan');
  }

  async function testConnection() {
    const { error, values } = readSettingsForm();
    if (error) {
      showError(error);
      return;
    }
    // Tests what's typed, without saving it yet.
    await withBusy(
      $('settings-test'),
      async () => {
        const res = await Api.ping(values);
        toast(`Connected: ${res.sheet}`);
      },
      'Testing…',
    );
  }

  // ---------- wire up ----------
  function init() {
    refreshDemoBadge();

    $('settings-form').addEventListener('submit', saveSettings);
    $('settings-test').addEventListener('click', testConnection);
    $('settings-cancel').addEventListener('click', () => show('scan'));
    $('home').addEventListener('click', goHome);

    // Turn the camera off while the app is in the background, back on when it returns.
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) Scanner.stop();
      else if (state.screen === 'scan') startScanner();
    });
    $('open-settings').addEventListener('click', openSettings);

    $('type-instead').addEventListener('click', () => openManual('typeInstead'));
    $('simulate-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const code = $('simulate-code').value.trim();
      $('simulate-code').value = '';
      if (code) submitScan(classifyTyped(code), e.submitter || null);
    });

    $('dup-yes').addEventListener('click', (e) =>
      withBusy(e.currentTarget, async () => {
        const res = await Api.scan({ ...state.pending, confirm: true });
        afterSaved(res.item, Boolean(state.pending.setNumber), res.recent);
      }),
    );
    $('dup-no').addEventListener('click', () => {
      state.pending = null;
      toast('Nothing added.');
      show('scan');
    });

    document.querySelectorAll('.seg').forEach((b) =>
      b.addEventListener('click', () => {
        // Tap again to clear: the condition is optional.
        setCondition(b.getAttribute('aria-pressed') === 'true' ? '' : b.dataset.condition);
      }),
    );
    document.querySelectorAll('.switch').forEach((b) =>
      b.addEventListener('click', () => {
        b.setAttribute('aria-checked', String(b.getAttribute('aria-checked') !== 'true'));
      }),
    );
    document
      .querySelectorAll('.chip')
      .forEach((b) => b.addEventListener('click', () => pressOne('.chip', b)));
    $('details-toggle').addEventListener('click', () => setDetailsOpen(!state.detailsOpen));
    $('details-form').addEventListener('submit', saveDetails);
    $('scan-next').addEventListener('click', () => {
      state.item = null;
      show('scan');
    });

    $('manual-form').addEventListener('submit', submitManual);
    $('manual-secondary').addEventListener('click', manualSecondary);

    if (Settings.load().configured) show('scan');
    else openSettings();
    updateSheetUrl(); // only asks the script if this phone doesn't know the sheet's address yet
  }

  init();
})();
