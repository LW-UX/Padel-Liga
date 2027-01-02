#!/Applications/ChatGPT.app/Contents/Resources/cua_node/bin/node

import { readFile, readdir } from 'node:fs/promises';
import { createHmac, randomUUID } from 'node:crypto';
import { basename, dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const projectRef = 'ufpaeluwcqynzudhmrro';
const resource = `https://mcp.supabase.com/mcp?project_ref=${projectRef}&features=database,functions,debugging`;
const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const migrationsDirectory = resolve(repositoryRoot, 'supabase/migrations');
const functionsDirectory = resolve(repositoryRoot, 'supabase/functions');
const tokenFile = resolve(repositoryRoot, '.codex-secrets/supabase-access-token');

const [command, argument, originalRecipientsArgument] = process.argv.slice(2);

if (!command) {
  fail('Aufruf: supabase-mcp.mjs <list-tools|list-migrations|apply-migration|execute-sql|list-functions|get-function|deploy-function|delete-function|invoke-invite-reminders|get-logs|store-notification-service-key|get-auth-email-settings|update-recovery-template|update-account-email-templates> [Datei oder Function]');
}

let accessToken;
try {
  accessToken = (await readFile(tokenFile, 'utf8')).trim();
} catch {
  fail('Der lokale Supabase-Zugriffsschlüssel fehlt.');
}

let requestId = 0;
let sessionId;

async function rpc(method, params, notification = false) {
  const response = await fetch(resource, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${accessToken}`,
      accept: 'application/json, text/event-stream',
      'content-type': 'application/json',
      ...(sessionId ? { 'mcp-session-id': sessionId } : {})
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      ...(notification ? {} : { id: ++requestId }),
      method,
      ...(params === undefined ? {} : { params })
    })
  });

  if (!response.ok) {
    fail(`Supabase-Verbindung fehlgeschlagen (HTTP ${response.status}).`);
  }

  sessionId ||= response.headers.get('mcp-session-id');
  if (notification || response.status === 202) return null;

  const body = await response.text();
  const dataLine = body.split(/\r?\n/).find((line) => line.startsWith('data:'));
  const message = JSON.parse(dataLine ? dataLine.slice(5).trim() : body);
  if (message.error) fail(message.error.message || 'Supabase-MCP-Fehler.');
  return message.result;
}

function fail(message) {
  console.error(message);
  process.exit(1);
}

function printToolResult(result) {
  if (result?.isError) {
    const message = (result.content || []).map((item) => item.text || '').join('\n');
    fail(message || 'Die Supabase-Aktion ist fehlgeschlagen.');
  }

  const text = (result?.content || [])
    .map((item) => item.text || '')
    .filter(Boolean)
    .join('\n');
  console.log(text || 'Supabase-Aktion erfolgreich abgeschlossen.');
}

async function managementRequest(path, options = {}) {
  const response = await fetch(`https://api.supabase.com/v1/projects/${projectRef}${path}`, {
    ...options,
    headers: {
      authorization: `Bearer ${accessToken}`,
      ...(options.body ? { 'content-type': 'application/json' } : {}),
      ...options.headers,
    },
  });

  if (!response.ok) {
    const detail = await response.text();
    fail(`Supabase-Management-API fehlgeschlagen (HTTP ${response.status}): ${detail}`);
  }

  const text = await response.text();
  return text ? JSON.parse(text) : null;
}

function requireFilePath(path, { migration = false } = {}) {
  if (!path) fail('Eine Datei muss angegeben werden.');
  const absolutePath = resolve(repositoryRoot, path);

  if (migration) {
    const pathWithinMigrations = relative(migrationsDirectory, absolutePath);
    if (
      pathWithinMigrations.startsWith('..') ||
      pathWithinMigrations === '' ||
      !absolutePath.endsWith('.sql')
    ) {
      fail('Migrationen müssen aus supabase/migrations stammen.');
    }
  }

  return absolutePath;
}

function requireFunctionPath(slug) {
  if (!slug || !/^[a-z0-9-]+$/.test(slug)) fail('Eine gültige Function muss angegeben werden.');
  return resolve(functionsDirectory, slug);
}

async function readFunctionFiles(directory, current = directory) {
  const files = [];
  for (const entry of await readdir(current, { withFileTypes: true })) {
    const absolutePath = resolve(current, entry.name);
    if (entry.isDirectory()) files.push(...await readFunctionFiles(directory, absolutePath));
    else if (entry.isFile()) {
      files.push({
        name: relative(directory, absolutePath),
        content: await readFile(absolutePath, 'utf8')
      });
    }
  }
  return files;
}

