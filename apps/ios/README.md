# Techniker-App

Native App für iPhone und iPad in Swift mit SwiftUI. Noch leer: Sie wird in einem eigenen PR angelegt.

**Kernfunktionen:** Einsätze mit Statusmeldungen, Navigation mit Apple Karten, Bericht, Fotos mit Markierungen (PencilKit), Videos der Kanalkamera aus der Fotomediathek, Unterschrift am Gerät, Positionen mit Preisen, Abschluss mit Prüfregeln.

**Grundregeln:**

- Die App funktioniert vollständig offline und synchronisiert später.
- Originale von Fotos und Videos werden nie verändert, siehe [ADR 0007](../../docs/adr/0007-belege-unveraenderlich.md).
- Der Netzwerk-Code wird aus `packages/contracts` erzeugt, nicht von Hand geschrieben.
- Verteilt wird die App über das MDM (Mosyle), nicht über den öffentlichen App Store.
