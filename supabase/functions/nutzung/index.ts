import { isBot, normalizePageView } from "./route.ts";

// Öffentlicher Zähler für Seitenaufrufe. IP-Adresse und Browserkennung werden nur
// gehasht weitergegeben und nie gespeichert; die Datenbank salzt den Hash täglich neu.
const SITE_ORIGIN = "https://padelliga.envidual.com";
const cors = {
  "Access-Control-Allow-Origin": SITE_ORIGIN,
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "content-type",
  "Vary": "Origin",
};
const done = () => new Response(null, { status: 204, headers: cors });

async function sha256(value: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, "0")).join("");
}

Deno.serve(async request => {
  if (request.method === "OPTIONS") return done();
  if (request.method !== "POST" || request.headers.get("origin") !== SITE_ORIGIN) {
    return new Response(null, { status: 403, headers: cors });
  }

  let path: unknown;
  try { path = JSON.parse((await request.text()).slice(0, 500))?.path; } catch { return done(); }
  const view = normalizePageView(path);
  const userAgent = request.headers.get("user-agent") || "";
  if (!view || isBot(userAgent)) return done();

  const ip = (request.headers.get("x-forwarded-for") || "").split(",")[0].trim();
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const response = await fetch(`${Deno.env.get("SUPABASE_URL")}/rest/v1/rpc/record_page_view`, {
    method: "POST",
    headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({ p_area: view.area, p_season: view.season, p_page: view.page,
      p_fingerprint: await sha256(`${ip}\n${userAgent}`) }),
  }).catch(() => null);
  await response?.body?.cancel().catch(() => {});
  if (!response?.ok) console.error("page_view_record_failed", response?.status ?? "network");
  return done();
});