await rpc('initialize', {
  protocolVersion: '2025-03-26',
  capabilities: {},
  clientInfo: { name: 'Codex Padel-Liga', version: '1.0' }
});
await rpc('notifications/initialized', undefined, true);

if (command === 'list-tools') {
  console.log(JSON.stringify(await rpc('tools/list', {}), null, 2));
} else if (command === 'list-migrations') {
  printToolResult(await rpc('tools/call', { name: 'list_migrations', arguments: {} }));
} else if (command === 'apply-migration') {
  const migrationPath = requireFilePath(argument, { migration: true });
  const query = await readFile(migrationPath, 'utf8');
  const name = basename(migrationPath).replace(/^\d+_/, '').replace(/\.sql$/, '');
  printToolResult(await rpc('tools/call', {
    name: 'apply_migration',
    arguments: { name, query }
  }));
} else if (command === 'execute-sql') {
  const sqlPath = requireFilePath(argument);
  const query = await readFile(sqlPath, 'utf8');
  printToolResult(await rpc('tools/call', {
    name: 'execute_sql',
    arguments: { query }
  }));
} else if (command === 'list-functions') {
  printToolResult(await rpc('tools/call', { name: 'list_edge_functions', arguments: {} }));
} else if (command === 'get-function') {
  if (!argument) fail('Eine Function muss angegeben werden.');
  printToolResult(await rpc('tools/call', {
    name: 'get_edge_function',
    arguments: { function_slug: argument }
  }));
} else if (command === 'get-logs') {
  printToolResult(await rpc('tools/call', {
    name: 'get_logs',
    arguments: { service: argument || 'edge-function' }
  }));
} else if (command === 'store-playtomic-session') {
  const { startSessionSetup } = await import('./playtomic-session-setup.mjs');
  const { url } = await startSessionSetup({ projectRef, accessToken, bookingId: argument });
  console.log(url);
} else if (command === 'deploy-function') {
  const functionPath = requireFunctionPath(argument);
  let files = await readFunctionFiles(functionPath);
  if (!files.some((file) => file.name === 'index.ts')) fail('Der Function-Einstieg index.ts fehlt.');
  let entrypointPath = 'index.ts';
  if (argument === 'league-draw') {
    const { edgeGenerator } = await import('./league-schedule/edge.mjs');
    files.push({ name: 'generator.js', content: await edgeGenerator() });
  }
  if (['court-access-code', 'send-match-notifications'].includes(argument)) {
    files = files.map(file => ({ ...file, name: `${argument}/${file.name}` }));
    const shared = ['_shared/playtomic-access-code.ts', '_shared/playtomic-session.ts'];
    if (argument === 'send-match-notifications') shared.push('_shared/playtomic-activity.ts');
    for (const name of shared) {
      files.push({ name, content: await readFile(resolve(functionsDirectory, name), 'utf8') });
    }
    entrypointPath = `${argument}/index.ts`;
  }
  if (argument === 'receive-court-booking') {
    files = files.map(file => ({ ...file, name: `${argument}/${file.name}` }));
    files.push({ name: '_shared/playtomic-booking-mail.ts',
      content: await readFile(resolve(functionsDirectory, '_shared/playtomic-booking-mail.ts'), 'utf8') });
    entrypointPath = `${argument}/index.ts`;
  }
  if (argument === 'court-planning') {
    files = files.map(file => ({ ...file, name: `${argument}/${file.name}` }));
    for (const name of ['reader.ts', 'data.ts', 'errors.ts', 'request-headers.ts', 'club-metadata.ts']) {
      const source = `court-availability/${name}`;
      files.push({ name: source, content: await readFile(resolve(functionsDirectory, source), 'utf8') });
    }
    entrypointPath = `${argument}/index.ts`;
  }
  if (argument === 'service-status-check') {
    files = files.map(file => ({ ...file, name: `${argument}/${file.name}` }));
    for (const name of ['court-availability/reader.ts', 'court-availability/data.ts', 'court-availability/errors.ts',
      'court-availability/request-headers.ts', 'court-availability/club-metadata.ts',
      '_shared/playtomic-access-code.ts', '_shared/playtomic-session.ts',
      'court-planning/outlook.ts', 'court-planning/planning.ts', 'send-match-notifications/court-access-alerts.ts']) {
      files.push({ name, content: await readFile(resolve(functionsDirectory, name), 'utf8') });
    }
    entrypointPath = `${argument}/index.ts`;
  }
  if (argument === 'racket-availability') {
    files = files.map(file => ({ ...file, name: `${argument}/${file.name}` }));
    files.push({ name: 'racket-booking/slot.ts',
      content: await readFile(resolve(functionsDirectory, 'racket-booking/slot.ts'), 'utf8') });
    entrypointPath = `${argument}/index.ts`;
  }
  printToolResult(await rpc('tools/call', {
    name: 'deploy_edge_function',
    arguments: {
      name: argument,
      entrypoint_path: entrypointPath,
      // Verfügbarkeit und Seitenaufrufzähler sind öffentlich; der Empfangs-Webhook prüft
      // stattdessen zwingend seine Resend-/Svix-Signatur vor jedem Zugriff.
      verify_jwt: !['court-availability', 'court-planning', 'racket-availability', 'receive-court-booking', 'send-invite-reminders', 'nutzung'].includes(argument),
      files
    }
  }));
} else if (command === 'invoke-court-availability') {
  // Public, read-only endpoint; no session, token renewal or database writes.
  const { isDate } = await import('../supabase/functions/court-availability/data.ts');
  if (!isDate(argument)) fail('Ein gültiger Prüftag fehlt.');
  const config = await readFile(resolve(repositoryRoot, 'data/supabase-config.js'), 'utf8');
  const key = /publishableKey:\s*"([^"\r\n]+)"/.exec(config)?.[1];
  if (!key) fail('Der öffentliche Projektschlüssel fehlt.');
  const response = await fetch(`https://${projectRef}.supabase.co/functions/v1/court-availability`, {
    method: 'POST', headers: { apikey: key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ date: argument }), signal: AbortSignal.timeout(20000),
  });
  const body = await response.json();
  console.log(JSON.stringify({ status: response.status, ...body }));
} else if (['probe-court-availability', 'probe-public-court-availability', 'setup-playtomic-availability-session'].includes(command)) {
  // Only probe-court-availability may renew the shared session and needs write approval.
  // Public/browser diagnostics never use that session or write booking data.
  const { isDate } = await import('../supabase/functions/court-availability/data.ts');
  if (!isDate(argument)) fail('Ein gültiger Prüftag fehlt.');
  const slug = 'court-availability-probe';
  const probeKey = randomUUID();
  const files = (await readFunctionFiles(requireFunctionPath(slug))).map(file => ({
    ...file, name: `${slug}/${file.name}`, content: file.content.replace('__AVAILABILITY_PROBE_KEY__', probeKey),
  }));
  for (const name of ['court-availability/data.ts', 'court-availability/errors.ts', 'court-availability/request-headers.ts', '_shared/playtomic-access-code.ts', '_shared/playtomic-session.ts']) {
    files.push({ name, content: await readFile(resolve(functionsDirectory, name), 'utf8') });
  }
  const deployed = await rpc('tools/call', { name: 'deploy_edge_function', arguments: {
    name: slug, entrypoint_path: `${slug}/index.ts`, verify_jwt: false, files,
  } });
  if (deployed?.isError) fail('Der geschützte Verfügbarkeitsprüfer konnte nicht bereitgestellt werden.');
  try {
    if (command === 'setup-playtomic-availability-session') {
      const { startAvailabilitySessionSetup } = await import('./playtomic-availability-session-setup.mjs');
      const setup = await startAvailabilitySessionSetup({
        date: argument,
        probe: async ({ date, cookie, userAgent }) => {
          const response = await fetch(`https://${projectRef}.supabase.co/functions/v1/${slug}`, {
            method: 'POST', headers: { Authorization: `Bearer ${probeKey}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ date, browserCookie: cookie, userAgent }), signal: AbortSignal.timeout(40000),
          });
          return response.json();
        },
        storeSession: async session => {
          const response = await fetch(`https://api.supabase.com/v1/projects/${projectRef}/secrets`, {
            method: 'POST', headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
            body: JSON.stringify([{ name: 'PLAYTOMIC_AVAILABILITY_SESSION', value: JSON.stringify(session) }]),
            redirect: 'error', signal: AbortSignal.timeout(15000),
          });
          await response.body?.cancel().catch(() => {});
          if (!response.ok) throw new Error('Server-Hinterlegung fehlgeschlagen.');
        },
        onResult: result => console.log(JSON.stringify(result)),
      });
      console.log(JSON.stringify({ setupUrl: setup.url, expiresInMinutes: 30 }));
      const stop = () => setup.close();
      process.once('SIGINT', stop);
      process.once('SIGTERM', stop);
      try { console.log(JSON.stringify({ setupFinished: await setup.done })); }
      finally {
        process.removeListener('SIGINT', stop);
        process.removeListener('SIGTERM', stop);
        setup.close();
      }
    } else {
      const response = await fetch(`https://${projectRef}.supabase.co/functions/v1/${slug}`, {
        method: 'POST', headers: { Authorization: `Bearer ${probeKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ date: argument, publicHeadersOnly: command === 'probe-public-court-availability' }), signal: AbortSignal.timeout(60000),
      });
      // The probe returns sanitized counts/statuses only, never session tokens or response content.
      const result = await response.json();
      console.log(JSON.stringify(result));
      if (!response.ok || !result.configured) process.exitCode = 1;
    }
  } finally {
    await managementRequest(`/functions/${slug}`, { method: 'DELETE' });
  }
} else if (['probe-court-access-codes', 'diagnose-court-access-codes', 'refresh-playtomic-session'].includes(command)) {
  // diagnose-… liest nur (Berechtigung + ein Playtomic-GET), ohne Cache- oder Störungsschreibvorgänge.
  // refresh-playtomic-session verlängert zusätzlich die Sitzung und schreibt nur den privaten Sitzungsspeicher.
  const diagnoseOnly = command !== 'probe-court-access-codes';
  const withSession = command === 'refresh-playtomic-session';
  const matchIds = (argument || '').split(',').filter(Boolean);
  if (!matchIds.length || matchIds.length > 10 || matchIds.some(id => id.length > 200)) fail('Partie-IDs für die Prüfung fehlen.');
  const secrets = await managementRequest('/secrets');
  if (!secrets.some(secret => secret.name === 'PLAYTOMIC_READ_ONLY_SESSION_COOKIE')) {
    console.log(JSON.stringify({ configured: false }));
    process.exitCode = 1;
  } else {
    const slug = 'court-access-code-probe';
    const actorResult = await rpc('tools/call', { name: 'execute_sql', arguments: { query:
      "select profile.id from public.profiles as profile join auth.users as account on account.id = profile.id where profile.app_role = 'admin' and account.email_confirmed_at is not null limit 1" } });
    if (actorResult?.isError) fail('Der bestätigte Prüf-Admin konnte nicht ermittelt werden.');
    const actorText = (actorResult.content || []).map(item => item.text || '').join('\n');
    let actorData;
    try { actorData = JSON.parse(actorText).result || actorText; } catch { actorData = actorText; }
    const actorId = String(actorData).match(/"id"\s*:\s*"([0-9a-f-]{36})"/i)?.[1];
    if (!actorId) fail('Ein bestätigter Prüf-Admin fehlt.');
    const probeKey = randomUUID();
    const files = (await readFunctionFiles(requireFunctionPath(slug))).map(file => ({
      ...file, name: `${slug}/${file.name}`, content: file.content.replace('__COURT_PROBE_KEY__', probeKey),
    }));
    for (const path of ['court-access-code/handler.ts', '_shared/playtomic-access-code.ts', '_shared/playtomic-session.ts']) {
      files.push({ name: path, content: await readFile(resolve(functionsDirectory, path), 'utf8') });
    }
    const deployed = await rpc('tools/call', { name: 'deploy_edge_function', arguments: {
      name: slug, entrypoint_path: `${slug}/index.ts`, verify_jwt: false, files,
    } });
    if (deployed?.isError) fail('Der geschützte Prüfer konnte nicht bereitgestellt werden.');
    try {
      const response = await fetch(`https://${projectRef}.supabase.co/functions/v1/${slug}`, {
        method: 'POST', headers: { Authorization: `Bearer ${probeKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ matchIds, actorId, diagnoseOnly, withSession }), signal: AbortSignal.timeout(60000),
      });
      const result = await response.json();
      // Only sanitized diagnostics are returned by the probe, never codes/keys.
      console.log(JSON.stringify(result));
      if (!response.ok || !result.configured || (!diagnoseOnly && result.results?.some(row => !row.codePresent || !row.cacheConfirmed))) process.exitCode = 1;
    } finally {
      await managementRequest(`/functions/${slug}`, { method: 'DELETE' });
    }
  }
} else if (command === 'set-booking-mail-assignment-alias') {
  const mailbox = (argument || '').trim().toLowerCase();
  const account = (originalRecipientsArgument || '').trim().toLowerCase();
  const email = /^[^\s@,=]+@[^\s@,=]+\.[^\s@,=]+$/;
  if (!email.test(mailbox) || !email.test(account) || mailbox === account || mailbox === 'no-reply@playtomic.io') {
    fail('Eine separate Postfachadresse und die zugehörige Liga-Kontoadresse werden benötigt.');
  }
  await managementRequest('/secrets', { method: 'POST', body: JSON.stringify([
    { name: 'RESEND_BOOKING_ASSIGNMENT_ALIAS', value: `${mailbox}=${account}` }
  ]) });
  console.log('Buchungsmail-Postfach dem Liga-Konto zugeordnet.');
} else if (['list-booking-mail', 'inspect-booking-mail', 'inspect-booking-access', 'diagnose-booking-mail', 'normalize-booking-mail', 'configure-booking-mail', 'replay-booking-mail'].includes(command)) {
  const slug = 'resend-booking-setup';
  const files = (await readFunctionFiles(requireFunctionPath(slug))).map(file => ({ ...file, name: `${slug}/${file.name}` }));
  for (const name of ['_shared/playtomic-booking-mail.ts', '_shared/playtomic-session.ts', '_shared/playtomic-access-code.ts', 'receive-court-booking/handler.ts', 'receive-court-booking/outlook-forward.ts', 'receive-court-booking/runtime.ts']) {
    files.push({ name, content: await readFile(resolve(functionsDirectory, name), 'utf8') });
  }
  const deployed = await rpc('tools/call', { name: 'deploy_edge_function', arguments: {
    name: slug, entrypoint_path: `${slug}/index.ts`, verify_jwt: false, files
  } });
  if (deployed?.isError) fail('Der geschützte Resend-Einrichtungshelfer konnte nicht bereitgestellt werden.');
  try {
    const keys = await managementRequest('/api-keys?reveal=true');
    const serviceKey = keys.find(key => key.type === 'secret')?.api_key;
    if (!serviceKey) throw new Error('Der Projektzugang ist nicht verfügbar.');
    const inspect = ['inspect-booking-mail', 'inspect-booking-access', 'list-booking-mail', 'normalize-booking-mail', 'diagnose-booking-mail'].includes(command);
    const body = command === 'list-booking-mail' ? { mode: 'recent' }
      : command === 'inspect-booking-access' ? { mode: 'access', emailIds: (argument || '').split(',').filter(Boolean) }
      : command === 'diagnose-booking-mail' ? { mode: 'diagnose', emailId: argument }
      : command === 'normalize-booking-mail' ? { mode: 'normalize', emailIds: (argument || '').split(',').filter(Boolean) }
      : inspect ? { mode: 'inspect', emailIds: (argument || '').split(',').filter(Boolean), probeAccess: originalRecipientsArgument === 'probe-access' }
      : { mode: 'configure' };
    const response = await fetch(`https://${projectRef}.supabase.co/functions/v1/${slug}`, {
      method: 'POST', headers: { Authorization: `Bearer ${serviceKey}`, apikey: serviceKey, 'Content-Type': 'application/json' },
      body: JSON.stringify(body), signal: AbortSignal.timeout(60000)
    });
    const result = await response.json();
    if (!response.ok) throw new Error(`Resend-Einrichtung: ${/^[a-z_0-9]+$/.test(result.error || '') ? result.error : 'nicht_verfügbar'}`);
    if (inspect) console.log(JSON.stringify(result));
    else if (command === 'replay-booking-mail') {
      if (!/^whsec_[A-Za-z0-9+/=]+$/.test(result.signingSecret || '')) throw new Error('Ungültiger Signing-Schlüssel.');
      const ids = (argument || '').split(',').filter(Boolean);
      if (!ids.length || ids.length > 5 || ids.some(id => !/^[0-9a-f-]{36}$/i.test(id))) throw new Error('Ungültige Mail-IDs.');
      const signatureKey = Buffer.from(result.signingSecret.slice(6), 'base64');
      for (const emailId of ids) {
        const messageId = `msg_manual_${randomUUID()}`;
        const timestamp = String(Math.floor(Date.now() / 1000));
        const payload = JSON.stringify({ type: 'email.received', data: { email_id: emailId } });
        const signature = createHmac('sha256', signatureKey).update(`${messageId}.${timestamp}.${payload}`).digest('base64');
        const replay = await fetch(`https://${projectRef}.supabase.co/functions/v1/receive-court-booking`, {
          method: 'POST', headers: { 'Content-Type': 'application/json', 'svix-id': messageId,
            'svix-timestamp': timestamp, 'svix-signature': `v1,${signature}` },
          body: payload, signal: AbortSignal.timeout(60000)
        });
        const outcome = await replay.json();
        console.log(JSON.stringify({ emailId, http: replay.status, status: outcome.status,
          bookingStatus: outcome.result?.status, bookingId: outcome.result?.bookingId, reason: outcome.reason }));
        if (!replay.ok || outcome.status !== 'processed') process.exitCode = 1;
      }
    } else {
      if (!/^whsec_[A-Za-z0-9+/=]+$/.test(result.signingSecret || '')) throw new Error('Ungültiger Signing-Schlüssel.');
      const forwarders = (argument || '').split(',').map(value => value.trim().toLowerCase()).filter(Boolean);
      if (!forwarders.length || forwarders.some(value => !/^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/.test(value))) throw new Error('Freigegebene Weiterleitungsabsender fehlen.');
      const originalRecipients = (originalRecipientsArgument || '').split(',').map(value => value.trim().toLowerCase()).filter(Boolean);
      if (originalRecipients.some(value => !/^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/.test(value))
        || forwarders.includes('no-reply@playtomic.io') && !originalRecipients.length) throw new Error('Ursprüngliche Empfänger für die Umleitung fehlen.');
      await managementRequest('/secrets', { method: 'POST', body: JSON.stringify([
        { name: 'RESEND_BOOKING_WEBHOOK_SECRET', value: result.signingSecret },
        { name: 'RESEND_BOOKING_RECIPIENT', value: 'buchungen@kiroimyon.resend.app' },
        { name: 'RESEND_BOOKING_FORWARDERS', value: forwarders.join(',') },
        { name: 'RESEND_BOOKING_ORIGINAL_RECIPIENTS', value: originalRecipients.join(',') }
      ]) });
      console.log(JSON.stringify({ configured: true, webhookId: result.webhookId, recipient: 'buchungen@kiroimyon.resend.app', forwarders, originalRecipients }));
    }
  } catch (error) {
    process.exitCode = 1;
    console.error(/^Resend-Einrichtung: [a-z_0-9]+$/.test(error.message || '')
      ? error.message : 'Die Resend-Einrichtung konnte nicht abgeschlossen werden.');
  } finally {
    await managementRequest(`/functions/${slug}`, { method: 'DELETE' });
  }
} else if (command === 'upload-player-image') {
  // Explicit admin operation: <player-id> <directory containing profile.webp and thumb.jpg>.
  const playerId = argument;
  if (!/^[a-z][a-z0-9_]*$/.test(playerId || '') || !originalRecipientsArgument) {
    fail('Aufruf: upload-player-image <Spieler-ID> <Bildverzeichnis>');
  }
  const directory = resolve(originalRecipientsArgument);
  const images = await Promise.all([
    ['profile.webp', 'image/webp'], ['thumb.jpg', 'image/jpeg']
  ].map(async ([name, contentType]) => {
    const body = await readFile(resolve(directory, name));
    const valid = name.endsWith('.webp')
      ? body.toString('ascii', 0, 4) === 'RIFF' && body.toString('ascii', 8, 12) === 'WEBP'
      : body[0] === 0xff && body[1] === 0xd8;
    if (!valid || body.length > 524288) fail(`Ungültiges Bildformat oder zu große Datei: ${name}`);
    return { name, contentType, body };
  }));
  const keys = await managementRequest('/api-keys?reveal=true');
  const serviceKey = keys.find(key => key.name === 'service_role')?.api_key
    || keys.find(key => key.type === 'secret')?.api_key;
  if (!serviceKey) fail('Der Projektzugang ist nicht verfügbar.');
  const headers = { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` };
  printToolResult(await rpc('tools/call', {
    name: 'execute_sql', arguments: {
      query: `do $check$ begin if not exists (select 1 from public.players where id = '${playerId}') then raise exception 'Spieler nicht gefunden'; end if; end $check$;`
    }
  }));
  for (const { name, contentType, body } of images) {
    const response = await fetch(`https://${projectRef}.supabase.co/storage/v1/object/player-images/${playerId}/${name}`, {
      method: 'POST', headers: { ...headers, 'Content-Type': contentType, 'x-upsert': 'true', 'cache-control': 'max-age=31536000' },
      body, signal: AbortSignal.timeout(30000)
    });
    if (!response.ok) fail(`Bild-Upload fehlgeschlagen: ${name} (HTTP ${response.status}).`);
  }
  for (const { name, body } of images) {
    const response = await fetch(`https://${projectRef}.supabase.co/storage/v1/object/public/player-images/${playerId}/${name}?verify=${randomUUID()}`, {
      signal: AbortSignal.timeout(30000)
    });
    if (!response.ok || !body.equals(Buffer.from(await response.arrayBuffer()))) {
      fail(`Öffentliche Bildprüfung fehlgeschlagen: ${name}.`);
    }
  }
  printToolResult(await rpc('tools/call', {
    name: 'execute_sql', arguments: {
      query: `update public.players set profile_image_version = clock_timestamp() where id = '${playerId}' returning id, profile_image_version;`
    }
  }));
} else if (command === 'prepare-player-invitation-account') {
  // Creates an unconfirmed invitation account; tokens are discarded, never printed.
  // Requires an already assigned player email and explicit authorization by the admin.
  const { playerId, email: rawEmail } = JSON.parse(await readFile(requireFilePath(argument), 'utf8'));
  const email = String(rawEmail || '').trim().toLowerCase();
  if (!/^[a-z][a-z0-9_]*$/.test(playerId || '') || !/^[a-z0-9._+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(email)) {
    fail('Ungültige Spieler-ID oder E-Mail-Adresse.');
  }
  // The validated email contains no SQL quoting characters.
  printToolResult(await rpc('tools/call', { name: 'execute_sql', arguments: {
    query: `do $check$ begin
      if not exists (select 1 from private.player_email_allowlist where player_id = '${playerId}' and app_role = 'player' and email_hash = extensions.digest('${email}', 'sha256')) then
        raise exception 'Keine passende Spielerzuordnung';
      end if;
      if exists (select 1 from auth.users where lower(email) = '${email}') then
        raise exception 'Konto existiert bereits; vorhandene Einladung verwenden';
      end if;
    end $check$;`
  } }));
  const keys = await managementRequest('/api-keys?reveal=true');
  const serviceKey = keys.find(key => key.type === 'secret')?.api_key;
  if (!serviceKey) fail('Der Projektzugang ist nicht verfügbar.');
  const response = await fetch(`https://${projectRef}.supabase.co/auth/v1/admin/generate_link`, {
    method: 'POST', headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ type: 'invite', email, redirect_to: 'https://padelliga.envidual.com/?auth=invite' }),
    signal: AbortSignal.timeout(30000)
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || !result.id) fail(`Einladungskonto konnte nicht angelegt werden (HTTP ${response.status}).`);
  console.log(JSON.stringify({ status: 'prepared', userId: result.id }));
} else if (command === 'invoke-invite-reminders') {
  // Ruft die bereitgestellte Erinnerungs-Function mit einer JSON-Datei als Auftrag auf.
  // Die Antwort enthält nur Konto-IDs und Versandstatus, keine Adressen oder Links.
  if (!argument) fail('Die Auftragsdatei fehlt.');
  const body = await readFile(resolve(argument), 'utf8');
  const keys = await managementRequest('/api-keys?reveal=true');
  const serviceKey = keys.find(key => key.type === 'secret')?.api_key;
  if (!serviceKey) fail('Der Projektzugang ist nicht verfügbar.');
  const response = await fetch(`https://${projectRef}.supabase.co/functions/v1/send-invite-reminders`, {
    method: 'POST', headers: { Authorization: `Bearer ${serviceKey}`, apikey: serviceKey, 'Content-Type': 'application/json' },
    body, signal: AbortSignal.timeout(60000)
  });
  const result = await response.json().catch(() => ({}));
  console.log(JSON.stringify({ http: response.status, ...result }));
  if (!response.ok || result.results?.some(row => row.status !== 'sent')) process.exitCode = 1;
} else if (command === 'delete-function') {
  requireFunctionPath(argument);
  await managementRequest(`/functions/${argument}`, { method: 'DELETE' });
  console.log(`Function ${argument} wurde gelöscht.`);
} else if (command === 'store-notification-service-key') {
  // Die Function vergleicht mit SUPABASE_SERVICE_ROLE_KEY, und das ist in diesem Projekt der neue Secret Key.
  // Der Schlüssel wird nie ausgegeben; auch Fehlermeldungen geben die Abfrage nicht wieder.
  const keys = await managementRequest('/api-keys?reveal=true');
  const serviceKey = keys.find((key) => key.type === 'secret')?.api_key;
  if (!/^[A-Za-z0-9_.-]+$/.test(serviceKey || '')) fail('Der Service-Role-Schlüssel konnte nicht gelesen werden.');
  const result = await rpc('tools/call', {
    name: 'execute_sql',
    arguments: {
      query: `do $do$
declare
  existing uuid;
begin
  select id into existing from vault.secrets where name = 'send_match_notifications_service_key';
  if existing is null then
    perform vault.create_secret('${serviceKey}', 'send_match_notifications_service_key', 'Aufruf der Function send-match-notifications');
  else
    perform vault.update_secret(existing, '${serviceKey}');
  end if;
end
$do$;`
    }
  });
  if (result?.isError) fail('Der Schlüssel konnte nicht gespeichert werden.');
  console.log('Schlüssel gespeichert.');
} else if (command === 'get-auth-email-settings') {
  const config = await managementRequest('/config/auth');
  console.log(JSON.stringify({
    site_url: config.site_url,
    uri_allow_list: config.uri_allow_list,
    smtp_admin_email: config.smtp_admin_email,
    smtp_sender_name: config.smtp_sender_name,
    mailer_subjects_recovery: config.mailer_subjects_recovery,
    mailer_templates_recovery_content: config.mailer_templates_recovery_content,
    mailer_otp_exp: config.mailer_otp_exp,
    mailer_secure_email_change_enabled: config.mailer_secure_email_change_enabled,
    mailer_notifications_password_changed_enabled: config.mailer_notifications_password_changed_enabled,
    mailer_subjects_confirmation: config.mailer_subjects_confirmation,
    mailer_templates_confirmation_content: config.mailer_templates_confirmation_content,
    mailer_subjects_email_change: config.mailer_subjects_email_change,
    mailer_templates_email_change_content: config.mailer_templates_email_change_content,
    mailer_subjects_password_changed_notification: config.mailer_subjects_password_changed_notification,
    mailer_templates_password_changed_notification_content: config.mailer_templates_password_changed_notification_content,
  }, null, 2));
} else if (command === 'update-recovery-template') {
  const templatePath = requireFilePath(argument || 'supabase/templates/reset-password.html');
  if (relative(resolve(repositoryRoot, 'supabase/templates'), templatePath).startsWith('..')) {
    fail('Die Recovery-Vorlage muss aus supabase/templates stammen.');
  }
  const content = await readFile(templatePath, 'utf8');
  const config = await managementRequest('/config/auth', {
    method: 'PATCH',
    body: JSON.stringify({
      mailer_subjects_recovery: 'PadelLiga: Neues Passwort festlegen',
      mailer_templates_recovery_content: content,
    }),
  });
  console.log(JSON.stringify({
    mailer_subjects_recovery: config.mailer_subjects_recovery,
    template_updated: config.mailer_templates_recovery_content === content,
  }, null, 2));
} else if (command === 'update-account-email-templates') {
  const confirmation = await readFile(resolve(repositoryRoot, 'supabase/templates/confirm-signup.html'), 'utf8');
  const emailChange = await readFile(resolve(repositoryRoot, 'supabase/templates/change-email.html'), 'utf8');
  const passwordChanged = await readFile(resolve(repositoryRoot, 'supabase/templates/password-changed.html'), 'utf8');
  const config = await managementRequest('/config/auth', {
    method: 'PATCH',
    body: JSON.stringify({
      mailer_subjects_confirmation: 'PadelLiga: E-Mail-Adresse bestätigen',
      mailer_templates_confirmation_content: confirmation,
      mailer_subjects_email_change: 'PadelLiga: Änderung der E-Mail-Adresse bestätigen',
      mailer_templates_email_change_content: emailChange,
      mailer_subjects_password_changed_notification: 'PadelLiga: Dein Passwort wurde geändert',
      mailer_templates_password_changed_notification_content: passwordChanged,
    }),
  });
  console.log(JSON.stringify({
    mailer_subjects_confirmation: config.mailer_subjects_confirmation,
    confirmation_updated: config.mailer_templates_confirmation_content === confirmation,
    mailer_subjects_email_change: config.mailer_subjects_email_change,
    email_change_updated: config.mailer_templates_email_change_content === emailChange,
    mailer_subjects_password_changed_notification: config.mailer_subjects_password_changed_notification,
    password_changed_updated: config.mailer_templates_password_changed_notification_content === passwordChanged,
  }, null, 2));
} else {
  fail(`Unbekannter Befehl: ${command}`);
}
