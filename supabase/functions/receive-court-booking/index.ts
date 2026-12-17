import { Webhook } from "npm:svix@2.9.1";
import { createBookingWebhook, withReceiptStatus } from "./handler.ts";
import { admin, config, hasRegisteredEmail, parseMime } from "./runtime.ts";
import { renderBookingMailReview } from "./review-notice.ts";

Deno.serve(withReceiptStatus(createBookingWebhook(config, {
  verify: (body, headers, secret) => {
    new Webhook(secret).verify(body, headers);
    return JSON.parse(body);
  },
  parseMime,
  fetch,
  hasRegisteredEmail,
  // One notice per mail to the confirmed admins, at most ten per day.
  notifyReview: async review => {
    const sendKey = Deno.env.get("RESEND_API_KEY");
    if (!sendKey) return;
    const { data, error } = await admin().rpc("record_booking_mail_review", { p_email_id: review.emailId, p_reason: review.reason });
    if (error) throw new Error("review_unavailable");
    const recipients = (data || []).map((row: { recipient_email: string }) => row.recipient_email).filter(Boolean);
    if (!recipients.length) return;
    const mail = renderBookingMailReview(review);
    for (const [index, recipient] of recipients.entries()) {
      const response = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${sendKey}`,
          "Idempotency-Key": `booking-mail-review-${review.emailId}-${index}` },
        body: JSON.stringify({ from: Deno.env.get("NOTIFICATION_FROM") || "PadelLiga <noreply@padelliga.envidual.com>",
          to: [recipient], ...mail }),
        signal: AbortSignal.timeout(10000),
      });
      await response.body?.cancel();
    }
  },
  recordManualConfirmation: async params => {
    const { data, error } = await admin().rpc("record_manual_court_booking_confirmation", params);
    if (error) throw new Error("booking_storage_unavailable");
    return data;
  },
  recordInvitation: async params => {
    const { data, error } = await admin().rpc("record_court_booking_invitation", params);
    if (error) throw new Error("booking_storage_unavailable");
    return data;
  },
  record: async params => {
    const { data, error } = await admin().rpc("record_court_booking_with_match", params);
    if (error) throw new Error("booking_storage_unavailable");
    return data;
  },
  syncRacket: async (matchId, actorUserId) => {
    const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
    const response = await fetch(`${supabaseUrl}/functions/v1/racket-booking`, {
      method: "POST",
      headers: { Authorization: `Bearer ${serviceRoleKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ action: "sync-internal", subjectType: "match", subjectId: matchId, actorUserId }),
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) throw new Error("racket_sync_unavailable");
    const result = await response.json();
    if (["failed", "unavailable"].includes(String(result?.state || ""))) {
      throw new Error("racket_sync_unavailable");
    }
    return result;
  },
}), async ok => {
  const { error } = await admin().rpc("record_mail_receipt", { p_ok: ok });
  if (error) throw new Error("status_unavailable");
}));
