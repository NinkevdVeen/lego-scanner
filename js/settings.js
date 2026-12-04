// Settings kept on this phone only (localStorage). Never in the repo.
const Settings = (() => {
  const KEY = 'lego-scanner-settings';

  function load() {
    try {
      const raw = localStorage.getItem(KEY);
      const s = raw ? JSON.parse(raw) : {};
      return {
        name: s.name || '',
        scriptUrl: s.scriptUrl || '',
        passcode: s.passcode || '',
        configured: Boolean(s.configured),
      };
    } catch {
      return { name: '', scriptUrl: '', passcode: '', configured: false };
    }
  }

  function save(values) {
    const s = { ...load(), ...values, configured: true };
    try {
      localStorage.setItem(KEY, JSON.stringify(s));
      return true;
    } catch {
      return false;
    }
  }

  function isDemo() {
    return !load().scriptUrl;
  }

  return { load, save, isDemo };
})();
