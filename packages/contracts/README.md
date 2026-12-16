# Schnittstellenvertrag

`openapi.yaml` beschreibt die API des CRM. Er ist die Quelle für die TypeScript-Typen in API und Weboberfläche und für den Swift-Code der App.

- Änderungen an der Schnittstelle beginnen hier, danach folgen API und Clients.
- `pnpm contracts:generate` erzeugt `src/api.ts` und die Fassung für die Techniker-App in `apps/ios/Packages/KanalAPI/Sources/KanalAPI/openapi.yaml` (ohne `additionalProperties: false`, [ADR 0018](../../docs/adr/0018-app-vertraegt-neue-felder.md)). Beide werden eingecheckt, nie von Hand geändert; `pnpm check` meldet, wenn sie nicht zum Vertrag passen.
- Pfade und Felder sind Englisch, Namen nach [docs/glossar.md](../../docs/glossar.md).
- Geldbeträge sind ganze Cent (`integer`), Zeitpunkte ISO 8601 in UTC.
- Fehler sind `application/problem+json` mit dem Schema `Problem`.
- `pnpm lint:openapi` prüft den Vertrag.
- Neue Felder in Antworten, die die Techniker-App liest, sind optional. Server und App werden getrennt ausgeliefert; ein Pflichtfeld würde eine neue App an einem noch nicht neu gestarteten Server scheitern lassen.
- `examples/billing-examples.json` enthält Rechenbeispiele für die Abrechnung. Die Tests des CRM und der Techniker-App rechnen jedes Beispiel nach und verlangen dieselben Positionen, Texte und Beträge ([ADR 0019](../../docs/adr/0019-app-rechnet-preise.md)). Eine neue oder geänderte Preisregel beginnt mit einem Beispiel hier.
