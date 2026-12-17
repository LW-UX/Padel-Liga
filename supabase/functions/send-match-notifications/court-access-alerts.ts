export type CourtAccessAlert = {
  incident_id: number;
  user_id: string;
  recipient_email: string;
  reason: string;
  idempotency_key: string;
};

const escapeHtml = (value: string) => value.replaceAll("&", "&amp;").replaceAll("<", "&lt;")
  .replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#039;");

export function renderCourtAccessAlert(reason: string, siteUrl: string) {
  const destination = new URL(siteUrl);
  destination.searchParams.set("konto", "1");
  const body = reason === "login_required"
    ? "Die Playtomic-Anmeldung ist nicht mehr gültig. Melde dich bei Playtomic neu an und ersetze den gespeicherten Cookie in den Server-Einstellungen."
    : reason === "configuration"
    ? "Der gespeicherte Playtomic-Lesezugang fehlt oder hat ein ungültiges Format. Hinterlege einen aktuellen Cookie in den Server-Einstellungen."
    : "Der Hallencode konnte bei Playtomic nicht gelesen werden. Bitte prüfe den Abruf. Bei einer vorübergehenden Störung kann ein späterer Aufruf wieder funktionieren; falls die Anmeldung abgelaufen ist, muss der gespeicherte Cookie ersetzt werden.";
  const subject = reason === "login_required" || reason === "configuration"
    ? "PadelLiga: Playtomic-Lesezugang erneuern" : "PadelLiga: Hallencode-Abruf prüfen";
  const footer = "Diese Betriebswarnung wird je Störung einmal an bestätigte Admin-Konten gesendet. Ein erfolgreicher neuer Codeabruf hebt die Warnung automatisch auf.";
  return renderOperationalAlert({ subject, headline: "Der Hallencode-Abruf funktioniert gerade nicht.", body, footer,
    destination, action: "Admin-Konto öffnen" });
}

export function renderCourtOutlookAlert(reason: string, siteUrl: string) {
  const base = new URL(siteUrl);
  if (!base.pathname.endsWith("/")) base.pathname += "/";
  const destination = new URL("infos/#platzbuchung", base);
  const body = reason === "reconnect"
    ? "Die Outlook-Verbindung wurde von Microsoft abgewiesen. Bitte verbinde das Firmenkonto erneut."
    : reason === "calendar_unavailable"
    ? "Mindestens ein Outlook-Kalender konnte für die Platzplanung nicht abgerufen werden. Bitte prüfe den Kalenderabruf."
    : "Die Outlook-Verbindung konnte gerade nicht geprüft werden. Bitte prüfe die Verbindung mit Microsoft.";
  return renderOperationalAlert({
    subject: "PadelLiga: Outlook-Kalenderabruf prüfen", headline: "Outlook-Belegung gerade nicht verfügbar.",
    body, destination, action: "Platzbuchung öffnen",
    footer: "Diese Betriebswarnung wird je Störung einmal an bestätigte Admin-Konten gesendet.",
  });
}

// Sums accepted and rejected mails of one dispatch run for the status page.
export function countMailResults(...results: unknown[]) {
  let sent = 0, failed = 0;
  for (const result of results) {
    const counts = result as { sent?: unknown; failed?: unknown } | null;
    if (Number.isInteger(counts?.sent)) sent += counts!.sent as number;
    if (Number.isInteger(counts?.failed)) failed += counts!.failed as number;
  }
  return { sent, failed };
}

function statusPage(siteUrl: string) {
  const base = new URL(siteUrl);
  if (!base.pathname.endsWith("/")) base.pathname += "/";
  return new URL("status/", base);
}

export function renderCourtAvailabilityAlert(reason: string, siteUrl: string) {
  const body = reason === "playtomic_rate_limited"
    ? "Playtomic begrenzt gerade die Abfragen der freien Plätze. Besucher sehen im Platzraster „Nicht prüfbar“. Meist löst sich das nach kurzer Zeit von selbst."
    : reason === "playtomic_access_denied" || reason === "playtomic_login_required"
    ? "Playtomic weist die Abfrage der freien Plätze ab. Besucher sehen im Platzraster „Nicht prüfbar“. Bitte prüfe, ob sich an der öffentlichen Playtomic-Abfrage etwas geändert hat."
    : "Die freien Plätze konnten bei Playtomic mehrfach nicht geladen werden. Besucher sehen im Platzraster „Nicht prüfbar“. Bei einer vorübergehenden Störung von Playtomic löst sich das von selbst.";
  return renderOperationalAlert({
    subject: "PadelLiga: Abfrage der freien Plätze prüfen", headline: "Die Abfrage der freien Plätze funktioniert gerade nicht.",
    body, destination: statusPage(siteUrl), action: "Status öffnen",
    footer: "Diese Betriebswarnung wird je Störung einmal an bestätigte Admin-Konten gesendet. Eine erfolgreiche Abfrage hebt die Warnung automatisch auf.",
  });
}

