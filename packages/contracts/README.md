# Schnittstellenvertrag

`openapi.yaml` beschreibt die API des CRM. Er ist die Quelle für die TypeScript-Typen in API und Weboberfläche und für den Swift-Code der App.

- Änderungen an der Schnittstelle beginnen hier, danach folgen API und Clients.
- `pnpm contracts:generate` erzeugt `src/api.ts`. Die Datei wird eingecheckt, nie von Hand geändert; `pnpm check` meldet, wenn sie nicht zum Vertrag passt.
- Pfade und Felder sind Englisch, Namen nach [docs/glossar.md](../../docs/glossar.md).
- Geldbeträge sind ganze Cent (`integer`), Zeitpunkte ISO 8601 in UTC.
- Fehler sind `application/problem+json` mit dem Schema `Problem`.
- `pnpm lint:openapi` prüft den Vertrag.
