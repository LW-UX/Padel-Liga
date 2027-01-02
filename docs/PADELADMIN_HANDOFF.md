# PadelAdmin – Phase 1.2

**Stand 2. Januar 2027.** Der [Generator](../tools/league-schedule/index.js), der [unabhängige Prüfer](../tools/league-schedule/check.js) und der Ablauf für die klassische Liga sind lokal integriert. Die neuen Datenbankfunktionen, die Edge Function und der Zeitplan sind nicht produktiv eingerichtet. Freigegeben war ausschließlich ein zurückgerollter Test der Liga-Migration.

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
- Supabase ausschließlich über `tools/supabase-mcp.mjs` oder `tools/run-supabase-mcp.sh`. Vor jedem weiteren produktiven Schreibvorgang die Freigabe einholen. Die bereits angewendete Zuordnung von Winter 2026 zu Sommer 2026 bleibt erhalten. Der einmalige Rollback-Test aus 1.2 ist verbraucht.

## Lokaler Ablauf und Betrieb

- [PadelAdmin](../admin/index.html) ist die einzige zusätzliche Seite. Schnellstart, Vorlage, Kopie und Folgesaison führen in den privaten Entwurf. Die klassische Liga unterstützt sechs Einsätze mit wechselnden Partnern, Match-Tiebreak, PadelLiga-Punkte und keine Endrunde, Top 4 oder Top 8. Andere Formate bleiben Entwürfe. Der Spielplan der Winterliga 2026 bleibt unangetastet.
- Die Veröffentlichung öffnet die Saison mit manuellen Zusagen, Einladungen im Konto oder offener Anmeldung. Spieler finden Anmeldung und freie Aushilfsplätze in ihrer Partienübersicht. Kontoeinladungen und E-Mails bleiben getrennte Vorgänge. Beim Nachrücken mit erneuter Zusage beträgt das Zeitfenster vorerst 48 Stunden.
- Unter „Spielplan“ können Admins bei 20 Zusagen sechs Zeiträume und die individuellen Planungswerte prüfen. Die erste Lösung bleibt fest. Erst die Freigabe im Prüfbericht erzeugt die Ligapartien und Endrundenplätze. Die [16 Ausgabepunkte](project-decisions/league-schedule.md) bleiben verbindlich.
- Unter den Spieltagen liegen Verlängerung, Ersatz, Ausfall und Korrektur. Die Partienübersicht im Konto dient weiterhin der Terminierung, Ergebnismeldung und Bestätigung. Abschluss und Archiv verwenden die geprüften Ergebnisse. Bei Gastpartien verzichten die Partiedetails auf persönliche Auswertungen für die fremde Besetzung.
- Die [Liga-Migration](../supabase/migrations/20270102120000_classic_league.sql) baut auf 1.1 auf. Der [Worker](../supabase/functions/league-draw/index.ts) bekommt über den projektspezifischen Deploy-Helfer den [bestehenden Rechenkern](../tools/league-schedule/edge.mjs) als ES-Modul. Keine zweite Kopie des Generators pflegen. Die [Zeitsteuerung](../supabase/migrations/20270102121000_league_worker.sql) setzt die bereitgestellte Function, pg_cron, pg_net und den bereits verwendeten Dienstschlüssel im Vault voraus. Erst nach Freigabe in dieser Reihenfolge einrichten und Zuständigkeiten der Rollen, den Dienstaufruf sowie leere Auftragswarteschlange prüfen. Kein echter Ziehungsauftrag als Funktionstest.
- [Datenbanktests](../tests/classic-league.test.js) prüfen mit fiktiven Daten den Nachfolger mit 19 Rückkehrern, einen Neuzugang, 30 Ligapartien, Aushilfe, Korrektur, paralleles Cup-Archiv und beide Endrunden. Die Testdatenbank verwendet vereinfachte Tabellen und Teile der vorhandenen Migrationen. Ohne `PGLITE_MODULE` werden die Tests übersprungen. Ergänzend liefen lokal zwei konkurrierende PostgreSQL-Verbindungen, Chrome auf verschiedenen Breiten und Deno mit simulierten RPC-Antworten. Die reale Dienstkette und der Versand wurden nicht ausgeführt.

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
