# KanalMax CRM

Selbst gehostetes CRM für KanalMax, Kanal- und Rohrreinigung in Moosbrunn: Aufträge und Disposition im Büro, eine iOS-App für Techniker, Rechnungen und Schadensberichte für Kunden und Versicherungen.

## Einstieg

- [Konzept](docs/konzept.md): was das CRM können soll, getroffene Entscheidungen, offene Punkte
- [Architekturentscheidungen](docs/adr/README.md)
- [Glossar](docs/glossar.md): Fachbegriffe und ihre Namen im Code
- [Regeln für AI-Agents](CLAUDE.md): gelten auch für Menschen, die mitarbeiten

## Aufbau

| Pfad                                       | Inhalt                                   |
| ------------------------------------------ | ---------------------------------------- |
| [`apps/api`](apps/api/README.md)           | API und Worker (TypeScript)              |
| [`apps/web`](apps/web/README.md)           | Weboberfläche für Büro und Admin-Portal  |
| [`apps/ios`](apps/ios/README.md)           | Techniker-App für iPhone (Swift)         |
| [`packages/contracts`](packages/contracts) | OpenAPI-Vertrag der Schnittstelle        |
| [`infra`](infra/README.md)                 | Docker Compose und Betriebskonfiguration |

## Lokal prüfen

Voraussetzungen: Node.js 22 und pnpm (`corepack enable`).

```sh
pnpm install
pnpm check
```

`pnpm check` prüft Formatierung, den Schnittstellenvertrag und die Typen aller Pakete. Dieselben Prüfungen laufen in der CI bei jedem Pull Request, zusätzlich eine Suche nach versehentlich eingecheckten Geheimnissen. Die Techniker-App baut und testet nur ein Mac mit Xcode; ohne Mac übernimmt das der CI-Job „Techniker-App“ ([`apps/ios`](apps/ios/README.md)).

## Mitarbeiten

Jede Änderung beginnt mit einem Issue mit Abnahmekriterien und kommt als Pull Request. Sind alle Prüfungen grün, merged der Coding Agent selbst ([ADR 0008](docs/adr/0008-abnahme-durch-pruefungen.md)). Jeder Merge auf `main` liefert fertige Container-Images und App-Builds; im Betrieb genügt ein Neustart des Hostings ([ADR 0009](docs/adr/0009-auslieferung.md)).

Der Code ist proprietär und nicht zur Weitergabe bestimmt.
