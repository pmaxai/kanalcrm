# API und Worker

TypeScript-Dienste für Geschäftslogik und Hintergrundaufgaben. Noch leer: Die API wird in einem eigenen PR angelegt, mit der Entscheidung über das Framework.

**API:** Kunden, Objekte, Aufträge, Einsätze, Dokumente, Rechnungen, Prüfkorb, Rechte. Sie setzt den Vertrag aus `packages/contracts` um.

**Worker:** PDFs (Rechnung, Schadensbericht als PDF/A), E-Mails über Microsoft 365, Push-Nachrichten, Exporte an den Steuerberater. Die Warteschlange liegt in PostgreSQL.

Siehe [ADR 0002](../../docs/adr/0002-monorepo-typescript-swift.md) und [ADR 0007](../../docs/adr/0007-belege-unveraenderlich.md).
