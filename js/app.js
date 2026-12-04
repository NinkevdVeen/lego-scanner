// Screen flow: settings → 1 scan → (2 duplicate) → 3 saved, or 4 not found / type it instead.
(() => {
  const $ = (id) => document.getElementById(id);

  const state = {
    pending: null,   // { barcode, setNumber } waiting for YES/NO
    item: null,      // the row just saved
    manualMode: 'notFound', // 'notFound' | 'typeInstead'
    screen: '',
    conditionChosen: false,
    busy: false,
  };

  // ---------- helpers ----------
  function show(name) {
    state.screen = name;
    document.querySelectorAll('.screen').forEach((s) => { s.hidden = s.id !== `screen-${name}`; });
    hideError();
    refreshHome();
    if (name === 'scan') startScanner(); else Scanner.stop();
  }

  // The header bar goes back to scanning; the X shows when that cancels something.
  function refreshHome() {
    const atHome = state.screen === 'scan' || !Settings.load().configured;
    $('home').classList.toggle('at-home', atHome);
    $('home-x').hidden = atHome;
    $('home').setAttribute('aria-label', atHome ? 'LEGO Scanner' : 'Cancel and go back to scanning');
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
    const savedBox = state.item && (
      (s === 'saved' && !state.conditionChosen) ||
      (s === 'manual' && state.manualMode === 'notFound')
    );
    if (savedBox) {
      if (!window.confirm('Cancel this scan? The box will be removed from the sheet again.')) return;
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
    toastTimer = setTimeout(() => { el.hidden = true; }, 3000);
  }
  function showError(text) {
    const el = $('error');
    el.textContent = text;
    el.hidden = false;
    $('toast').hidden = true;
  }
  function hideError() { $('error').hidden = true; }

  async function withBusy(button, fn, busyLabel = 'Saving…') {
    if (state.busy) return;
    state.busy = true;
    const label = button ? button.textContent : '';
    if (button) { button.classList.add('busy'); button.textContent = busyLabel; }
    try {
      await fn();
    } catch (e) {
      showError(e instanceof ApiError ? e.message : 'Something went wrong. Nothing was confirmed as saved.');
      console.error(e);
    } finally {
      state.busy = false;
      if (button) { button.classList.remove('busy'); button.textContent = label; }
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
        $('dup-name').textContent = res.name || (res.setNumber ? `Set ${res.setNumber}` : `Barcode ${payload.barcode || ''}`);
        $('dup-count').textContent = res.count === 1 ? '1 copy in the sheet' : `${res.count} copies in the sheet`;
        $('dup-by').textContent = res.lastBy ? `Last added by ${res.lastBy}` : '';
        show('duplicate');
        return;
      }
      afterSaved(res.item, Boolean(payload.setNumber));
    });
  }

  function afterSaved(item, typedSetNumber) {
    state.item = item;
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
    $('saved-number').textContent = item.setNumber ? `Set number ${item.setNumber}` : `Barcode ${item.barcode}`;
    $('saved-price').textContent = `Retail price: ${formatPrice(item.retailPriceEur)}`;
    $('saved-copy').textContent = item.copyNumber > 1 ? `Copy ${item.copyNumber}` : '';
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
    document.querySelectorAll('.condition').forEach((b) => b.setAttribute('aria-pressed', 'false'));
    state.conditionChosen = false;
    $('scan-next').disabled = true;
    show('saved');
  }

  async function chooseCondition(button) {
    const condition = button.dataset.condition;
    await withBusy(null, async () => {
      document.querySelectorAll('.condition').forEach((b) => { b.disabled = true; });
      try {
        await Api.condition(state.item.itemId, condition);
        document.querySelectorAll('.condition').forEach((b) => {
          b.setAttribute('aria-pressed', String(b === button));
        });
        state.conditionChosen = true;
        $('scan-next').disabled = false;
      } finally {
        document.querySelectorAll('.condition').forEach((b) => { b.disabled = false; });
      }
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
    if (!value) { showError('Type the set number printed on the box.'); return; }
    const button = $('manual-submit');

    if (state.manualMode === 'typeInstead') {
      await submitScan(classifyTyped(value), button);
      return;
    }
    // Not found: the row is already saved; add the set number to it.
    await withBusy(button, async () => {
      const res = await Api.setNumber(state.item.itemId, value.replace(/\s+/g, ''));
      afterSaved(res.item, true);
    });
  }

  function manualSecondary() {
    if (state.manualMode === 'notFound') toast('Barcode saved. Fill in the set later in the sheet.');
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
  }

  function readSettingsForm() {
    const name = $('set-name').value.trim();
    const scriptUrl = $('set-url').value.trim();
    const passcode = $('set-passcode').value;
    if (!name) return { error: 'Fill in your name.' };
    if (scriptUrl && !/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(scriptUrl)) {
      return { error: 'The script link should look like https://script.google.com/macros/s/…/exec' };
    }
    if (scriptUrl && !passcode) return { error: 'Fill in the passcode.' };
    return { values: { name, scriptUrl, passcode } };
  }

  function saveSettings(e) {
    e.preventDefault();
    const { error, values } = readSettingsForm();
    if (error) { showError(error); return; }
    if (!Settings.save(values)) { showError('Could not save settings on this phone.'); return; }
    refreshDemoBadge();
    refreshHome();
    toast(values.scriptUrl ? 'Settings saved.' : 'Settings saved. Demo mode: nothing goes to the sheet.');
    show('scan');
  }

  async function testConnection() {
    const { error, values } = readSettingsForm();
    if (error) { showError(error); return; }
    // Tests what's typed, without saving it yet.
    await withBusy($('settings-test'), async () => {
      const res = await Api.ping(values);
      toast(`Connected: ${res.sheet}`);
    }, 'Testing…');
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

    $('dup-yes').addEventListener('click', (e) => withBusy(e.currentTarget, async () => {
      const res = await Api.scan({ ...state.pending, confirm: true });
      afterSaved(res.item, Boolean(state.pending.setNumber));
    }));
    $('dup-no').addEventListener('click', () => {
      state.pending = null;
      toast('Nothing added.');
      show('scan');
    });

    document.querySelectorAll('.condition').forEach((b) => b.addEventListener('click', () => chooseCondition(b)));
    $('scan-next').addEventListener('click', () => show('scan'));

    $('manual-form').addEventListener('submit', submitManual);
    $('manual-secondary').addEventListener('click', manualSecondary);

    if (Settings.load().configured) show('scan'); else openSettings();
  }

  init();
})();
