// Talks to the Apps Script web app, or to the demo backend when no link is set.
class ApiError extends Error {}

const Api = (() => {
  const TIMEOUT_MS = 20000;

  async function call(action, payload = {}, override = null) {
    const s = override || Settings.load();

    if (!s.scriptUrl) {
      const data = await MockBackend.handle(action, { ...payload, name: s.name });
      if (data.status === 'error') throw new ApiError(data.message);
      return data;
    }

    // Sent as text/plain so the browser doesn't do a CORS preflight,
    // which Apps Script web apps don't answer.
    const body = JSON.stringify({ action, passcode: s.passcode, name: s.name, ...payload });
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);

    let res;
    try {
      res = await fetch(s.scriptUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body,
        redirect: 'follow',
        signal: controller.signal,
      });
    } catch (e) {
      throw new ApiError(
        e.name === 'AbortError'
          ? 'The sheet took too long to answer. Nothing was confirmed as saved.'
          : 'Could not reach the sheet. Check your internet connection.',
      );
    } finally {
      clearTimeout(timer);
    }

    if (!res.ok) throw new ApiError(`The script answered with an error (HTTP ${res.status}).`);

    let data;
    try {
      data = await res.json();
    } catch {
      throw new ApiError('Unexpected answer from the script. Check the script link in Settings.');
    }
    if (!data || data.status === 'error') {
      throw new ApiError((data && data.message) || 'The script reported an error.');
    }
    return data;
  }

  return {
    ping: (override) => call('ping', {}, override),
    scan: ({ barcode, setNumber, confirm = false }) =>
      call('scan', { barcode, setNumber, confirm }),
    setNumber: (itemId, setNumber) => call('setNumber', { itemId, setNumber }),
    condition: (itemId, condition) => call('condition', { itemId, condition }),
    undo: (itemId) => call('undo', { itemId }),
    details: (itemId, details) => call('details', { itemId, details }),
  };
})();
