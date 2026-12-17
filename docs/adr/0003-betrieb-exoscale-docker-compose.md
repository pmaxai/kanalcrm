# 0003: Betrieb auf Exoscale mit Docker Compose

- **Status:** Angenommen; der PDF-Dienst entfällt laut [0022](0022-schadensbericht-pdf-a.md)
- **Datum:** 13.12.2026

## Kontext

KanalMax hostet selbst, in Österreich, und das Team kennt Docker gut. Zum Start ist die Last klein. Der Betrieb soll einfach bleiben, ohne den späteren Ausbau zu verbauen.

## Entscheidung

- Zwei VMs bei Exoscale in Wien: ein kleines VPN-Gateway und eine App-VM.
- Auf der App-VM laufen alle Dienste mit Docker Compose: Reverse Proxy, API, Worker, Weboberfläche, Login-Dienst, PostgreSQL, PDF-Dienst, Routendienst, Telefonanlage, Überwachung.
- PostgreSQL läuft auf derselben VM. Fotos, Videos und PDFs liegen auf einem eigenen Volume.
- Die App-VM hat keine öffentliche Adresse und geht nur über das Gateway nach außen.
- Die ganze VM wird regelmäßig als Snapshot gesichert.
- Die Datenbank sichert das Team zusätzlich mit Restic. Dafür wird die bestehende Restic-Sicherung eines anderen PostgreSQL-Servers angepasst; das Repo enthält dafür keine eigene Lösung.
- Test- und Produktionsumgebung sind getrennt.

## Folgen

- Wenige Teile, schnell aufgesetzt, für das Team vertraut.
- Die App-VM ist ein einzelner Ausfallpunkt. Das ist zum Start bewusst so gewählt.
- Snapshot und Restic ergänzen sich: Der Snapshot bringt die ganze Maschine zurück, Restic die Datenbank unabhängig von der VM.
- Die Wiederherstellung wird regelmäßig getestet.
