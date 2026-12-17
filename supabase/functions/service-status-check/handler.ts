// Feste Statusprüfung um 07, 11 und 15 Uhr. Speichert nur feste Kategorien,
// nie Hallencodes, Cookies, Kalenderdaten oder Anbieterantworten.
// hall: false für Außenplätze ohne Hallencode; dort zählt nur die Anmeldung.
export type HallSubject = { providerId: string; startsAt: string; hall?: boolean };
export type OutlookStatus = "ready" | "not_configured" | "reconnect" | "unavailable";
export type StatusAlert = {
  service: "mail" | "website"; incident_id: number; user_id: string; recipient_email: string; reason: string; idempotency_key: string;
};
export type Mail = { subject: string; html: string; text: string };

export type Dependencies = {
  authorized: (authorization: string) => boolean;
  recordRun: () => Promise<void>;
  checkWebsite: () => Promise<string | null>;
  recordWebsite: (startedAt: string, failureReason: string | null) => Promise<void>;
  wait: (milliseconds: number) => Promise<void>;
  checkAvailability: () => Promise<string | null>;
  recordAvailability: (startedAt: string, failureReason: string | null) => Promise<void>;
  hallSubject: () => Promise<HallSubject | null>;
  hallCookie: () => Promise<string | undefined>;
  readCode: (providerId: string, cookie: string) => Promise<string>;
  recordHall: (startedAt: string, failureReason: string | null) => Promise<void>;
  checkOutlook: () => Promise<OutlookStatus>;
  recordOutlook: (startedAt: string, status: OutlookStatus) => Promise<void>;
  checkMail: () => Promise<void>;
  claimAlerts: (token: string) => Promise<StatusAlert[]>;
  completeAlert: (alert: StatusAlert, token: string, success: boolean) => Promise<void>;
  sendMail: (alert: StatusAlert, mail: Mail) => Promise<boolean>;
  renderAlert: (alert: StatusAlert) => Mail;
  now?: () => number;
  claimToken?: () => string;
};

const berlinDate = (value: number) => new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/Berlin", year: "numeric", month: "2-digit", day: "2-digit",
}).format(new Date(value));

export function hallFailureReason(error: unknown) {
  const reason = (error as { reason?: string })?.reason;
  return reason === "invalid_request" ? "configuration"
    : reason === "login_required" || reason === "code_unavailable" ? reason : "unavailable";
}

// „Code noch nicht verfügbar“ zählt nur am Spieltag als Störung, weil Playtomic
// Codes möglicherweise erst kurz vor dem Termin freigibt.
export function hallCheckOutcome(subject: HallSubject, failureReason: string | null, now: number) {
  // Außenplatz: Die Buchungsseite wurde mit gültiger Anmeldung geladen; ein
  // fehlender Code ist dort der Normalfall.
  if (subject.hall === false && failureReason === "code_unavailable") return { record: true, failureReason: null };
  if (failureReason === "code_unavailable" && berlinDate(Date.parse(subject.startsAt)) !== berlinDate(now)) {
    return { record: false, failureReason };
  }
  return { record: true, failureReason };
}

export async function runHallCheck(deps: Dependencies) {
  const subject = await deps.hallSubject();
  if (!subject) return "not_checked";
  const now = deps.now || Date.now;
  const startedAt = new Date(now()).toISOString();
  let failureReason: string | null = "configuration";
  try {
    const cookie = await deps.hallCookie();
    if (cookie) {
      failureReason = "code_unavailable";
      const code = await deps.readCode(subject.providerId, cookie);
      // Der Code selbst wird sofort verworfen.
      if (/^\d{4}#$/.test(code)) failureReason = null;
    }
  } catch (error) {
    failureReason = hallFailureReason(error);
  }
  const outcome = hallCheckOutcome(subject, failureReason, now());
  if (!outcome.record) return "not_checked";
  await deps.recordHall(startedAt, outcome.failureReason);
  return outcome.failureReason ? "outage" : "operational";
}

export const WEBSITE_RETRY_DELAY = 30_000;

// Ordnet eine Antwort der Startseite einer festen Kategorie zu.
export function websiteFailureReason(status: number, body: string) {
  if (status < 200 || status >= 300) return "http_error";
  return body.includes("PadelLiga") ? null : "invalid_content";
}

// Ein einzelner Aussetzer (etwa ein kurzer Netzfehler) zählt nicht: Erst wenn
// auch der zweite Versuch scheitert, gilt die Website als gestört.
export async function runWebsiteCheck(deps: Dependencies) {
  const now = deps.now || Date.now;
  const startedAt = new Date(now()).toISOString();
  const attempt = async () => {
    try { return await deps.checkWebsite(); } catch { return "unreachable"; }
  };
  let failureReason = await attempt();
  if (failureReason) {
    await deps.wait(WEBSITE_RETRY_DELAY);
    failureReason = await attempt();
  }
  await deps.recordWebsite(startedAt, failureReason);
  return failureReason ? "outage" : "operational";
}

// Warnmails für Mail- und Websitestörungen gehen direkt an Resend, nicht über
// den möglicherweise gestörten Versandlauf.
export async function runAlertDelivery(deps: Dependencies) {
  const token = deps.claimToken ? deps.claimToken() : crypto.randomUUID();
  const alerts = await deps.claimAlerts(token);
  let sent = 0, failed = 0;
  for (const alert of alerts) {
    let success = false;
    try { success = await deps.sendMail(alert, deps.renderAlert(alert)); }
    catch { /* Provider errors may contain private data. Store only success. */ }
    if (success) sent++; else failed++;
    await deps.completeAlert(alert, token, success);
  }
  return { claimed: alerts.length, sent, failed };
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
});

export function createStatusCheck(deps: Dependencies) {
  return async (request: Request) => {
    if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
    if (!deps.authorized(request.headers.get("authorization") || "")) return json({ error: "not_allowed" }, 401);
    const now = deps.now || Date.now;
    const step = async <T>(task: () => Promise<T>) => {
      try { return await task(); } catch { return "unavailable" as const; }
    };
    const run = await step(deps.recordRun);
    const [website, availability, hallCode, outlook, mail] = await Promise.all([
      step(() => runWebsiteCheck(deps)),
      step(async () => {
        const startedAt = new Date(now()).toISOString();
        let failureReason: string | null;
        try { failureReason = await deps.checkAvailability(); } catch { failureReason = "availability_unavailable"; }
        await deps.recordAvailability(startedAt, failureReason);
        return failureReason ? "outage" : "operational";
      }),
      step(() => runHallCheck(deps)),
      step(async () => {
        const startedAt = new Date(now()).toISOString();
        let status: OutlookStatus;
        try { status = await deps.checkOutlook(); } catch { status = "unavailable"; }
        await deps.recordOutlook(startedAt, status);
        return status;
      }),
      step(async () => { await deps.checkMail(); return "checked"; }),
    ]);
    // Zuletzt, nach allen Prüfungen: fällige Warnmails direkt verschicken.
    const alerts = await step(() => runAlertDelivery(deps));
    return json({ run: run === "unavailable" ? run : "recorded", website, availability, hallCode, outlook, mail, alerts });
  };
}
