# Schnittstelle für Playtomic-Buchungsmails

Der reguläre Import übergibt normalisierte Buchungsereignisse und eine
gegebenenfalls erkannte äußere Zuordnungsanweisung an
`record_court_booking_with_match`. Normale Weiterleitungen von anderen
authentifizierten Absendern verwenden `record_manual_court_booking_confirmation`.
Dieser Weg akzeptiert neue zukünftige Bestätigungen und ordnet sie dem einzigen
bereits geplanten Training mit exakt gleichem Start zu, sofern es noch keine aktive
Platzbuchung hat. In allen anderen Fällen bleibt die Buchung im Konto auswählbar.
Der Import übernimmt die folgenden Buchungsdaten ohne Stornierungskennzeichen,
Absenderadresse oder Partieanweisung. Beide RPCs verwenden `record_court_booking`
für den eigentlichen Import.

## Eingabe

- `p_provider_booking_id`: unveränderte Playtomic-Buchungsnummer aus dem
  Kalenderanhang, sofern vorhanden; andernfalls `null`.
- `p_court_resource_id`: Playtomic-Ressourcen-ID, sofern aus Mail oder Mapping
  bekannt; andernfalls `null`.
- `p_court_name`: Platzname aus der Bestätigung.
- `p_organizer`: der in Bestätigung und Stornierung genannte Buchende. Er ist
  kein Identitäts- oder Berechtigungsmerkmal für den Importabgleich und wird
  privat für den exakten Namensfilter `Headsquare United` der automatischen Ligapartiezuordnung genutzt (Groß-/Kleinschreibung und zusätzliche Leerzeichen werden ignoriert).
- `p_starts_at` und `p_ends_at`: absolute Zeitpunkte mit Zeitzone. Das Fenster
  muss genau 60 oder 90 Minuten umfassen. Die tatsächliche Dauer wird für
  Anzeige und Stornierungszuordnung unverändert beibehalten.
- `p_cancelled`: `false` für eine aktive Bestätigung, `true` für die
  Stornierung derselben Buchungsnummer.
- `p_source_occurred_at`: ursprünglicher Zeitpunkt der Playtomic-Mail, nicht
  der Zeitpunkt einer späteren Weiterleitung. Ältere oder identische Ereignisse
  werden idempotent ignoriert.
- `p_source_precision_seconds`: `1` für Originalheader/Kalenderzeitpunkt,
  `60` für den minutengenauen Outlook- oder Gmail-Weiterleitungskopf; Standard ist `1`.
  Zeitlich überlappende, widersprüchliche Ereignisse benötigen eine Prüfung.
- `p_forwarder_email`: authentifizierter äußerer Absender einer normalen
  Weiterleitung oder das bestätigte Liga-Konto eines ausdrücklich zugeordneten
  Buchungspostfachs. Bei einer Playtomic-Umleitung ist der Wert `null`.
- `p_match_number` und `p_season_hint`: ausschließlich aus der äußeren
  Anweisung `Partie <Nummer> | <Saison>` gelesen. Ohne Anweisung sind beide
  Werte `null`; bei einer erkannten ungültigen oder widersprüchlichen Anweisung wird `p_match_number = -1` übergeben, um auch den zeitbasierten Ersatzabgleich zu sperren. Die Saison darf fehlen; dann wird in aktiver Liga und zusätzlich aktivem Cup nach einem berechtigten Treffer gesucht. Bei mehrfach vorhandener Partienummer entscheiden der Berliner Buchungstag und danach der geringste Abstand zur Buchungszeit. Bei gleichem Abstand gewinnt der frühere Termin; identische am besten passende Termine oder fehlende Datumstreffer bleiben unverknüpft.

Der Aufruf benötigt die Supabase `service_role`. Vollständiger Mailtext,
Absender, Empfänger und Anhänge werden nicht in der Liga-Datenbank gespeichert.

## Fachliche Folgen

- Eine aktive Buchung erscheint angemeldeten Spielern als zuordenbarer Slot.
- Beim Terminieren wird sie atomar genau einer Partie zugeordnet.
- Beim regulären Import ohne äußere Anweisung verknüpft `Headsquare United` eine noch freie zukünftige Buchung mit einer offenen, vollständig besetzten Liga- oder Cup-Partie eines aktiven Wettbewerbs am selben Berliner Tag innerhalb einschließlich ±15 Minuten. Passen mehrere Partien, gewinnt die zeitlich nächste, bei gleichem Abstand die frühere. Nur identische am besten passende Termine bleiben unverknüpft. Beim Speichern eines Partietermins wird auch eine bereits vorhandene passende freie Buchung berücksichtigt. Bereits verknüpfte Partie und Buchung bleiben ein festes Paar und zählen bei weiteren Eingängen nicht als Kandidaten. Eine zweite passende freie Buchung wird der zweiten noch ungebuchten Terminierung zugeordnet, unabhängig von deren Eingangsreihenfolge und auch bei identischem Beginn. Trainings, aktive Zuordnungen, abgeschlossene Partien und offene Ergebnisvorschläge bleiben von der Automatik ausgeschlossen. Es gibt keine zusätzliche Einschränkung auf Partien des Weiterleiters. Der Beginn der Buchung wird als Partietermin gespeichert. Wiederholte Mails lassen die Zuordnung unverändert und können einen zuvor fehlgeschlagenen internen Schlägerabgleich erneut anstoßen.
- Eine erneut weitergeleitete Bestätigung mit eindeutiger Zuordnungsanweisung
  darf Import, Verknüpfung und Terminierung in derselben Transaktion erledigen.
  Die Datenbank ermittelt das bestätigte Konto erneut und erlaubt dies nur
  beteiligten Spielern oder Admins. Erwartete Konflikte lassen den Import
  bestehen und die Buchung unverknüpft.
- Eine Stornierung entfernt den Slot sofort aus allen sichtbaren Auswahlen.
- Enthält die Stornierung keine Playtomic-ID, wird sie nur bei genau einer
  aktiven Buchung desselben Platzes und absoluten Zeitfensters
  übernommen. Ein
  mehrdeutiger Treffer liefert `needs_review` und verändert keine Buchung.
  Eine Stornierung ohne vorherige Bestätigung legt ausschließlich einen
  unsichtbaren Stornierungsnachweis an, damit eine später eintreffende ältere
  Bestätigung keinen aktiven Slot erzeugt.
- War die Buchung mit einer weiterhin gleich terminierten Partie verknüpft,
  erhalten deren vier Spieler und alle Admins unabhängig von eigener Beteiligung eine gemeinsame offene Aufgabe. Die erste
  Bestätigung hebt den Termin für alle auf; eine Ersatzbuchung löst dieselbe
  Aufgabe ebenfalls für alle.
- Stornierungen werden intern als unsichtbare Tombstones behalten, damit
  doppelte und verspätete Mails keine Buchung wiederherstellen.
