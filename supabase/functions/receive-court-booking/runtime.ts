import PostalMime from "npm:postal-mime@4.2.0";
import { convert } from "npm:html-to-text@10.0.1";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const assignmentAlias = /^([^\s@=]+@[^\s@=]+)=([^\s@=]+@[^\s@=]+)$/
  .exec((Deno.env.get("RESEND_BOOKING_ASSIGNMENT_ALIAS") || "").trim().toLowerCase());
export const config = {
  apiKey: Deno.env.get("RESEND_RECEIVING_API_KEY") || Deno.env.get("RESEND_API_KEY") || "",
  signingSecret: Deno.env.get("RESEND_BOOKING_WEBHOOK_SECRET") || "",
  recipient: Deno.env.get("RESEND_BOOKING_RECIPIENT") || "buchungen@kiroimyon.resend.app",
  forwarders: (Deno.env.get("RESEND_BOOKING_FORWARDERS") || "").split(",").map(value => value.trim()).filter(Boolean),
  originalRecipients: (Deno.env.get("RESEND_BOOKING_ORIGINAL_RECIPIENTS") || "").split(",").map(value => value.trim()).filter(Boolean),
  assignmentAlias: assignmentAlias ? { mailbox: assignmentAlias[1], account: assignmentAlias[2] } : undefined,
};
export const admin = () => createClient(Deno.env.get("SUPABASE_URL") || "", Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "", {
  auth: { persistSession: false, autoRefreshToken: false },
});

export const parseMime = async (raw: Uint8Array) => {
  const mail = await PostalMime.parse(raw, {
    forceRfc822Attachments: true, maxNestingDepth: 20, maxPartCount: 100, maxHeadersSize: 128 * 1024,
  });
  return { ...mail, text: mail.text || convert(mail.html || "", {
    wordwrap: false, selectors: [
      { selector: "a", options: { ignoreHref: true } }, { selector: "img", format: "skip" },
      ...["h1", "h2", "h3"].map(selector => ({ selector, options: { uppercase: false } })),
    ],
  }), from: mail.from && "address" in mail.from ? { address: mail.from.address } : undefined };
};

export const hasRegisteredEmail = async (emails: string[]) => {
  const { data, error } = await admin().rpc("has_registered_court_booking_email", { p_emails: emails });
  if (error) throw new Error("sender_lookup_unavailable");
  return data === true;
};
