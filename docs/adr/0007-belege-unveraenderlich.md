# 0007: Belege und Beweise sind unveränderlich

- **Status:** Angenommen
- **Datum:** 13.12.2026

## Kontext

Rechnungen müssen lückenlos nummeriert und aufbewahrt werden. Schadensberichte müssen vor einem Gutachter der Versicherung bestehen. Der spätere Umstieg vom Einzelunternehmen zur GmbH darf keine alten Belege verändern.

## Entscheidung

- Eine Rechnung ist nach dem Versand unveränderlich. Korrekturen laufen über Storno und neue Rechnung.
- Rechnungsnummern vergibt nur der Server, fortlaufend und lückenlos pro Rechtsträger, innerhalb einer Datenbanktransaktion. Offline abgeschlossene Einsätze werden erst nach der Synchronisierung verrechnet.
- Rechtsträger sind eigene Datensätze mit Umsatzsteuer-Status, Nummernkreisen und Bankdaten, jeweils mit Gültigkeitszeitraum.
- Adressen und Konditionen werden zum Ausstellungszeitpunkt in den Beleg kopiert.
- Originale von Fotos und Videos werden nie verändert. Die Prüfsumme (SHA-256) entsteht beim Erfassen, der Server prüft sie beim Upload und setzt einen eigenen Zeitstempel. Markierungen sind eine eigene Ebene.
- Unterschriebene Dokumente sind unveränderlich. Eine Änderung erzeugt eine neue Version.
- Geldbeträge sind ganze Cent, Zeitpunkte werden in UTC gespeichert und in `Europe/Vienna` berechnet.

## Folgen

- Belege halten einer Prüfung durch Finanzamt, Steuerberater oder Gutachter stand.
- Der Umstieg zur GmbH ist ein neuer Rechtsträger, keine Datenmigration.
- Fehler auf versendeten Belegen lassen sich nicht „schnell korrigieren“. Deshalb gibt es den Prüfkorb vor dem Versand.
