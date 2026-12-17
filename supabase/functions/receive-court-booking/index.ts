import { Webhook } from "npm:svix@2.9.1";
import { createBookingWebhook, withReceiptStatus } from "./handler.ts";
import { admin, config, hasRegisteredEmail, parseMime } from "./runtime.ts";

Deno.serve(withReceiptStatus(createBookingWebhook(config, {
  verify: (body, headers, secret) => {
    new Webhook(secret).verify(body, headers);
    return JSON.parse(body);
  },
  parseMime,
  fetch,
  hasRegisteredEmail,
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
