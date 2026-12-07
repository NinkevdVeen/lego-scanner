// Thin wrapper around html5-qrcode, so the library can be swapped later.
//
// Starting and stopping the camera take time. To avoid races (for example
// scan → duplicate → NO in quick succession), every start and stop goes
// through one queue: an operation only begins after the previous one has
// finished. `wanted` holds the latest request, so a start that is still
// queued when a stop arrives does nothing, and a stop that arrives while a
// start is running is applied as soon as that start finishes.
const Scanner = (() => {
  let instance = null;
  let running = false; // camera is actually on
  let wanted = false; // latest request: should the camera be on?
  let showingMessage = false;
  let handler = () => {};
  let elementId = '';
  let lastCode = '';
  let lastAt = 0;
  let queue = Promise.resolve();

  function enqueue(task) {
    const next = queue.then(task, task);
    queue = next.catch(() => {}); // a failed task must not block the queue
    return next;
  }

  function available() {
    return typeof window.Html5Qrcode === 'function';
  }

  function message(el, text) {
    el.innerHTML = '';
    const p = document.createElement('p');
    p.className = 'reader-message';
    p.textContent = text;
    el.appendChild(p);
    showingMessage = true;
  }

  function onScan(text) {
    const now = Date.now();
    if (text === lastCode && now - lastAt < 3000) return; // same box, still in view
    lastCode = text;
    lastAt = now;
    handler(text);
  }

  async function doStart() {
    if (!wanted || running) return;
    const el = document.getElementById(elementId);

    if (!available()) {
      message(
        el,
        'The scanner library could not be loaded. Check your connection, or use "Type it instead".',
      );
      return;
    }

    // Only clear our own message; never touch the view while the library owns it.
    if (showingMessage) {
      el.innerHTML = '';
      showingMessage = false;
    }

    const F = window.Html5QrcodeSupportedFormats;
    instance =
      instance ||
      new window.Html5Qrcode(elementId, {
        formatsToSupport: [F.EAN_13, F.EAN_8, F.UPC_A, F.UPC_E],
        // Use Chrome's built-in BarcodeDetector where the phone supports it.
        experimentalFeatures: { useBarCodeDetectorIfSupported: true },
        verbose: false,
      });

    try {
      await instance.start(
        { facingMode: 'environment' },
        {
          fps: 10,
          qrbox: (w, h) => ({
            width: Math.floor(w * 0.85),
            height: Math.floor(Math.min(h, w) * 0.45),
          }),
        },
        onScan,
        () => {
          /* no code in this frame */
        },
      );
      running = true;
    } catch (e) {
      running = false;
      const name = (e && e.name) || '';
      const text = /NotAllowed|Permission/i.test(name + e)
        ? "Camera access was blocked. Allow the camera for this site in Chrome's site settings, then reopen the app."
        : 'The camera could not start. Close other apps using it, or use "Type it instead".';
      message(el, text);
      return;
    }

    // A stop was requested while the camera was starting.
    if (!wanted) await doStop();
  }

  async function doStop() {
    if (!instance || !running) return;
    try {
      await instance.stop();
    } catch {
      /* already stopped */
    }
    running = false;
  }

  /** Turns the camera on. Resolves once this request (and any before it) is done. */
  function start(id, onCode) {
    elementId = id;
    handler = onCode;
    wanted = true;
    return enqueue(doStart);
  }

  /** Turns the camera off. Resolves once the camera is really off. */
  function stop() {
    wanted = false;
    return enqueue(doStop);
  }

  return { start, stop, available };
})();
