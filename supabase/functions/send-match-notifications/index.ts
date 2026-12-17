import { createClient } from "npm:@supabase/supabase-js@2";
import { countMailResults, dispatchCourtAccessAlerts, renderCourtAvailabilityAlert, renderCourtOutlookAlert } from "./court-access-alerts.ts";
import { runHallCodeMail } from "./hall-code-mail.ts";
import { resolveMissingBookingIds } from "./provider-lookup.ts";
import { readPlaytomicActivity } from "../_shared/playtomic-activity.ts";
import { currentPlaytomicCookie, playtomicSessionStore } from "../_shared/playtomic-session.ts";

type NotificationType =
  | "result_entry"
  | "result_confirmation"
  | "prediction_reminder"
  | "calendar_invitation"
  | "calendar_cancellation";

type NotificationJob = {
  job_id: number;
  notification_type: NotificationType;
  recipient_email: string;
  recipient_name: string;
  season_id: string | null;
  season_label: string | null;
  match_id: string | null;
  match_label: string;
  team_one_label: string | null;
  team_two_label: string | null;
  match_at: string;
  actual_sets: string | null;
  result_details: string | null;
  idempotency_key: string;
  training_participants: string | null;
  match_has_preview: boolean;
  short_notice?: boolean | null;
};

type CalendarDetails = {
  job_id: number;
  calendar_uid: string;
  calendar_sequence: number;
  event_start: string;
  is_update: boolean;
  duration_minutes?: number;
};

type MailContent = {
  subject: string;
  intro: string;
  body: string;
  afterDetails?: string;
  action: string;
};

const CALENDAR_LOCATION = "Lucky Star Padel";
const CALENDAR_DURATION_MINUTES = 60;

const jsonHeaders = { "Content-Type": "application/json" };

function jsonResponse(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: jsonHeaders });
}

function escapeHtml(value: unknown) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function normalizeSiteUrl(value: string) {
  const url = new URL(value);
  if (!url.pathname.endsWith("/")) url.pathname += "/";
  return url;
}

