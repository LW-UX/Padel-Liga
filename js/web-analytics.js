(function () {
  const { origin, pathname, search, hash } = window.location;
  if (window.top !== window || origin !== 'https://lw-ux.github.io' || !pathname.startsWith('/Padel-Liga/')) return;

  const query = new URLSearchParams(search);
  const fragment = new URLSearchParams(hash.slice(1));
  const authParameters = ['auth', 'confirmation_url', 'code', 'token_hash', 'access_token', 'refresh_token', 'error', 'error_description'];
  const opensAccount = pathname.replace(/\/$/, '') === '/Padel-Liga/konto' || query.get('konto') === '1';
  const opensAuthLink = authParameters.some(name => query.has(name) || fragment.has(name))
    || ['invite', 'recovery'].includes(fragment.get('type'));
  if (opensAccount || opensAuthLink) return;

  const beacon = document.createElement('script');
  beacon.type = 'module';
  beacon.src = 'https://static.cloudflareinsights.com/beacon.min.js';
  beacon.dataset.cfBeacon = JSON.stringify({ token: 'aae503d57e7f4f72bb34e0589c5fdd65' });
  document.body.append(beacon);
})();
