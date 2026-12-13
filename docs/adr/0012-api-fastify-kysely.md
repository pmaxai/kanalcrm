# 0012: API mit Fastify, Kysely und Vertragstests

- **Status:** Angenommen
- **Datum:** 13.12.2026

## Kontext

[ADR 0002](0002-monorepo-typescript-swift.md) legt TypeScript und einen OpenAPI-Vertrag fest, lässt das Framework der API aber offen. Weil kein Mensch den Code prüft ([ADR 0008](0008-abnahme-durch-pruefungen.md)), soll der Aufbau schlicht, gut prüfbar und für AI-Agents leicht zu durchschauen sein.

## Entscheidung

- **Fastify 5** als Web-Framework: schnell, gut typisiert, ohne Dekoratoren und versteckte Magie. NestJS wäre stärker vorgegeben, bringt aber viel mehr Abstraktion mit.
- **Kysely** als typisierter SQL-Baukasten über `pg`, kein ORM. Abfragen bleiben lesbares SQL, und Transaktionen für Nummernkreise sind ausdrücklich steuerbar.
- **Migrationen** sind TypeScript-Dateien, ausdrücklich in `src/db/migrate.ts` aufgelistet, und laufen beim Start der API automatisch. Bestehende Migrationen werden nie geändert.
- **Zugriff:** Jede Route verlangt ein Zugriffstoken, außer sie ist ausdrücklich als öffentlich markiert. Die API prüft das Token selbst mit `jose` gegen die Schlüssel von Keycloak: Signatur (RS256), Aussteller, Zielgruppe `crm-api`, Ablaufzeit, Token-Art.
- **Fehler** kommen als `application/problem+json` (RFC 9457).
- **Konfiguration** nur über Umgebungsvariablen, geprüft mit Zod. Fehlt etwas, startet die API nicht.
- **Vertrag zuerst:** Neue Endpunkte kommen erst in `packages/contracts/openapi.yaml`, dann erzeugt `pnpm contracts:generate` die Typen, dann folgt die Umsetzung. Tests prüfen jede Antwort gegen den Vertrag und dass jeder Pfad des Vertrags umgesetzt ist.
- **Tests** mit Vitest und einem eingebetteten PostgreSQL 18, ohne Docker. Jede Testdatei bekommt eine eigene, leere Datenbank.
- **Audit-Log** ist eine eigene Tabelle, in die nur geschrieben werden kann. Die Datenbank selbst weist Ändern, Löschen und Leeren ab.

## Folgen

- Ein Agent kann die API mit `pnpm --filter @kanalcrm/api test` vollständig prüfen, auch ohne Container.
- Routen ohne Login müssen bewusst freigeschaltet werden; ein vergessenes Häkchen sperrt, statt zu öffnen.
- Kysely nimmt weniger ab als ein ORM: Beziehungen und Abfragen werden ausgeschrieben. Dafür ist sichtbar, was die Datenbank tut.
