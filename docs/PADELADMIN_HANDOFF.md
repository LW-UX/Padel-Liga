# PadelAdmin – Phase 1.2

**Stand 1. Januar 2027.** Phase 1.1 liegt in Commit `63cc88b`. Der separate [Generator](../tools/league-schedule/index.js), der [unabhängige Prüfer](../tools/league-schedule/check.js) und [Tests mit fiktiven Daten](../tests/league-schedule.test.js) sind lokal umgesetzt. Die Anbindung an PadelAdmin und die Speicherung stehen noch aus.

## Spielplangenerator übernehmen

- `generateSchedule({ players, seed, ruleVersion })` erwartet 20 Einträge mit `id` und ganzzahliger `planningElo`, einen vorzeichenlosen 32-Bit-Seed und `league-20-v1`. Bei `solved` enthält `report` die geprüften Spieltage und Einzelwerte. `impossible` gilt erst nach Ausschluss beider Stufen.
- Der Rechenkern läuft synchron. Für einen gespeicherten Auftrag in begrenzten Schritten arbeiten. Bei `paused` oder `aborted` den JSON-fähigen `checkpoint` intern aufbewahren und beim nächsten Aufruf mit denselben Eingaben als zweite Option `{ checkpoint }` übergeben. Die Prüfsumme schützt vor Verwechslung. Nur serverseitig gespeicherte Zwischenstände verwenden.
- `checkSchedule(input, matchdays)` prüft die Paarungen und berechnet die Kennzahlen neu. Ob der Plan die erste Lösung der höchsten möglichen Stufe ist, ergibt sich nur aus dem Suchlauf. Fremde Paarungen dürfen nicht als Auslosung übernommen werden.
- **Später gesondert klären** – Wie häufig sollen starke und schwache Spieler zusammen gegen zwei aus dem Mittelfeld spielen? Vor einer echten Auslosung die Partnerverteilung mit fiktiven Ligen vergleichen. Bisher sind weder eine Partnerquote noch eine Änderung der 120er-Grenze beschlossen.
- Für neue Ansichten die vorhandenen PadelLiga-Komponenten und das aktive Branding verwenden. Neue Elemente nur bei Bedarf ergänzen. Für die Umsetzung sind Ponytail und ein Design-Skill gewünscht.

## Arbeitsstand sicher übernehmen

- Im **selben lokalen Projektordner** weiterarbeiten. Arbeitsbaum und neue Dateien prüfen und erhalten. Keine produktive Auslosung, keine Duplizierung und kein Push.
- Ludwig arbeitet über Codex. Keine Terminalaufgaben an ihn weitergeben. Nur Ludwig pusht nach GitHub. Kein zweites Repository und kein Umzug ohne eigenen Auftrag.
- Die freigegebene Migration [padel_admin](../supabase/migrations/20270101160000_padel_admin.sql) ist **bereits produktiv** unter Version `20270101220742`. Nicht erneut einspielen. Sie hat keine Spieler oder Wettbewerbe angelegt. Der aktuelle Betriebsstand steht in [PROJECT_STATUS.md](PROJECT_STATUS.md). Die neue Oberfläche wurde im bisherigen Chat nicht veröffentlicht.
- Supabase ausschließlich über `tools/supabase-mcp.mjs` oder `tools/run-supabase-mcp.sh`. Vor jedem weiteren produktiven Schreibvorgang die Freigabe einholen. Die bisherige Freigabe galt nur für die Migration aus 1.1. Der separate Generator lässt sich zunächst vollständig lokal prüfen.

## Was bereits funktioniert

