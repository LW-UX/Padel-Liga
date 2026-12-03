import { AccessCodeReadError, readHallAccessCode } from "../_shared/playtomic-access-code.ts";
import { currentPlaytomicCookie, playtomicSessionStore } from "../_shared/playtomic-session.ts";

type HallCodeJob = {
  job_id: string;
  starts_at: string;
  booking_id: string;
  phase: number;
  recipient_email: string;
  label: string;
  season_id: string | null;
  has_poster: boolean;
  is_correction: boolean;
};

type Mail = { subject: string; html: string; text: string };
type Database = Parameters<typeof playtomicSessionStore>[0];
type CodeResult = { state: string; code?: string; subject?: { providerId: string } };

const escapeHtml = (value: string) => value.replaceAll("&", "&amp;").replaceAll("<", "&lt;")
  .replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#039;");

export function renderHallCodeMail(job: HallCodeJob, courtNumber: string, code: string, siteUrl: URL): Mail {
  const subject = job.is_correction ? "Aktualisierter Hallencode" : "Mach dich bereit!";
  const intro = job.is_correction ? "Bitte verwende diesen Hallencode." : "Dein Termin bei Lucky Star Padel steht an.";
  const linkLabel = job.has_poster ? "Spieltag öffnen" : "Zum Konto";
  const link = new URL(siteUrl);
  if (job.season_id) link.searchParams.set("saison", job.season_id);
  if (job.has_poster) link.hash = "home-match-posters";
  else link.searchParams.set("konto", "1");
  const startsAt = new Intl.DateTimeFormat("de-DE", {
    timeZone: "Europe/Berlin", weekday: "long", day: "2-digit", month: "2-digit",
    year: "numeric", hour: "2-digit", minute: "2-digit",
  }).format(new Date(job.starts_at));
  const when = `${job.label} · ${startsAt} Uhr`;
  const location = `Lucky Star Padel · Indoor ${courtNumber}`;
  const footer = "Die Hallencode-Mail kannst du in den E-Mail-Einstellungen deines PadelLiga-Kontos ausschalten.";
  const html = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#07080C;padding:32px 16px;font-family:Arial,Helvetica,sans-serif;">
  <tr><td align="center"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#0E1017;border:1px solid #29303F;border-radius:12px;text-align:center;">
    <tr><td style="padding:28px 28px 12px;color:#FFFFFF;font-size:28px;font-weight:bold;">PADEL<span style="color:#D4F53A;">LIGA</span></td></tr>
    <tr><td style="padding:8px 28px;color:#F3F4F1;">
      <h1 style="margin:0 0 8px;font-size:24px;">${subject}</h1>
      <p style="margin:0 0 24px;">${intro}</p>
      <div style="background:#141823;border:1px solid #29303F;border-radius:8px;padding:20px;">
        <div style="font-size:14px;color:#F3F4F1;">Hallencode</div>
        <div style="margin-top:4px;color:#D4F53A;font-size:42px;font-weight:bold;letter-spacing:4px;">${escapeHtml(code)}</div>
      </div>
      <p style="margin:20px 0 4px;">${escapeHtml(when)}</p>
      <p style="margin:0 0 16px;color:#A8ADB7;">${escapeHtml(location)}</p>
    </td></tr>
    <tr><td style="padding:0 28px 24px;"><a href="${escapeHtml(link.href)}" style="display:inline-block;background:#D4F53A;color:#07080C;text-decoration:none;font-weight:bold;padding:14px 28px;border-radius:8px;">${linkLabel}</a></td></tr>
    <tr><td style="padding:0 28px 28px;color:#A8ADB7;font-size:13px;">${footer}</td></tr>
  </table></td></tr>
</table>`;
  return { subject, html, text: `${subject}\n${intro}\n\nHallencode: ${code}\n\n${when}\n${location}\n${linkLabel}: ${link.href}\n\n${footer}` };
}

type Code = { code: string; courtNumber: string };

export async function dispatchHallCodeMails(deps: {
  siteUrl: URL;
  fingerprintKey: string;
  claim: (token: string) => Promise<HallCodeJob[]>;
  read: (job: HallCodeJob, token: string) => Promise<Code | null>;
  prepare: (job: HallCodeJob, token: string, digest: string, payloadDigest: string) => Promise<string | null>;
  complete: (job: HallCodeJob, token: string, mailId: string | null, success: boolean) => Promise<void>;
  send: (job: HallCodeJob, mailId: string, mail: Mail) => Promise<boolean>;
}) {
  const token = crypto.randomUUID();
  const jobs = await deps.claim(token);
  if (jobs.length === 0) return { claimed: 0, sent: 0, failed: 0 };
  const counts = { claimed: jobs.length, sent: 0, failed: 0 };
  const utf8 = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", utf8.encode(deps.fingerprintKey),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const digest = async (value: unknown) => Array.from(
    new Uint8Array(await crypto.subtle.sign("HMAC", key, utf8.encode(JSON.stringify(value)))),
    byte => byte.toString(16).padStart(2, "0"),
  ).join("");
  const bookings = new Map<string, HallCodeJob[]>();
  for (const job of jobs) {
    const group = bookings.get(job.booking_id);
    if (group) group.push(job);
    else bookings.set(job.booking_id, [job]);
  }

  await Promise.all([...bookings.values()].map(async group => {
    let code: Code | null = null;
    // A claimant can lose eligibility while another participant remains eligible.
    for (const job of group) {
      try { code = await deps.read(job, token); } catch { counts.failed++; }
      if (code) break;
    }
    await Promise.all(group.map(async job => {
      let mailId: string | null = null;
      let success = false;
      try {
        if (code && /^\d{4}#$/.test(code.code) && /^H[1-4]$/.test(code.courtNumber)) {
          const mail = renderHallCodeMail(job, code.courtNumber, code.code, deps.siteUrl);
          mailId = await deps.prepare(job, token,
            await digest(["hall-code-v1", job.job_id, code.code]),
            await digest(["hall-mail-v1", job.job_id, job.recipient_email, mail]));
          if (mailId) {
            success = await deps.send(job, mailId, mail);
            if (success) counts.sent++;
            else counts.failed++;
          }
        }
      } catch {
        // Provider and RPC responses must stay out of logs.
        counts.failed++;
      } finally {
        try { await deps.complete(job, token, mailId, success); } catch { counts.failed++; }
      }
    }));
  }));
  return counts;
}

export async function runHallCodeMail(options: {
  database: Database; siteUrl: URL; serviceKey: string; playtomicCookie?: string; resendKey: string; sender: string;
}) {
  const { database, siteUrl, serviceKey, playtomicCookie, resendKey, sender } = options;
  async function rpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
    const { data, error } = await database.rpc(name, args);
    if (error) throw new Error("hall_mail_rpc_failed");
    return data as T;
  }
  return dispatchHallCodeMails({
    siteUrl,
    fingerprintKey: serviceKey,
    claim: async token => await rpc<HallCodeJob[]>("claim_hall_code_mail", { p_token: token, p_limit: 16 }) || [],
    async read(job, token) {
      const readId = crypto.randomUUID();
      const request = (finish = false, code: string | null = null, reason: string | null = null, providerId: string | null = null) =>
        rpc<CodeResult & { courtNumber?: string }>("read_hall_code_for_mail", {
          p_job_id: job.job_id, p_token: token, p_booking_id: job.booking_id, p_read_id: readId,
          p_finish: finish, p_code: code, p_reason: reason, p_provider_id: providerId,
        });
      let result = await request();
      if (result.state === "pending") {
        // The website may already have the shared booking locked for reading.
        await new Promise(resolve => setTimeout(resolve, 1100));
        result = await request();
      }
      if (result.state === "read" && result.subject) {
        let code: string | null = null;
        let reason: string | null = "configuration";
        try {
          const cookie = await currentPlaytomicCookie(playtomicCookie, playtomicSessionStore(database));
          if (cookie) {
            code = await readHallAccessCode(result.subject.providerId, cookie);
            reason = null;
          }
        } catch (error) {
          reason = error instanceof AccessCodeReadError
            ? error.reason === "invalid_request" ? "configuration" : error.reason
            : "unavailable";
        }
        result = await request(true, code, reason, result.subject.providerId);
      }
      return result.state === "available" && result.code && result.courtNumber
        ? { code: result.code, courtNumber: result.courtNumber } : null;
    },
    prepare: (job, token, digest, payloadDigest) => rpc("prepare_hall_code_mail", {
      p_job_id: job.job_id, p_token: token, p_booking_id: job.booking_id, p_phase: job.phase,
      p_recipient_email: job.recipient_email, p_digest: digest, p_payload_digest: payloadDigest,
    }),
    complete: (job, token, mailId, success) => rpc("complete_hall_code_mail", {
      p_job_id: job.job_id, p_token: token, p_mail_id: mailId, p_success: success,
    }),
    async send(job, mailId, mail) {
      const response = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          "Content-Type": "application/json", Authorization: `Bearer ${resendKey}`, "Idempotency-Key": `hall-code-${mailId}`,
        },
        body: JSON.stringify({ from: sender, to: [job.recipient_email], ...mail }),
        signal: AbortSignal.timeout(15000),
      });
      await response.body?.cancel();
      return response.ok;
    },
  });
}
