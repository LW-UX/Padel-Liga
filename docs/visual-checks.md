# Visuelle Prüfung der Oberfläche

Codex prüft jede Änderung an der Oberfläche im Browser. Bei mehreren betroffenen Komponenten jeweils eine umstellen und prüfen, bevor die nächste folgt.

## Vor der Änderung

1. Alle Einsatzorte und Varianten des Bausteins ermitteln. Gemeinsame Stile, lokale Überschreibungen, Pseudoelemente, Druckfeedback und Ereignisse prüfen.
2. Den bisherigen Zustand im Browser öffnen und für jede betroffene Variante einen Screenshot aufnehmen. Bei Fehlern den Auslöser nachstellen. Bei neuen Elementen die Einbaustelle und ein vergleichbares Element als Referenz verwenden.
3. Festhalten, was sich sichtbar ändern soll und was gleich bleiben muss. Vor der Umsetzung die betroffenen Bereiche und geplanten Änderungen kurz im Chat auflisten.

## Nach der Änderung

Die gleichen Ansichten mit denselben Daten, Fenstergrößen und Einstellungen erneut aufnehmen. Vorher und Nachher nebeneinander ansehen. Dabei auch benachbarte Elemente und weitere Einsatzorte gemeinsamer Bausteine kontrollieren.

| Prüfpunkt | Worauf achten? |
|---|---|
| Erster Eindruck | Vor dem ersten Klick und ohne Mauszeiger über dem Element kontrollieren, ob Symbole und Texte sichtbar, richtig ausgerichtet und vollständig lesbar sind. |
| Bedienung | Die jeweils möglichen Zustände prüfen. Dazu gehören Hover, Tastaturfokus, gedrückt halten, loslassen, geöffnet, ausgewählt und deaktiviert. Maus, Touch und Tastatur verwenden. |
| Bildschirmgröße | Desktop und Mobilansicht prüfen. Bei Layoutwechseln zusätzlich die Breiten direkt unter und über der jeweiligen Grenze vergleichen. |
| Branding und Bewegung | Alle Brandings aus `branding/` prüfen, jeweils mit normaler Bewegung und mit aktivierter Einstellung „Bewegung reduzieren“. Bei Animationen auch den Übergang ansehen. |

### Beispiele

- **Dialoge.** Das X muss bereits beim Öffnen sichtbar sein und beim Drücken mittig bleiben. Tippfläche, Schließen per X und Escape, gegebenenfalls Hintergrundklick, Fokus und Rückkehr zur vorherigen Ansicht prüfen.
- **Dropdowns.** Normale Auswahl und integrierte Suche getrennt prüfen. Auf Pfeildrehung, Platz für die Liste und Tastaturbedienung achten. Bei der Suche zusätzlich Eingabefokus, Filterung und leere Trefferliste prüfen. Escape soll zuerst die Liste schließen und den umgebenden Dialog offen lassen.

## Abschluss

Unbeabsichtigte Abweichungen korrigieren und die betroffenen Ansichten erneut prüfen. Berechnete CSS-Werte und bestandene Tests ergänzen den Sichtvergleich. Die passenden vorhandenen Tests gemäß [AGENTS.md](../AGENTS.md#tests) ausführen.

Im Chat kurz berichten, was geprüft wurde. Falls eine Ansicht oder ein Zustand nicht prüfbar war, die Lücke und den Grund nennen und die visuelle Prüfung als unvollständig kennzeichnen. Screenshots für den Vergleich lokal halten und nur auf ausdrücklichen Wunsch ins Repository aufnehmen.