- [PadelAdmin](../admin/index.html) mit [Logik](../admin/admin.js) und [Stilen](../admin/admin.css) ist die einzige zusätzliche Seite. Der Adminbereich im Konto von Liga und Tippseite öffnet sie im neuen Tab. Mobil stehen „E-Mails“ und „PadelAdmin“ jeweils **unter** ihrem Text, auf dem Desktop rechts daneben. Dashboard, seitliche Wettbewerbsauswahl, Spieler, Vorlagen und Entwürfe sind vorhanden.
- Der Assistent unterstützt Schnellstart, erweiterte Einstellungen, Vorlage, Kopie und Folgesaison. Eine Folgesaison merkt bisherige Teilnehmer unverbindlich vor. Die Veröffentlichung verlangt derzeit ein Startdatum und manuell bestätigte Spieler. Unterstützt wird die bestehende Liga mit wechselnden Partnern, Match-Tiebreak, PadelLiga-Wertung, automatischem Abschluss und ohne Endrunde oder mit Top 4 bzw. 8. Weitere Formate bleiben Entwürfe.
- Die Freigabe legt eine sichtbare Saison, eine Liga und die Teilnehmer mit Start-Elo an. Sie aktiviert die Saison nicht automatisch als Standard und erzeugt weder Spielplan noch Einladungen. Die gesperrten **Wettbewerbsregeln** und die spätere **Spielplansperre** sind verschiedene Vorgänge.
- Die privaten Tabellen heißen `private.admin_competitions` und `private.admin_people`. Die Migration enthält die Funktionen für Übersicht, Spieler, Speichern, Verwerfen und Veröffentlichen. [admin-catalog.js](../js/admin-catalog.js) ergänzt Liga und PadelTipp um freigegebene Profile. Alte Routen bleiben erhalten.
- Für Phase 1.1 gibt es [Datenbanktests](../tests/padel-admin-db.test.js) und [Katalogtests](../tests/admin-catalog.test.js). Browserprüfungen liefen mit fiktiven Daten. Optionale Abhängigkeiten wurden temporär außerhalb des Repositories installiert. Bei neuen Läufen auf übersprungene Tests achten.

## Phase 1.2 – zuerst die Auslosung

Die vollständigen fachlichen Vorgaben einschließlich **aller 16 Ausgabepunkte** stehen in [league-schedule.md](project-decisions/league-schedule.md). Für die klassische 20er-Liga gelten strengere Regeln als für spätere flexible Modi.

1. **Eingaben festlegen.** 20 eindeutige Spieler-IDs, vorab festgelegte Planungs-Elo, fester Zufallsstartwert (Seed) und Regelversion. Offizielle Elo nur als individuell änderbaren Vorschlag verwenden. Saisonstart-Elo, offizielle Elo und Planungs-Elo getrennt halten.
2. **Auslosen.** Sechs Spieltage mit je fünf Doppeln, jeder Spieler einmal pro Spieltag, sechs verschiedene Partner. Zuerst zwölf unterschiedliche Gegner für jeden suchen. Nur bei bewiesener Unmöglichkeit auf mindestens elf wechseln. Kein Gegnerpaar öfter als zweimal. Mindestens vier verschiedene Gegner aus jeder Elo-Hälfte. Gleichstände bei der Einteilung per Seed lösen.
3. **Stärke prüfen.** Team-Elo = 70 % der niedrigeren plus 30 % der höheren Planungs-Elo. Höchstens 120 Punkte Abstand zwischen den Teams. Die bereits gesperrte Winterliga 2026 mit ihrer damaligen 150er-Grenze bleibt unverändert. Keine nachträgliche Optimierung unter gültigen Plänen.
4. **Unabhängig prüfen.** Alle Regeln aus den fertigen Paarungen neu berechnen. Erste gültige Lösung der höchstmöglichen Stufe festhalten. Keine Neuauslosung und keine stillschweigende Lockerung. Zeitüberschreitung und bewiesene Unlösbarkeit getrennt behandeln. Reproduzierbarkeit, Grenzwerte, Regelverstöße, Abbruch und Wiederaufnahme testen. Laufzeit messen.
5. **Erst danach integrieren.** Vorgesehen ist ein gespeicherter Auftrag, der das Schließen des Tabs übersteht. Teilnehmerstand, Seed, Regelversion und Planungswerte sichern. Bei geänderten Eingaben keine veralteten Ergebnisse freigeben. Spieltagsfenster, Prüfbericht, Sperre und Freigabe in PadelAdmin ergänzen. Gleichzeitige Aktionen dürfen keinen zweiten Plan erzeugen.

