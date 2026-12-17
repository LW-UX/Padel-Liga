import type { BookingMailReview } from "./handler.ts";

const reasons: Record<string, string> = {
  sender_authentication: "Der Absender ist für diesen Importweg nicht freigegeben.",
  original_recipient: "Der ursprüngliche Empfänger der umgeleiteten Mail ist nicht freigegeben.",
  multiple_originals: "Die Mail enthält mehrere Originalmails.",
  original_sender: "Die angehängte Originalmail stammt nicht von Playtomic.",
  multiple_calendars: "Die Mail enthält mehrere unterschiedliche Kalendereinträge.",
  cancellation_sender: "Stornierungen werden von diesem Absender nicht übernommen.",
  unsupported_duration: "Die Buchung dauert weder 60 noch 90 Minuten.",
  mail_format_or_original_date: "Mailformat oder ursprüngliches Datum wurden nicht erkannt.",
  booking_conflict: "Die Mail widerspricht einer vorhandenen Buchung.",
};
const escapeHtml = (value: string) => value.replaceAll("&", "&amp;").replaceAll("<", "&lt;")
  .replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#039;");

export function renderBookingMailReview(review: BookingMailReview) {
  const reason = reasons[review.reason] || "Die Mail konnte nicht eindeutig zugeordnet werden.";
  const received = review.receivedAt && Number.isFinite(Date.parse(review.receivedAt))
    ? new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", dateStyle: "medium", timeStyle: "short" })
      .format(new Date(review.receivedAt)) + " Uhr" : "unbekannt";
  const lines = [
    ["Grund", reason], ["Betreff", review.subject || "ohne Betreff"], ["Absender", review.sender || "unbekannt"],
    ["Eingang", received], ["Mail-ID", review.emailId],
  ];
  const subject = "Buchungsmail nicht übernommen";
  const intro = "Eine Buchungsmail im Buchungseingang wurde nicht automatisch übernommen. Es wurde nichts geändert.";
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;color:#111;line-height:1.5">
<h1 style="font-size:20px;margin:0 0 12px">${subject}</h1><p>${intro}</p>
<table cellpadding="4" cellspacing="0">${lines.map(([label, value]) =>
    `<tr><td style="color:#555;vertical-align:top">${label}</td><td>${escapeHtml(value)}</td></tr>`).join("")}</table></div>`;
  const text = `${subject}\n${intro}\n\n${lines.map(([label, value]) => `${label}: ${value}`).join("\n")}`;
  return { subject, html, text };
}
