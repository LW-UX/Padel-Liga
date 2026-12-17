import { createClient } from "npm:@supabase/supabase-js@2";
import { availability } from "../court-availability/reader.ts";
import { AvailabilityReadError } from "../court-availability/errors.ts";
import { readHallAccessCode } from "../_shared/playtomic-access-code.ts";
import { currentPlaytomicCookie, playtomicSessionStore } from "../_shared/playtomic-session.ts";
import { checkOwnOutlookCalendar, outlookAccess, OutlookError } from "../court-planning/outlook.ts";
import { renderMailAlert, renderWebsiteAlert } from "../send-match-notifications/court-access-alerts.ts";
import { createStatusCheck, websiteFailureReason } from "./handler.ts";

const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
const admin = () => createClient(Deno.env.get("SUPABASE_URL")!, serviceKey, {
  auth: { persistSession: false, autoRefreshToken: false },
  global: { headers: { Authorization: `Bearer ${serviceKey}` } },
});
async function rpc(name: string, args: Record<string, unknown> = {}) {
  const { data, error } = await admin().rpc(name, args);
  if (error) throw new Error("status_rpc_unavailable");
  return data;
}
const siteUrl = Deno.env.get("PUBLIC_SITE_URL") || "https://padelliga.envidual.com/";
const berlinToday = () => new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/Berlin", year: "numeric", month: "2-digit", day: "2-digit",
}).format(new Date());

Deno.serve(createStatusCheck({
  authorized: authorization => !!serviceKey && authorization === `Bearer ${serviceKey}`,
  recordRun: async () => { await rpc("record_service_status_run"); },

  // Ruft die Startseite wie ein Besucher auf. Gespeichert wird nur die Kategorie.
  async checkWebsite() {
    try {
      const response = await fetch(siteUrl, {
        headers: { Accept: "text/html", "User-Agent": "PadelLiga-Status" },
        redirect: "follow", signal: AbortSignal.timeout(10000),
      });
      const body = response.ok ? await response.text() : "";
      if (!response.ok) await response.body?.cancel();
      return websiteFailureReason(response.status, body);
    } catch {
      return "unreachable";
    }
  },
  recordWebsite: async (startedAt, failureReason) => {
    await rpc("record_website_check", { p_started_at: startedAt, p_failure_reason: failureReason });
  },
  wait: milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds)),

  async checkAvailability() {
    try {
      await availability(berlinToday());
      return null;
    } catch (error) {
      return error instanceof AvailabilityReadError ? error.reason : "availability_unavailable";
    }
  },
  recordAvailability: async (startedAt, failureReason) => {
    await rpc("record_court_availability_health", { p_started_at: startedAt, p_failure_reason: failureReason, p_scheduled: true });
  },

  hallSubject: async () => await rpc("get_court_access_status_check_subject"),
  hallCookie: () => currentPlaytomicCookie(Deno.env.get("PLAYTOMIC_READ_ONLY_SESSION_COOKIE"), playtomicSessionStore(admin())),
  readCode: readHallAccessCode,
  recordHall: async (startedAt, failureReason) => {
    await rpc("record_court_access_check", { p_started_at: startedAt, p_failure_reason: failureReason });
  },

  async checkOutlook() {
    const tenant = Deno.env.get("COURT_OUTLOOK_TENANT_ID") ?? "";
    const client = Deno.env.get("COURT_OUTLOOK_CLIENT_ID") ?? "";
    const seedToken = Deno.env.get("COURT_OUTLOOK_REFRESH_TOKEN");
    const email = Deno.env.get("COURT_OUTLOOK_ACCOUNT")?.trim().toLowerCase();
    if (![tenant, client].every(id => /^[a-f\d-]{36}$/i.test(id)) || !seedToken || !email?.includes("@")) {
      return "not_configured";
    }
    try {
      const token = await outlookAccess({ tenant, client, email, seedToken, secret: Deno.env.get("COURT_OUTLOOK_CLIENT_SECRET") }, {
        getRefresh: async seed => await rpc("get_court_outlook_refresh_token", { p_seed: seed }),
        storeRefresh: async (seed, previous, refreshToken) => {
          await rpc("store_court_outlook_refresh_token", { p_seed: seed, p_previous: previous, p_token: refreshToken });
        },
      });
      const start = Date.now();
      await checkOwnOutlookCalendar(token, { start, end: start + 24 * 60 * 60 * 1000 });
      return "ready";
    } catch (error) {
      return error instanceof OutlookError && error.status === "reconnect" ? "reconnect" : "unavailable";
    }
  },
  recordOutlook: async (startedAt, status) => {
    await rpc("record_court_outlook_health", { p_match_id: null, p_started_at: startedAt, p_status: status });
  },

  checkMail: async () => { await rpc("check_mail_status"); },
  claimAlerts: async token => (await rpc("claim_status_alerts", { p_claim_token: token })) || [],
  completeAlert: async (alert, token, success) => {
    await rpc("complete_status_alert", {
      p_service: alert.service, p_incident_id: alert.incident_id, p_user_id: alert.user_id,
      p_claim_token: token, p_success: success,
    });
  },
  // Direkt über Resend, nicht über den möglicherweise gestörten Versandlauf.
  async sendMail(alert, mail) {
    const key = Deno.env.get("RESEND_API_KEY");
    if (!key) return false;
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}`, "Idempotency-Key": alert.idempotency_key },
      body: JSON.stringify({
        from: Deno.env.get("NOTIFICATION_FROM") || "PadelLiga <noreply@padelliga.envidual.com>",
        to: [alert.recipient_email], ...mail,
      }),
      signal: AbortSignal.timeout(15000),
    });
    await response.body?.cancel();
    return response.ok;
  },
  renderAlert: alert => alert.service === "website"
    ? renderWebsiteAlert(alert.reason, siteUrl) : renderMailAlert(alert.reason, siteUrl),
}));