## Was darüber hinaus zu Phase 1.2 gehört

- **Anmeldung und Warteliste.** Manuelle Besetzung, Einladung mit Zusage und offene Anmeldung mit Frist. Die erste verbindliche Anmeldung oder Tippabgabe einschließlich Bonusfragen sperrt Satzformat, Tabellenpunkte, Elo-Gewichtung und Endrundengröße dauerhaft. Die bisherige manuelle Veröffentlichung deckt nur den Fall bereits bestätigter Spieler ab. Später auch frühere Sperrauslöser serverseitig berücksichtigen.
- **Einstufung.** Die aktuelle Oberfläche schlägt für neue Spieler den Median vor. Der Fachplan sieht zusätzlich Ligadurchschnitt und Vergleichsspieler vor. Das bei der Elo-Verwaltung berücksichtigen.
- **Ersatz.** Bei dauerhaftem Wechsel bleiben Tabellenpunkte und Qualifikation am Startplatz. Persönliche Ergebnisse, Elo und Statistiken bleiben bei den tatsächlich Spielenden. Einmalige Aushilfen erhalten weder eigene Statistik noch eigene Elo-Änderung. Ihre Stärke zählt mit. Nachgetragene Aushilfen samt Ergebnis bestätigen und betroffene Eigentipps korrigieren.
- **Abschluss schützen.** Die aktuelle [Elo-Neuberechnung](../supabase/migrations/20261016150000_final_four_half_elo.sql) kann Endwerte abgeschlossener Wettbewerbe neu schreiben. Vor Änderungen prüfen. Archivierte Ergebnisse, Tabellen, Elo, Statistiken, Auszeichnungen und Tipps müssen unverändert bleiben. Testfall mit einer im März korrigierten Januar-Ligapartie und einem im Februar abgeschlossenen Cup. Die laufende Liga muss die Korrektur berücksichtigen.
- **Abnahme.** Eine Testliga mit 19 Rückkehrern und einem Neuzugang von der Anmeldung über 30 Partien, Aushilfe und Ergebniskorrektur bis zum Abschluss durchspielen. Ein paralleler Cup bleibt unabhängig.

## Weitere Etappen und Grenzen

| Etappe | Umfang |
| --- | --- |
| 1.3 | PadelCup und flexible K.-o.-Runden, Setzlisten und Auslosung |
| 1.4 | Feste Doppel, Gruppenphase mit K.-o.-Runde und Spielklassen mit Auf- und Abstieg |
| 1.5 | Americano und Mexicano einschließlich Spieleransichten, Runden und Sonderfällen |
| 1.6 | Gesamtprüfung der sechs Formate mit beiden Partnerarten und Vorbereitung der späteren Trennung |

Erst wenn die wesentlichen Funktionen stehen, entscheidet Ludwig über die Duplizierung. Dann eigenständiges Repository und eigener Server, bereinigte Datenbank, getrennte Anmeldung, fiktive Testgruppe. Gruppenverwaltung, Spielleiterrollen, Funktionsfreigaben und neue Kurzlinks kommen erst dort. Keine Übernahme der Videoanalyse, produktiver Personendaten oder aktiver Dienstverbindungen. Artikel bleiben ausgeklammert.

## Weiterführende Unterlagen

- [Fachplan für PadelLiga und Gruppenplattform](https://chatgpt.com/space/page_cb6ac4a5e3608191800ee943f120d73d) mit den Detailentscheidungen und Beispielen. In Pages über die Seiten-ID im Link lesbar.
- [Technischer Umsetzungsplan](https://chatgpt.com/space/page_6a018c8434888191b96da8e873599cb2) mit Arbeitspaketen A bis M. Für Phase 1.2 insbesondere D bis G und die Abnahme in H. Technische Vorschläge sind noch kein implementiertes Verhalten.
- [AGENTS.md](../AGENTS.md) und [Wegweiser zu den Projektentscheidungen](PROJECT_DECISIONS.md). Vor Änderungen die jeweils betroffenen Bereichsdateien lesen. Neue dauerhafte Entscheidungen dort pflegen, Betriebsstand in PROJECT_STATUS.md.