function formatMatchAt(value: string) {
  const date = new Date(value);
  return new Intl.DateTimeFormat("de-DE", {
    timeZone: "Europe/Berlin",
    weekday: "long",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date).replace(",", " ·") + " Uhr";
}

function isCalendarJob(job: NotificationJob) {
  return job.notification_type === "calendar_invitation" || job.notification_type === "calendar_cancellation";
}

function isTrainingJob(job: NotificationJob) {
  return job.match_id === null;
}

function getEventHeading(job: NotificationJob) {
  return isTrainingJob(job) ? "Training" : `${job.season_label} · ${job.match_label}`;
}

function getTeamMembers(label: string | null) {
  return String(label ?? "")
    .split(/\s*\/\s*/)
    .map((member) => member.trim())
    .filter(Boolean);
}

function formatTeamLabel(label: string | null) {
  return getTeamMembers(label).join(" & ");
}

// A deleted training has no participants left, so its line stays empty.
function getEventLineup(job: NotificationJob) {
  return isTrainingJob(job)
    ? job.training_participants ?? ""
    : `${formatTeamLabel(job.team_one_label)} vs. ${formatTeamLabel(job.team_two_label)}`;
}

function getCalendarTitle(job: NotificationJob) {
  return [job.match_label, getEventLineup(job)].filter(Boolean).join(": ");
}

function formatIcsDate(date: Date) {
  return date.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
}

function escapeIcsText(value: unknown) {
  return String(value ?? "")
    .replaceAll("\\", "\\\\")
    .replaceAll(";", "\\;")
    .replaceAll(",", "\\,")
    .replace(/\r?\n/g, "\\n");
}

// RFC 5545 limits content lines to 75 octets; longer lines continue after
// CRLF and a single space without splitting a UTF-8 character.
function foldIcsLine(line: string) {
  const encoder = new TextEncoder();
  const parts: string[] = [];
  let current = "";
  let currentBytes = 0;
  for (const character of line) {
    const characterBytes = encoder.encode(character).length;
    const limit = parts.length === 0 ? 75 : 74;
    if (currentBytes + characterBytes > limit) {
      parts.push(current);
      current = "";
      currentBytes = 0;
    }
    current += character;
    currentBytes += characterBytes;
  }
  parts.push(current);
  return parts.join("\r\n ");
}

function extractMailAddress(sender: string) {
  return sender.match(/<([^>]+)>/)?.[1]?.trim() || sender.trim();
}

function buildCalendar(job: NotificationJob, calendar: CalendarDetails, organizer: string, destination: string) {
  const cancelled = job.notification_type === "calendar_cancellation";
  const start = new Date(calendar.event_start);
  const durationMinutes = calendar.duration_minutes ?? CALENDAR_DURATION_MINUTES;
  const end = new Date(start.getTime() + durationMinutes * 60 * 1000);
  const description = [
    getEventHeading(job),
    getEventLineup(job),
    "",
    `PadelLiga: ${destination}`,
  ].join("\n");
  const lines = [
    "BEGIN:VCALENDAR",
    "PRODID:-//PadelLiga//Partietermine//DE",
    "VERSION:2.0",
    "CALSCALE:GREGORIAN",
    `METHOD:${cancelled ? "CANCEL" : "REQUEST"}`,
    "BEGIN:VEVENT",
    `UID:${calendar.calendar_uid}`,
    `SEQUENCE:${calendar.calendar_sequence}`,
    `DTSTAMP:${formatIcsDate(new Date())}`,
    `DTSTART:${formatIcsDate(start)}`,
    `DTEND:${formatIcsDate(end)}`,
    `SUMMARY:${escapeIcsText(getCalendarTitle(job))}`,
    `DESCRIPTION:${escapeIcsText(description)}`,
    `LOCATION:${escapeIcsText(CALENDAR_LOCATION)}`,
    `ORGANIZER;CN=PadelLiga:mailto:${organizer}`,
    `ATTENDEE;CN="${String(job.recipient_name || job.recipient_email).replace(/["\r\n]/g, "")}";ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=FALSE:mailto:${job.recipient_email}`,
    `STATUS:${cancelled ? "CANCELLED" : "CONFIRMED"}`,
    "TRANSP:OPAQUE",
    "X-MICROSOFT-CDO-BUSYSTATUS:BUSY",
    "X-MICROSOFT-CDO-INTENDEDSTATUS:BUSY",
  ];
  if (!cancelled) {
    lines.push(
      "BEGIN:VALARM",
      "ACTION:DISPLAY",
      `DESCRIPTION:${escapeIcsText(`PadelLiga: ${job.match_label}`)}`,
      "TRIGGER:-PT1H",
      "END:VALARM",
    );
  }
  lines.push("END:VEVENT", "END:VCALENDAR");
  return {
    method: cancelled ? "CANCEL" : "REQUEST",
    content: lines.map(foldIcsLine).join("\r\n") + "\r\n",
  };
}

function encodeBase64(value: string) {
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function linksToMatchPreview(job: NotificationJob) {
  return job.notification_type === "calendar_invitation" && job.match_has_preview;
}

function buildDestination(job: NotificationJob, siteUrl: URL) {
  if (job.notification_type === "prediction_reminder") {
    const url = new URL("tipp/", siteUrl);
    url.searchParams.set("saison", job.season_id ?? "");
    return url.href;
  }
  const url = new URL(siteUrl);
  if (job.season_id) url.searchParams.set("saison", job.season_id);
  if (linksToMatchPreview(job)) {
    url.searchParams.set("partie", job.match_id ?? "");
    return url.href;
  }
  url.searchParams.set("konto", "1");
  return url.href;
}

function getMailContent(job: NotificationJob, calendar?: CalendarDetails): MailContent {
  const training = isTrainingJob(job);
  const matchTitle = job.match_label.startsWith("Partie ") ? job.match_label : `Partie „${job.match_label}“`;
  const calendarSubject = training ? "Training – PadelLiga" : `${getCalendarTitle(job)} – PadelLiga ${job.season_label}`;
  const calendarUpdateNotice = "Wird der Termin über die Webseite verschoben oder abgesagt, bekommst du automatisch eine Aktualisierung.";
  if (job.notification_type === "calendar_invitation") {
    const moved = calendar?.is_update ?? false;
    if (!moved) {
      return {
        subject: calendarSubject,
        intro: training
          ? "Pack deine Sportsachen! Das nächste Padel-Training steht an."
          : "Pack deine Sportsachen! Das nächste Padel-Match steht an.",
        body: training
          ? "Euer Training ist terminiert. Hier sind die Details:"
          : `Die ${matchTitle} ist terminiert. Hier sind die Details:`,
        afterDetails: calendarUpdateNotice,
        action: linksToMatchPreview(job) ? "Partie ansehen" : "Zum Konto",
      };
    }
    return {
      subject: calendarSubject,
      intro: training ? "Euer Training wurde verschoben." : "Eure Partie wurde verschoben.",
      body: "Der bisherige Termin in deinem Kalender wurde aktualisiert.",
      action: linksToMatchPreview(job) ? "Partie ansehen" : "Zum Konto",
    };
  }
  if (job.notification_type === "calendar_cancellation") {
    return {
      subject: `Abgesagt: ${calendarSubject}`,
      intro: training ? "Der Termin eures Trainings entfällt." : "Der Termin eurer Partie entfällt.",
      body: training
        ? "Du kannst den Termin aus deinem Kalender entfernen."
        : "Du kannst den Termin aus deinem Kalender entfernen. Sobald ein neuer Termin feststeht, bekommst du eine neue Einladung.",
      action: training ? "Zum Konto" : "Partie neu terminieren",
    };
  }
  if (job.notification_type === "result_entry") {
    return {
      subject: `PadelLiga: Ergebnis für ${job.match_label} eintragen`,
      intro: "Letzten Ball gespielt?",
      body: training
        ? "Der geplante Trainingsbeginn liegt fünf Stunden zurück. Trage das Ergebnis jetzt ein, damit ein anderer Teilnehmer es bestätigen kann."
        : "Der geplante Spielbeginn liegt fünf Stunden zurück. Trage das Ergebnis jetzt ein, damit das andere Team es bestätigen kann.",
      action: "Ergebnis eintragen",
    };
  }
  if (job.notification_type === "result_confirmation") {
    const proposedResult = [job.actual_sets, job.result_details].filter(Boolean).join(" · ");
    return {
      subject: `PadelLiga: Ergebnis für ${job.match_label} bestätigen`,
      intro: "Alles richtig gezählt?",
      body: training
        ? "Das eingetragene Trainingsergebnis wartet auf deine Bestätigung. Bestätige es oder sende eine abweichende Alternative."
        : proposedResult
        ? `Der Vorschlag „${proposedResult}“ für ${matchTitle} wartet auf deine Bestätigung. Bestätige ihn oder sende eine abweichende Alternative.`
        : `Der Ergebnisvorschlag für ${matchTitle} wartet auf deine Bestätigung. Bestätige ihn oder sende eine abweichende Alternative.`,
      action: "Ergebnis prüfen",
    };
  }
  return {
    subject: `PadelLiga: Tipp für ${job.match_label} nicht vergessen`,
    intro: job.short_notice === true ? "jetzt schnell noch tippen!" : "Dein Tipp fehlt noch.",
    body: job.short_notice === true
      ? `Die ${matchTitle} wurde kurzfristig terminiert und dein Tipp fehlt noch. Bis zum Spielbeginn kannst du ihn eintragen oder ändern.`
      : job.short_notice === false
        ? "Diese Partie beginnt in rund 24 Stunden und du hast noch keinen Tipp abgegeben. Bis zum Spielbeginn kannst du deinen Tipp eintragen und ändern."
        : "Diese Partie steht an und dein Tipp fehlt noch. Bis zum Spielbeginn kannst du ihn eintragen oder ändern.",
    action: "Jetzt tippen",
  };
}

function renderMailTeam(label: string | null) {
  return getTeamMembers(label)
    .map((member, index) => `${index > 0 ? ' <span style="color:#7E828B;font-weight:normal;">&amp;</span> ' : ""}${escapeHtml(member)}`)
    .join("");
}

function renderMailDetails(job: NotificationJob, heading: string, matchAt: string, link?: string) {
  const headingHtml = link
    ? `<a href="${escapeHtml(link)}" style="color:#D4F53A;">${escapeHtml(heading)}</a>`
    : escapeHtml(heading);
  const lineupHtml = isTrainingJob(job)
    ? job.training_participants
      ? `<tr><td style="padding:2px 16px;color:#F3F4F1;font-size:15px;font-weight:bold;">${escapeHtml(job.training_participants)}</td></tr>`
      : ""
    : `<tr>
                <td style="padding:2px 16px;">
                  <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
                    <tr>
                      <td align="left" valign="middle" width="44%" style="color:#F3F4F1;font-size:15px;font-weight:bold;line-height:1.35;">${renderMailTeam(job.team_one_label)}</td>
                      <td align="center" valign="middle" width="12%" style="color:#7E828B;font-size:13px;font-weight:normal;">vs.</td>
                      <td align="right" valign="middle" width="44%" style="color:#F3F4F1;font-size:15px;font-weight:bold;line-height:1.35;">${renderMailTeam(job.team_two_label)}</td>
                    </tr>
                  </table>
                </td>
              </tr>`;
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 24px;background:#141823;border:1px solid #29303F;border-radius:8px;">
              <tr><td style="padding:14px 16px 4px;color:#D4F53A;font-size:13px;font-weight:bold;">${headingHtml}</td></tr>
              ${lineupHtml}
              <tr><td style="padding:4px 16px 14px;color:#A8ADB7;font-size:13px;">${escapeHtml(matchAt)}</td></tr>
            </table>`;
}

function renderMail(job: NotificationJob, destination: string, calendar?: CalendarDetails, predictionBundle?: {
  jobs: NotificationJob[];
  siteUrl: URL;
}) {
  const bundled = predictionBundle && predictionBundle.jobs.length > 1;
  const content = getMailContent(job, calendar);
  if (bundled) {
    const shortNotice = predictionBundle.jobs.some(match => match.short_notice === true);
    content.subject = `PadelLiga: ${predictionBundle.jobs.length} offene Tipps`;
    content.intro = shortNotice ? "jetzt schnell noch tippen!" : "Deine Tipps fehlen noch.";
    content.body = "Für diese Partien in den nächsten 24 Stunden fehlen deine Tipps. Du kannst sie bis zum jeweiligen Spielbeginn abgeben."
      + (shortNotice ? " Mindestens eine Partie wurde kurzfristig terminiert." : "");
  }
  const firstName = job.recipient_name?.trim().split(/\s+/)[0];
  const greeting = firstName ? `Hallo ${firstName},` : "Hallo,";
  const matches = bundled ? predictionBundle.jobs : [job];
  const multipleSeasons = matches.some(match => match.season_id !== job.season_id);
  const details = matches.map(match => ({
    match,
    heading: getEventHeading(match),
    matchAt: formatMatchAt(calendar?.event_start ?? match.match_at),
    link: predictionBundle && multipleSeasons ? buildDestination(match, predictionBundle.siteUrl) : undefined,
  }));
  const detailsHtml = details.map(({ match, heading, matchAt, link }) =>
    renderMailDetails(match, heading, matchAt, link)
  ).join("\n");
  const detailsText = details.map(({ match, heading, matchAt, link }) =>
    [heading, getEventLineup(match), matchAt, link].filter(Boolean).join("\n")
  ).join("\n\n");
  const html = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#07080C;padding:32px 16px;font-family:Arial,Helvetica,sans-serif;">
  <tr>
    <td align="center">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#0E1017;border:1px solid #29303F;border-radius:12px;">
        <tr>
          <td style="padding:28px 28px 8px;">
            <a href="${escapeHtml(destination)}" style="color:#FFFFFF;text-decoration:none;font-size:28px;font-weight:bold;letter-spacing:1px;">PADEL<span style="color:#D4F53A;">LIGA</span></a>
          </td>
        </tr>
        <tr>
          <td style="padding:8px 28px 0;color:#F3F4F1;font-size:16px;line-height:1.5;">
            <p style="margin:0 0 16px;">${escapeHtml(greeting)}</p>
            <p style="margin:0 0 8px;font-weight:bold;">${escapeHtml(content.intro)}</p>
            <p style="margin:0 0 20px;">${escapeHtml(content.body)}</p>
            ${detailsHtml}
          </td>
        </tr>
        <tr>
          <td align="center" style="padding:0 28px 24px;">
            <a href="${escapeHtml(destination)}" style="display:inline-block;background:#D4F53A;color:#07080C;text-decoration:none;font-weight:bold;font-size:16px;padding:14px 28px;border-radius:8px;">${escapeHtml(content.action)}</a>
            ${content.afterDetails ? `<p style="margin:16px 0 0;color:#A8ADB7;font-size:12px;line-height:1.5;">${escapeHtml(content.afterDetails)}</p>` : ""}
          </td>
        </tr>
        <tr>
          <td style="padding:0 28px 28px;color:#7E828B;font-size:13px;line-height:1.5;">
            <p style="margin:0 0 8px;">Melde dich bei Fragen gerne beim Hanako-Leben-Squad.</p>
            <p style="margin:0;">Diese automatische E-Mail kannst du jederzeit in deinem PadelLiga-Konto unter „Einstellungen“ ausschalten.</p>
          </td>
        </tr>
      </table>
    </td>
  </tr>
</table>`;
  const text = `${greeting}

${content.intro}
${content.body}

${detailsText}
${content.action}: ${destination}
${content.afterDetails ? `\n${content.afterDetails}` : ""}

Melde dich bei Fragen gerne beim Hanako-Leben-Squad.
Diese automatische E-Mail kannst du jederzeit in deinem PadelLiga-Konto unter „Einstellungen“ ausschalten.`;
  return { ...content, html, text };
}

Deno.serve(async (request) => {
  if (request.method !== "POST") return jsonResponse({ error: "Methode nicht erlaubt." }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const resendApiKey = Deno.env.get("RESEND_API_KEY");
  const sender = Deno.env.get("NOTIFICATION_FROM") || "PadelLiga <noreply@padelliga.envidual.com>";
  const publicSiteUrl = Deno.env.get("PUBLIC_SITE_URL") || "https://padelliga.envidual.com/";
  const authorization = request.headers.get("Authorization") || "";

  if (!supabaseUrl || !serviceRoleKey || !resendApiKey) {
    return jsonResponse({ error: "Benachrichtigungsdienst ist nicht vollständig konfiguriert." }, 500);
  }
  if (authorization !== `Bearer ${serviceRoleKey}`) {
    return jsonResponse({ error: "Nicht erlaubt." }, 401);
  }

  const serviceClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${serviceRoleKey}` } },
  });
  const claimToken = crypto.randomUUID();
  const { data, error } = await serviceClient.rpc("claim_due_email_notification_deliveries", {
    p_claim_token: claimToken,
    p_limit: 25,
  });
  if (error) return jsonResponse({ error: error.message }, 500);

  const siteUrl = normalizeSiteUrl(publicSiteUrl);
  // Missing booking IDs first, so the hall code mail of this run can use them.
  const playtomicCookie = Deno.env.get("PLAYTOMIC_READ_ONLY_SESSION_COOKIE");
  const providerLookup = resolveMissingBookingIds({
    claim: async () => {
      const { data: slots, error: claimError } = await serviceClient.rpc("claim_court_bookings_for_provider_lookup", { p_limit: 10 });
      if (claimError) throw new Error("provider_lookup_rpc_failed");
      return slots || [];
    },
    cookie: async () => await currentPlaytomicCookie(playtomicCookie, playtomicSessionStore(serviceClient)) ?? undefined,
    read: cookie => readPlaytomicActivity(cookie),
    store: async (slot, providerId) => {
      const { data: stored, error: storeError } = await serviceClient.rpc("store_court_booking_provider_id", {
        p_booking_id: slot.booking_id, p_provider_id: providerId, p_court_name: slot.court_name,
        p_starts_at: slot.starts_at, p_ends_at: slot.ends_at,
      });
      if (storeError) throw new Error("provider_lookup_rpc_failed");
      return stored === true;
    },
  }).catch(() => {
    console.error("Fehlende Buchungsnummern konnten nicht nachgetragen werden.");
    return { unavailable: true };
  });
  const hallCodeMails = providerLookup.then(() => runHallCodeMail({
    database: serviceClient, siteUrl, serviceKey: serviceRoleKey,
    playtomicCookie, resendKey: resendApiKey, sender,
  })).catch(() => {
    console.error("Hallencode-Mails konnten nicht vollständig verarbeitet werden.");
    return { unavailable: true };
  });
  const jobs = (data || []) as NotificationJob[];
  if (jobs.some(job => job.notification_type === "prediction_reminder")) {
    const { data: reminderRows, error: reminderError } = await serviceClient.rpc(
      "get_claimed_prediction_reminder_context",
      { p_claim_token: claimToken },
    );
    if (reminderError) {
      console.error("Terminierungskontext der Tipp-Erinnerungen konnte nicht geladen werden:", reminderError.message);
    }
    const reminderContext = new Map<number, boolean | null>(
      (reminderRows || []).map((row: { job_id: number; short_notice: boolean | null }) => [row.job_id, row.short_notice]),
    );
    for (const job of jobs) {
      if (job.notification_type === "prediction_reminder") job.short_notice = reminderContext.get(job.job_id) ?? null;
    }
  }
  const calendarDetails = new Map<number, CalendarDetails>();
  if (jobs.some(isCalendarJob)) {
    const { data: calendarRows, error: calendarError } = await serviceClient.rpc(
      "get_claimed_calendar_notifications",
      { p_claim_token: claimToken },
    );
    if (calendarError) {
      console.error("Kalenderdaten konnten nicht geladen werden:", calendarError.message);
    }
    for (const row of (calendarRows || []) as CalendarDetails[]) calendarDetails.set(row.job_id, row);
  }
  let sent = 0;
  let failed = 0;
  const deliveries = new Map<string, NotificationJob[]>();

  for (const job of jobs) {
    const delivery = deliveries.get(job.idempotency_key);
    if (delivery) delivery.push(job);
    else deliveries.set(job.idempotency_key, [job]);
  }

  for (const delivery of deliveries.values()) {
    // Retry scheduling can give every row the same scheduled_for. Preserve the
    // order of the matches, and with it the mail body, on retries.
    delivery.sort((left, right) => Date.parse(left.match_at) - Date.parse(right.match_at) || left.job_id - right.job_id);
    const [job] = delivery;
    const destination = buildDestination(job, siteUrl);
    const calendar = calendarDetails.get(job.job_id);
    const mail = renderMail(job, destination, calendar, { jobs: delivery, siteUrl });
    let success = false;
    let providerMessageId: string | null = null;
    let failureMessage: string | null = null;

    try {
      const attachments = [];
      if (isCalendarJob(job)) {
        if (!calendar) throw new Error("Kalenderdaten für den Versandauftrag fehlen.");
        const invitation = buildCalendar(job, calendar, extractMailAddress(sender), destination);
        attachments.push({
          filename: invitation.method === "CANCEL" ? "padelliga-absage.ics" : "padelliga-termin.ics",
          content: encodeBase64(invitation.content),
          content_type: `text/calendar; charset=utf-8; method=${invitation.method}`,
        });
      }
      const response = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${resendApiKey}`,
          "Idempotency-Key": job.idempotency_key,
        },
        body: JSON.stringify({
          from: sender,
          to: [job.recipient_email],
          subject: mail.subject,
          html: mail.html,
          text: mail.text,
          ...(attachments.length ? { attachments } : {}),
        }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result?.message || `Resend antwortete mit HTTP ${response.status}.`);
      success = true;
      providerMessageId = result?.id || null;
      sent += 1;
    } catch (sendError) {
      failureMessage = sendError instanceof Error ? sendError.message : "Unbekannter Versandfehler.";
      failed += 1;
    }

    const completion = {
      p_claim_token: claimToken,
      p_success: success,
      p_provider_message_id: providerMessageId,
      p_error: failureMessage,
    };
    const { error: completionError } = delivery.length > 1
      ? await serviceClient.rpc("complete_email_notification_delivery", {
        ...completion,
        p_job_ids: delivery.map(match => match.job_id),
      })
      : await serviceClient.rpc("complete_email_notification", { ...completion, p_job_id: job.job_id });
    if (completionError) {
      console.error(`Versandstatus für Auftrag ${job.job_id} konnte nicht gespeichert werden:`, completionError.message);
    }
  }

  // This dispatcher only delivers queued incidents. It does not poll either provider.
  async function dispatchCourtAlerts(source: "court_access" | "court_outlook" | "court_availability") {
    try {
      return await dispatchCourtAccessAlerts({
        siteUrl: publicSiteUrl,
        render: source === "court_outlook" ? renderCourtOutlookAlert
          : source === "court_availability" ? renderCourtAvailabilityAlert : undefined,
        async claim(token) {
          const { data, error } = await serviceClient.rpc(`claim_${source}_alerts`, { p_claim_token: token, p_limit: 5 });
          if (error) throw new Error("alert_queue_unavailable");
          return data || [];
        },
        async current(job, token) {
          const { data, error } = await serviceClient.rpc(`${source}_alert_is_current`, {
            p_incident_id: job.incident_id, p_user_id: job.user_id, p_claim_token: token,
          });
          if (error) throw new Error("alert_status_unavailable");
          return data === true;
        },
        async complete(job, token, success) {
          const { error } = await serviceClient.rpc(`complete_${source}_alert`, {
            p_incident_id: job.incident_id, p_user_id: job.user_id, p_claim_token: token, p_success: success,
          });
          if (error) throw new Error("alert_completion_unavailable");
        },
        async send(job, mail) {
          const response = await fetch("https://api.resend.com/emails", {
            method: "POST", headers: { "Content-Type": "application/json",
              Authorization: `Bearer ${resendApiKey}`, "Idempotency-Key": job.idempotency_key },
            body: JSON.stringify({ from: sender, to: [job.recipient_email], ...mail }),
            signal: AbortSignal.timeout(15000),
          });
          await response.body?.cancel();
          return response.ok;
        },
      });
    } catch {
      const provider = source === "court_outlook" ? "Outlook"
        : source === "court_availability" ? "Platzabfrage" : "Hallencode";
      console.error(`${provider}-Betriebswarnungen konnten nicht vollständig verarbeitet werden.`);
      return { unavailable: true };
    }
  }
  const hallCodeMail = await hallCodeMails;
  const [courtAccessAlerts, courtOutlookAlerts, courtAvailabilityAlerts] = await Promise.all([
    dispatchCourtAlerts("court_access"), dispatchCourtAlerts("court_outlook"), dispatchCourtAlerts("court_availability"),
  ]);
  // Statusseite: Jeder Lauf überschreibt nur den Zeitstempel des letzten Laufs.
  // Hallencode-Mails bleiben außen vor, weil ihre Fehler auch Codeabrufe zählen.
  const mailTotals = countMailResults({ sent, failed }, courtAccessAlerts, courtOutlookAlerts, courtAvailabilityAlerts);
  const { error: statusError } = await serviceClient.rpc("record_mail_dispatch", {
    p_sent: mailTotals.sent, p_failed: mailTotals.failed,
  });
  if (statusError) console.error("Mailstatus konnte nicht gespeichert werden.");
  return jsonResponse({ claimed: jobs.length, sent, failed, providerLookup: await providerLookup, hallCodeMail, courtAccessAlerts, courtOutlookAlerts,
    courtAvailabilityAlerts });
});
