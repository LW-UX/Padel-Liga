---
name: padel-videoanalyse
description: Analysiere ein Padel-Video in Padel-Liga per visueller KI und lokalem Analyseprogramm, erstelle eine Prüfseite für unklare Szenen oder finalisiere nach „ich habe nachgetragen“. Auch bei „analysiere das Video“ mit Anhang, Dateipfad oder eindeutig neuer lokaler Aufnahme.
---

# Padel-Videoanalyse

Arbeite im Projektstamm. Lies den Abschnitt „Lokale Videoanalyse“ in `docs/project-decisions/rankings-statistics-and-profiles.md`. Die Befehle führst du selbst aus. Nutze `node tools/videoanalyse/workflow.cjs` mit den folgenden Unterbefehlen. Jeder Lauf bleibt privat in `.videoarchiv/`. Keine Aufnahmen, Prüfseiten oder Messdaten veröffentlichen. Bei einer Rückmeldung direkt zum Abschluss springen.

## Neue Aufnahme

1. Verwende Anhang oder angegebenen Pfad. Sonst suche in Projektstamm, `.videoarchiv/Eingang/` und Downloads nach einer eindeutig neuen Padel-Aufnahme. Vergleiche mit archivierten Dateien anhand von Größe und `analysisData.fingerprint` aus `data.js` über `fs.openAsBlob`. Bei mehreren plausiblen Videos oder fehlendem Zugriff gezielt nach der Datei fragen. Für ein bereits begonnenes Video den vorhandenen Lauf fortsetzen.
2. `start <Video>` legt einen neuen Ordner an. Diesen Pfad im Folgenden als D verwenden. `Aufnahme.json` enthält den Videoschlüssel. Die Übersichtsbilder in D/Bilder sind zeilenweise zu lesen. Blatt n startet bei (n−1)×12 s, jedes der 48 Bilder steht für 0,25 s. Das letzte Blatt kann leere Felder enthalten. Mit `detail D <Startsekunde> [Dauer]` für 1–4 s nachsehen, vier Bilder je Zeile, 12 Bilder pro Sekunde. Für feinere Zeitauflösung Einzelbilder direkt aus Video.mp4 auswerten.
3. Bestimme aus dem Bild die vier Personen und die Geometrie neu. `scan D <Netzfuß in Prozent der Bildhöhe>` berechnet Tonimpulse und Ballflug. Für die visuelle Erstsichtung bleibe unabhängig von den Programmvorschlägen. Prüfe alle Blätter selbst in handhabbaren Abschnitten, einschließlich Beginn und Ende. Führe für längere Aufnahmen Zwischenergebnisse im Laufordner. Pausen, verdeckte Returns und längere Folgen besonders beachten. Ein Tonimpuls, ein Ball aus dem Nebenfeld, Tragen oder Winken allein belegen keinen Kontakt. Beurteile Ballflug vor und nach der Aktion, Körperbewegung, Teamwechsel, mögliche Wandkontakte und Aufschlagversuche. Vorhand/Rückhand darf offen bleiben. Bei einer ausdrücklich blinden Analyse erst den eigenständigen Stand sichern, bevor du Vergleichsdaten liest.
4. Lege D/KI.json an. Beispiel für das Datenformat mit Sekunden ab Videostart und Startplätzen aus Kamerasicht in der Reihenfolge nah links, nah rechts, fern links, fern rechts.

```json
{"key":"Schlüssel aus Aufnahme.json","aliases":["Gelb","Weiß","Grün","Blau"],"events":[{"time":2.35,"id":1,"type":"Aufschlag"},{"time":3.55,"id":2,"reason":"Spieler beim Return verdeckt"}],"scenes":[{"time":4.76,"reason":"Fehlt nach dem Lob ein Kontakt?"}]}
```

   Optionale Felder sind hands (vier Wahrheitswerte für Linkshänder), options (gap in Sekunden, back, service und width in Prozent sowie tilt als Steigung in Prozent), type (Standard Unklar) und serveStatus (fault, second, doubleFault). Als unsicher markierte Ereignisse zählen vorläufig mit. Eine offene Lücke nur als scene eintragen. Prüfe die Kamerakalibrierung anhand sichtbarer Linien. Ordne bei anderen Blickrichtungen oder Seitenwechseln Abschnitte getrennt zu und benenne Grenzen der Heatmap.
5. `track D` berechnet die Positionen über das Video. Benötigt Chrome und den lokalen Modellcache. `check D` zeigt Widersprüche und zusätzliche Programmvorschläge. Kontrolliere diese im Bild, ebenso lange Lücken und plausible Tonfolgen aus Signale.json. Korrigiere KI.json. Setze bei im Bild geklärten Widersprüchen am Kontakt resolved auf true und entferne den zugehörigen reason. Noch plausible Zusatztreffer ohne Zeitmarke in scenes aufnehmen. Bei unklaren Mustern frühere Fehler und bestätigte Stellen im Archiv als Vergleich nutzen. Nur zeitlich passende geprüfte Trainingsbilder verwenden. Ein expliziter Blindtest bleibt getrennt. Bei Änderungen der Spielergrundlage Positionen vor der Übergabe neu bestimmen, frühere Fassungen aufbewahren.
6. `review D` erzeugt Pruefen.html und den unveränderten Entwurf. Öffne die lokale Seite im Testprofil, prüfe Video, Zeitmarken und Spielerverteilung. Übergebe einen direkten Dateilink. Erkläre kurz „Szene erledigt“, „Prüfung abschließen“ und danach „Ich habe nachgetragen“. Die Person prüft im Tool. Keine Einzelentscheidungen im Chat abfragen. Keine KI-Marke als manuell geprüft kennzeichnen.

## Abschluss

Finde bei „nachgetragen“ die passende Datei padel-rueckgabe-*.json in Downloads oder im Anhang anhand von inspection.run aus Pruefung.json und dem Videoschlüssel. Beachte Dateiduplikate und neuere Korrekturen. `finish D [Rückgabedatei]` wählt ohne Dateipfad die letzte passende Rückgabe aus Downloads. Fehlt diese, genügt der Klick auf „Prüfung abschließen“. Keine offenen Fälle automatisch quittieren. Bei einer neueren Rückgabe nach einem Abschluss den vorherigen Abschluss separat sichern.

Kontrolliere Summen, Erfassungsanteile, ungewöhnliche Ballwechsel und Stichproben. Liefere Links auf Auswertung.html, Projekt-final.json und Statistik.json. Statistik.json ist die zusammengefasste lokale Datenbasis für die Website. Ungeprüfte Kontakte bleiben Schätzungen. Prüfumfang, zeitliche Trefferquote und Präzision sind verschiedene Größen. Eine Genauigkeit nur anhand eines unabhängig vollständig beschrifteten Testvideos und mit genannter Metrik angeben.
