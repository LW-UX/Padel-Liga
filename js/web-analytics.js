(function () {
  const { origin, pathname, search, hash } = window.location;
  if (window.top !== window || origin !== 'https://padelliga.envidual.com') return;

  const query = new URLSearchParams(search);
  const fragment = new URLSearchParams(hash.slice(1));
  const authParameters = ['auth', 'confirmation_url', 'code', 'token_hash', 'access_token', 'refresh_token', 'error', 'error_description'];
  const isAccountPath = path => path.split('/').includes('konto');
  const opensAccount = isAccountPath(pathname) || query.get('konto') === '1';
  const opensAuthLink = authParameters.some(name => query.has(name) || fragment.has(name))
    || ['invite', 'recovery'].includes(fragment.get('type'));
  if (opensAccount || opensAuthLink) return;

  // Eigener Zähler: sendet nur den Seitenpfad und speichert nichts im Browser.
  // Angemeldete Admins werden nicht gezählt; dafür wird nur die bereits geladene
  // Kontorolle der Seite abgefragt, und keine Kontoinformation verlässt den Browser.
  const endpoint = 'https://ufpaeluwcqynzudhmrro.supabase.co/functions/v1/nutzung';
  const isAdmin = () => window.PadelKonto?.getProfile?.()?.app_role === 'admin';
  let accountKnown = false;
  let waiting = false;
  let counted = null;
  let pending = null;

  function accountReady() {
    if (accountKnown) return;
    accountKnown = true;
    if (waiting) send();
  }

  function send() {
    clearTimeout(pending);
    pending = null;
    // Bis die Kontorolle bekannt ist, wartet der erste Aufruf; ohne Konto-Initialisierung höchstens zehn Sekunden.
    if (!accountKnown) { waiting = true; return; }
    waiting = false;
    if (isAdmin()) return;
    const path = window.location.pathname;
    if (path === counted || isAccountPath(path) || new URLSearchParams(window.location.search).get('konto') === '1') return;
    counted = path;
    fetch(endpoint, {
      method: 'POST', body: JSON.stringify({ path }), keepalive: true, credentials: 'omit',
      headers: { 'Content-Type': 'text/plain' }
    }).catch(() => {});
  }

  // Erst ein Pfad, der kurz stehen bleibt, zählt; Umleitungen beim Laden und schnelles Wischen bleiben außen vor.
  function schedule() {
    clearTimeout(pending);
    pending = setTimeout(send, 1000);
  }

  ['pushState', 'replaceState'].forEach(method => {
    const original = history[method];
    history[method] = function (...args) {
      const result = original.apply(this, args);
      schedule();
      return result;
    };
  });
  window.addEventListener('popstate', schedule);
  window.addEventListener('pagehide', () => {
    if (!pending && !waiting) return;
    accountKnown = true;
    send();
  });
  window.addEventListener('padel:account-initialized', accountReady, { once: true });
  setTimeout(accountReady, 10000);
  schedule();
})();
