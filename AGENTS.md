# Projektgedächtnis

Vor fachlichen oder technischen Änderungen sind nur die für die Aufgabe einschlägigen Entscheidungsdateien zu lesen:

- Saison, Saison-ID, Datenquelle, Navigation oder Seitenphase: `docs/project-decisions/seasons-and-pages.md`
- Partie, Training, Termin, Ergebnis, Bestätigung, Turnier, Liveticker oder Rechner: `docs/project-decisions/matches-and-tournaments.md`
- Betriebsstatus, Statusseite oder Betriebswarnung: `docs/project-decisions/matches-and-tournaments.md`; für die Seite selbst zusätzlich `docs/project-decisions/seasons-and-pages.md`
- Ligaspielplan erstellen, Auslosung, Planungs-Elo oder Seed: `docs/project-decisions/league-schedule.md`
- Anmeldung, Konto, Rolle, Einladung, Berechtigung oder Konto-Dialog: `docs/project-decisions/accounts-and-workflows.md`
- Elo, Rangliste, Statistik, Profil oder Auszeichnung: `docs/project-decisions/rankings-statistics-and-profiles.md`
- Padel-Video analysieren, Prüfszenen vorbereiten oder nach „ich habe nachgetragen“ abschließen: Projekt-Skill `.agents/skills/padel-videoanalyse/SKILL.md` und Abschnitt „Lokale Videoanalyse“ in `docs/project-decisions/rankings-statistics-and-profiles.md`. Das gilt auch bei „Analysiere das Video“ mit lokaler Aufnahme.
- Tippseite, Tipp, Tippschluss oder Tippwertung: `docs/project-decisions/tipping.md`
- Externer PadelPong-Link oder Seitennavigation: `docs/project-decisions/seasons-and-pages.md`
- Ligaartikel, Spieltagsvorschau oder redaktionelle Texte: `docs/project-decisions/articles.md`; für Fakten zusätzlich die Datenbank lesend abfragen
- Branding, Design, Farben, Schriften, Eckenradien oder Bereichsabstand: `docs/project-decisions/branding.md`

Bei fachübergreifenden Aufgaben sind alle betroffenen Dateien zu lesen. Konto-Spielkarten und Ergebniseingaben betreffen insbesondere Konten und Partien; Elo-Korrekturen betreffen Ranglisten und Partien; termin- oder ergebnisabhängige Tipps betreffen Tippspiel und Partien. Bei Supabase-, Migrations-, Veröffentlichungs- oder Live-Statusfragen ist zusätzlich `docs/PROJECT_STATUS.md` zu lesen. Wenn die Zuordnung unklar ist, dient `docs/PROJECT_DECISIONS.md` als Wegweiser; anschließend ist gezielt in `docs/project-decisions/` zu suchen. Das vollständige Projektgedächtnis wird nur bei repositoryweiten Grundsatzänderungen gelesen.

Wenn eine neue Produkt-, Daten- oder Prozessentscheidung getroffen oder geändert wird, muss die kanonische Bereichsdatei im selben Arbeitsschritt aktualisiert werden. Eine Aussage gehört nur dann dorthin, wenn sie nach einer normalen Datenänderung weiterhin gelten soll. Veränderliche Bestandszahlen, konkrete Datensätze und andere Momentaufnahmen gehören in Datenbank, Code oder Tests; nur betriebsrelevanter Gegenwartsstand gehört in `docs/PROJECT_STATUS.md`. Überholte Statusmeldungen werden gelöscht und nicht dokumentarisch archiviert. Frühere Zustände werden bei Bedarf aus Git, Migrationen und Tests rekonstruiert. Technische Implementierungsdetails ohne dauerhafte fachliche Bedeutung werden nicht als Projektentscheidung dokumentiert.

## Bestehende Oberfläche wiederverwenden

