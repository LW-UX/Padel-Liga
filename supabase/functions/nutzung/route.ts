// Ordnet einen Seitenpfad einem festen Bereich zu. Unbekannte Pfade werden nicht gezählt.
const SEASON = /^(?:[a-z]{2,4}\d{2}|test)$/;
const LEAGUE_PAGES = new Set(["rangliste", "partien", "rechner", "statistik", "infos", "spieler", "partie", "live"]);
const TIP_PAGES = new Set(["rangliste", "uebersicht", "tippabgabe", "infos"]);

export type PageView = { area: "liga" | "tipp"; season: string; page: string };

export function normalizePageView(path: unknown): PageView | null {
  if (typeof path !== "string" || path.length > 200 || !path.startsWith("/")) return null;
  const segments = path.toLowerCase().split("/").filter(Boolean);
  const area = segments[0] === "tipp" ? "tipp" : "liga";
  if (area === "tipp") segments.shift();
  const season = SEASON.test(segments[0] || "") ? segments.shift()! : "";
  const section = segments[0];
  if (!section) return { area, season, page: "start" };
  // Spieler-, Partie- und Livepfade werden ohne ID gezählt.
  if ((area === "liga" ? LEAGUE_PAGES : TIP_PAGES).has(section)) return { area, season, page: section };
  return null;
}

export function isBot(userAgent: string) {
  return !userAgent || /bot|crawl|spider|slurp|headless|preview|lighthouse|monitor/i.test(userAgent);
}
