# 0018: Die Techniker-App verträgt neue Felder in Antworten

- **Status:** Angenommen
- **Datum:** 15.12.2026

## Kontext

Der Vertrag in `packages/contracts/openapi.yaml` setzt bei jedem Objekt `additionalProperties: false`. Für API und Weboberfläche ist das gewollt: Die Tests prüfen damit, dass keine Antwort mehr Daten enthält als beschrieben. Der Swift OpenAPI Generator macht daraus aber eine strenge Prüfung beim Lesen: Ein Feld, das die App nicht kennt, bricht die ganze Antwort ab. Laut [ADR 0016](0016-techniker-app-projekt-und-signatur.md) liest der Generator den Vertrag über einen Verweis direkt aus `packages/contracts`.

Server und App werden getrennt ausgeliefert: Das Hosting startet der Product Owner neu, die App kommt über TestFlight und das MDM etwas später auf die Geräte. Ergänzt der Server ein Feld, fällt bis dahin jede ältere App aus. So geschehen mit PR #80, das `progress` zu `MyVisit` hinzufügte.

## Entscheidung

- Die App bekommt eine eigene Fassung des Vertrags: `apps/ios/Packages/KanalAPI/Sources/KanalAPI/openapi.yaml`, gleich wie `packages/contracts/openapi.yaml`, nur ohne `additionalProperties: false`. Sie ersetzt den Verweis aus ADR 0016.
- `pnpm contracts:generate` erzeugt sie zusammen mit den TypeScript-Typen (`packages/contracts/scripts/app-contract.mjs`); sie wird eingecheckt und nie von Hand geändert. `pnpm contracts:check` meldet, wenn sie nicht zum Vertrag passt.
- Der Vertrag selbst bleibt streng; API-Tests und Weboberfläche ändern sich nicht.
- Ein Test der App liest eine Antwort mit zusätzlichen Feldern.

## Folgen

- Neue Felder in Antworten sind für installierte Apps harmlos. Neue Pflichtfelder in Anfragen, umbenannte oder entfernte Felder und neue Werte in Aufzählungen brechen ältere Apps weiterhin: Solche Änderungen brauchen eine Übergangszeit, in der der Server beides kann.
- Die eingecheckte Fassung macht jeden Diff am Vertrag doppelt sichtbar; dafür ist der Build der App ohne Verweis außerhalb ihres Pakets eigenständig.