Vor jeder UI-Änderung `docs/project-decisions/branding.md` lesen und die [visuelle Prüfung](docs/visual-checks.md) mit dem Vorher-Vergleich beginnen. Den Prüfablauf vor Abschluss vollständig durchführen.

An mindestens einer vergleichbaren Stelle die vorhandene Gestaltung, das Markup und die Bedienlogik zusammen prüfen. Einstiegspunkte:

- `style.css` enthält Partiekarten (`.match-card`), Buttons (`.primary-button`, `.secondary-button`), Navigation (`.site-nav`) und Auswahlschalter (`.toggle`).
- Für Dialoge die vorhandenen `.dialog` und `.dialog-card`, das Schließen-X aus `dialog.css` und das Verhalten aus `js/dialog.js` nutzen. Beispiel: `#unschedule-match-dialog` in `index.html`. Fachliche Aktionen bleiben beim aufrufenden Bereich.
- Dropdowns nutzen `.secondary-button--dropdown`, `.picker-menu` und `.picker-option`. Zwischen normaler Auswahl und integrierter Suche unterscheiden. Beispiele für beide Varianten stehen bei `renderTrainingPicker` in `js/account.js` und `renderLivePicker` in `js/live-ticker.js`.

Passende Bausteine verpflichtend weiterverwenden. Fehlende Eigenschaften bei Bedarf zentral ergänzen. Nur funktional oder durch das Layout nötige Abweichungen lokal belassen und kurz begründen. Vor Abschluss den eigenen Diff auf kopierte Symbole, Stilregeln und doppelte Bedienlogik prüfen. Diese Verweise bei einer Verlagerung der Bausteine aktualisieren.

## Zusammenarbeit mit dem Nutzer

Der Nutzer arbeitet ausschließlich über Codex und verwendet kein Terminal. Fordere ihn nicht dazu auf, Shell-, CLI-, Git- oder Datenbankbefehle selbst auszuführen. Führe notwendige und autorisierte Befehle mit den verfügbaren Werkzeugen selbst aus. Bitte den Nutzer nur um unvermeidbare sichtbare Freigaben, Anmeldungen oder fachliche Entscheidungen und erkläre diese ohne technische Vorkenntnisse vorauszusetzen.

Ausnahme: Pushes nach GitHub führt der Nutzer selbst durch. Codex bereitet Änderungen lokal vor und prüft sie, führt aber keine GitHub-Pushes aus. Das gilt auch für gleichwertige Veröffentlichungen von Code über die GitHub-API oder andere Werkzeuge. Aufforderungen zum Veröffentlichen sind entsprechend als lokale Vorbereitung für den anschließenden Push durch den Nutzer zu behandeln.

## Tests

Erstelle nicht automatisch für jede Änderung einen neuen Testfall. Ergänze oder ändere Tests nur, wenn sie einen sinnvollen dauerhaften Schutz bieten, insbesondere bei fachlicher Logik, behobenen Fehlern mit Wiederholungsrisiko, sicherheits- oder datenrelevantem Verhalten sowie komplexen Abläufen. Kleine visuelle Anpassungen, reine Textänderungen und vergleichbar risikoarme Änderungen benötigen ohne ausdrücklichen Wunsch des Nutzers keinen eigenen Testfall. Führe vorhandene passende Tests weiterhin in einem dem Risiko angemessenen Umfang aus.

## Supabase

Für Zugriffe auf die projektbezogene Supabase-Datenbank ist ausschließlich `tools/supabase-mcp.mjs` beziehungsweise der schlüsselbundgestützte Starthelfer `tools/run-supabase-mcp.sh` zu verwenden. Datenbank-Schreibaktionen sind dem Nutzer vor der Ausführung zur Freigabe vorzulegen. Wenn die Verbindung nicht verfügbar ist, darf nicht auf den Supabase-Browser oder einen selbstgebauten Einmal-OAuth-Ablauf ausgewichen werden; stattdessen ist die Verbindungsstörung klar zu melden.