export function renderMailAlert(reason: string, siteUrl: string) {
  const stalled = reason === "dispatch_stalled";
  return renderOperationalAlert({
    subject: "PadelLiga: Mailversand prüfen",
    headline: stalled ? "Der automatische Mailversand läuft gerade nicht." : "Der Versanddienst nimmt gerade keine Mails an.",
    body: stalled
      ? "Seit mehr als 15 Minuten gab es keinen Versandlauf. Partie-, Tipp- und Kalendermails sowie Betriebswarnungen bleiben bis dahin liegen. Bitte prüfe den Mailversand in Supabase."
      : "Beim letzten Versandlauf wurde keine einzige Mail angenommen. Bitte prüfe den Versanddienst Resend und den hinterlegten Zugangsschlüssel.",
    destination: statusPage(siteUrl), action: "Status öffnen",
    footer: "Diese Betriebswarnung wird je Störung einmal an bestätigte Admin-Konten gesendet. Ein erfolgreicher Versandlauf hebt die Warnung automatisch auf.",
  });
}

// Die Statusseite liegt auf derselben Website, deshalb führt der Link direkt zur Startseite.
export function renderWebsiteAlert(reason: string, siteUrl: string) {
  const body = reason === "http_error"
    ? "Die Startseite antwortet zweimal hintereinander mit einer Fehlermeldung statt der Liga. Bitte prüfe die Veröffentlichung bei GitHub Pages."
    : reason === "invalid_content"
    ? "Die Startseite lädt zweimal hintereinander, zeigt aber nicht die PadelLiga. Bitte prüfe die Veröffentlichung bei GitHub Pages und die Adresse der Website."
    : "Die Startseite ist zweimal hintereinander nicht erreichbar. Bitte prüfe GitHub Pages und die Adresse der Website.";
  return renderOperationalAlert({
    subject: "PadelLiga: Website prüfen", headline: "Die PadelLiga-Website ist gerade nicht erreichbar.",
    body, destination: new URL(siteUrl), action: "Website öffnen",
    footer: "Diese Betriebswarnung wird je Störung einmal an bestätigte Admin-Konten gesendet. Ein erfolgreicher Aufruf bei einer der nächsten festen Prüfungen hebt die Warnung automatisch auf.",
  });
}

export function renderOperationalAlert({ subject, headline, body, footer, destination, action }: {
  subject: string; headline: string; body: string; footer: string; destination: URL; action: string;
}) {
  const html = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#07080C;padding:32px 16px;font-family:Arial,Helvetica,sans-serif;">
  <tr><td align="center"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#0E1017;border:1px solid #29303F;border-radius:12px;">
    <tr><td style="padding:28px 28px 8px;font-size:28px;font-weight:bold;letter-spacing:1px;color:#FFFFFF;">PADEL<span style="color:#D4F53A;">LIGA</span></td></tr>
    <tr><td style="padding:8px 28px 24px;color:#F3F4F1;font-size:16px;line-height:1.5;">
      <p style="margin:0 0 16px;">Hallo,</p><p style="margin:0 0 8px;font-weight:bold;">${escapeHtml(headline)}</p>
      <p style="margin:0;">${escapeHtml(body)}</p></td></tr>
    <tr><td align="center" style="padding:0 28px 24px;"><a href="${escapeHtml(destination.href)}" style="display:inline-block;background:#D4F53A;color:#07080C;text-decoration:none;font-weight:bold;font-size:16px;padding:14px 28px;border-radius:8px;">${escapeHtml(action)}</a></td></tr>
    <tr><td style="padding:0 28px 28px;color:#7E828B;font-size:13px;line-height:1.5;">${escapeHtml(footer)}</td></tr>
  </table></td></tr></table>`;
  return { subject, html, text: `Hallo,\n\n${headline}\n${body}\n\n${action}: ${destination.href}\n\n${footer}` };
}

export async function dispatchCourtAccessAlerts(deps: {
  claim: (token: string) => Promise<CourtAccessAlert[]>;
  current: (job: CourtAccessAlert, token: string) => Promise<boolean>;
  complete: (job: CourtAccessAlert, token: string, success: boolean) => Promise<void>;
  send: (job: CourtAccessAlert, mail: ReturnType<typeof renderCourtAccessAlert>) => Promise<boolean>;
  siteUrl: string;
  render?: typeof renderCourtAccessAlert;
}) {
  const token = crypto.randomUUID();
  const jobs = await deps.claim(token);
  let sent = 0, failed = 0;
  for (const job of jobs) {
    // Recovery or a role change after claiming must suppress obsolete mail.
    if (!await deps.current(job, token)) continue;
    let success = false;
    try { success = await deps.send(job, (deps.render ?? renderCourtAccessAlert)(job.reason, deps.siteUrl)); }
    catch { /* Provider errors may contain private data. Store only success. */ }
    if (success) sent++; else failed++;
    await deps.complete(job, token, success);
  }
  return { claimed: jobs.length, sent, failed };
}
