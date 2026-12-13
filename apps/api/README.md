# API

TypeScript-Dienst mit Fastify und Kysely ([ADR 0012](../../docs/adr/0012-api-fastify-kysely.md)). Läuft im Stack hinter dem Reverse Proxy unter `/api`.

## Endpunkte

| Pfad          | Login | Zweck                                                           |
| ------------- | ----- | --------------------------------------------------------------- |
| `GET /health` | nein  | `ok`, wenn die Datenbank erreichbar ist, sonst `degraded` (503) |
| `GET /me`     | ja    | Identität des angemeldeten Benutzers aus dem Zugriffstoken      |

Die vollständige Beschreibung steht im [Vertrag](../../packages/contracts/openapi.yaml).

## Aufbau

| Datei           | Inhalt                                                 |
| --------------- | ------------------------------------------------------ |
| `src/main.ts`   | Start: Konfiguration, Migrationen, Server              |
| `src/app.ts`    | Routen, Login-Prüfung für jede nicht öffentliche Route |
| `src/auth.ts`   | Prüfung der Keycloak-Tokens                            |
| `src/config.ts` | Umgebungsvariablen, geprüft beim Start                 |
| `src/db/`       | Datenbankzugang, Tabellentypen, Migrationen            |
| `test/`         | Tests mit eingebettetem PostgreSQL und Vertragsprüfung |

## Neuer Endpunkt

1. Endpunkt im Vertrag `packages/contracts/openapi.yaml` beschreiben.
2. `pnpm contracts:generate` erzeugt die Typen.
3. Route in `src/app.ts` (oder einem eigenen Modul) umsetzen. Ohne `config: { public: true }` verlangt sie ein Login.
4. Tests schreiben, jede Antwort mit `expectMatchesContract` gegen den Vertrag prüfen.
5. Neue Tabellen nur über eine neue Migration in `src/db/migrations/`, eingetragen in `src/db/migrate.ts`.

## Befehle

```sh
pnpm --filter @kanalcrm/api test       # Tests mit eingebettetem PostgreSQL
pnpm --filter @kanalcrm/api typecheck  # Typprüfung
pnpm --filter @kanalcrm/api build      # Build nach dist/
```

## Umgebungsvariablen

| Variable                                       | Pflicht | Bedeutung                                                          |
| ---------------------------------------------- | ------- | ------------------------------------------------------------------ |
| `CRM_HOST`                                     | ja      | Hostname des CRM; daraus folgt der erwartete Aussteller der Tokens |
| `PGHOST`, `PGDATABASE`, `PGUSER`, `PGPASSWORD` | ja      | Zugang zur Datenbank                                               |
| `PGPORT`                                       | nein    | Standard 5432                                                      |
| `OIDC_JWKS_URL`                                | ja      | Signaturschlüssel von Keycloak, im Stack direkt im privaten Netz   |
| `OIDC_ISSUER`                                  | nein    | Standard `https://<CRM_HOST>/auth/realms/kanalcrm`                 |
| `OIDC_AUDIENCE`                                | nein    | Standard `crm-api`                                                 |
| `PORT`, `HOST`, `LOG_LEVEL`                    | nein    | Standard 3000, 0.0.0.0, info                                       |
