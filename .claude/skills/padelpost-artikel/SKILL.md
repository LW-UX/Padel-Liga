---
name: padelpost-artikel
description: Erstellt PadelPost-Ligaartikel für die PadelLiga – Spieltagsartikel, Spieltagsvorschauen und freie Artikel wie Final-Four-Berichte, Saisonrückblicke oder Porträts. Verwenden, sobald der Nutzer einen Artikel, eine Spieltagsvorschau, einen Spieltagsbericht oder einen PadelPost-Text schreiben, überarbeiten oder eintragen lassen möchte (z. B. „schreib den Artikel für Spieltag 4“, „neue PadelPost“, „Vorschau auf den nächsten Spieltag“).
---

# PadelPost-Artikel

Dieser Skill legt nur den Arbeitsablauf fest. Alle redaktionellen Regeln (Aufbau, Recherche-Checks, Dosierung, Datenformat, Sprache und Stil) stehen verbindlich in `docs/project-decisions/articles.md`. Diese Datei hat immer Vorrang und wird hier bewusst nicht wiederholt. Ändert sich eine Regel, wird sie dort geändert, nicht hier.

## 1. Vorbereitung

1. `docs/project-decisions/articles.md` vollständig lesen. Für Speicherort und Sichtbarkeit zusätzlich die Artikelabschnitte in `docs/project-decisions/seasons-and-pages.md`.
2. Saison bestimmen: In `data/seasons.js` die Saison mit ihrer Saisondatei (`file`) und ihrer Datenbank-ID (`databaseId`, z. B. `winter-2026`) nachsehen. Ist unklar, welche Saison oder welcher Spieltag gemeint ist, kurz nachfragen.
3. Alle bisherigen Artikel der Saison aus `articles` in der Saisondatei lesen und festhalten:
   - welcher optionale Punkt bei welchem Spieler schon verwendet wurde (für Saison- und Folgeartikelgrenzen),
   - laufende Erzählstränge, Spitznamen, Running Gags, frühere Zitate und Prognosen,
   - die letzte Partienummer und den Stichtag des letzten Artikels (für `--seit`).

## 2. Recherche

Die datenbankbasierten Checks mit dem Recherche-Skript erheben (nur lesend):

```bash
node tools/article-research.mjs <databaseId> <spieltag> --seit <JJJJ-MM-TT>
```

- `--seit` ist in der Regel der Tag nach dem `endDate` beziehungsweise der Erstellung des letzten Artikels, damit der Einstieg alle seitdem gespielten Partien erfasst.
- Fehlende Fakten nur lesend über `tools/supabase-mcp.mjs` beziehungsweise `tools/run-supabase-mcp.sh` nachschlagen. Ist die Verbindung gestört, das klar melden und nicht auf andere Zugänge ausweichen. Niemals in die Datenbank schreiben.
- Beziehungen (Erfolgspartner, Angstgegner usw.) exakt mit Richtung aus der Skriptausgabe übernehmen.

## 3. Input der Redaktion

Den Nutzer nach Zitaten, Hintergründen, Ankündigungen und Themenwünschen fragen, sofern er sie nicht schon geliefert hat. Nichts davon erfinden. Fehlt ein Zitat, wird die Partie ohne Zitat vorgestellt.

## 4. Stichpunkt-Entwurf vorlegen

Im Chat in Stichpunkten, genau wie in `articles.md` unter „Ablauf der Artikelerstellung“ beschrieben:

- Titelvorschlag, Stichpunkte für Einstieg, optionale Ankündigung und Abschluss.
- Pro Partie: Pflichtpunkte und gewählte optionale Punkte mit konkreten Zahlen und kurzer Begründung der Auswahl.
- Pro Partie 2–3 aussortierte Fakten mit Grund (Saisongrenze, Limit pro Partie, Folgeartikel …).
- Beziehungen immer mit beiden Namen und Rolle notieren („X hat Y als Angstgegner, …“).

**Stopp.** Erst bei ausdrücklicher, eindeutiger Freigabe weiter. Korrekturen, Rückfragen oder beantwortete Fragen sind keine Freigabe: Entwurf überarbeiten und erneut vorlegen. Vorgaben des Nutzers haben Vorrang vor Auswahlkriterien und Grenzen.

## 5. Fließtext im Chat zeigen

- Ausformulieren nach Aufbau sowie „Sprache und Stil“ aus `articles.md`.
- Vor dem Zeigen still gegen die Stilregeln und Obergrenzen prüfen und überarbeiten (u. a. kein „, und“ zwischen Hauptsätzen, Obergrenzen für Dreiergruppen, Sätze ohne Verb, „nicht X, sondern Y“, Pointen- und Frageenden; „der Elo“; ` - ` als Gedankenstrich; deutsche Anführungszeichen). Das Prüfergebnis nicht gesondert berichten.
- Jede erwähnte Beziehung und jede Zahl noch einmal mit der Skriptausgabe abgleichen.
- Den Text lesbar im Chat zeigen, mit Meta-Zeile, Titel, Zwischenüberschriften, Spielblöcken und Zitaten.

**Stopp.** Erst bei erneuter ausdrücklicher, eindeutiger Freigabe eintragen. Nach Korrekturen den überarbeiteten Text erneut zeigen.

## 6. In die Saisondatei eintragen

- Den Artikel als neues Objekt an `articles` in der Saisondatei unter `data/` anhängen, im Format der vorhandenen Einträge: `spieltag`, `startDate`, `endDate`, `title`, `meta`, `body`.
- Blöcke und Spielblöcke gemäß „Datenformat“ in `articles.md`, inklusive expliziter `matchId` (Form wie in bestehenden Artikeln, z. B. `winter-2026-partie-12`).
- Danach prüfen, dass die Datei gültiges JavaScript bleibt, etwa mit `node --check <saisondatei>`, und passende vorhandene Tests ausführen (z. B. `tests/home-article-fallback.test.js`).
- Nicht committen und nicht pushen, außer der Nutzer bittet ausdrücklich darum. Pushes nach GitHub führt der Nutzer immer selbst durch.

## Freie Artikel

Für Final-Four-Berichte, Saisonrückblicke, Porträts und Sonderthemen gelten Grundsätze, Datenformat sowie Sprache und Stil genauso. Der feste Spieltagsaufbau und die Recherche-Checks je Partie gelten nur, soweit sie zum Thema passen. Die beiden Freigaben (Stichpunkte, dann Fließtext) bleiben Pflicht.
