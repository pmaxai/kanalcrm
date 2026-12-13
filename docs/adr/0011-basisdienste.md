# 0011: Basisdienste Keycloak, Caddy und PostgreSQL 18

- **Status:** Angenommen
- **Datum:** 13.12.2026

## Kontext

[ADR 0005](0005-eigener-login-dienst.md) lässt offen, ob Keycloak oder Zitadel der Login-Dienst wird. Für das erste Server-Grundgerüst braucht es außerdem einen Reverse Proxy mit HTTPS ohne öffentliche Adresse und eine Datenbank, die deutsche Namen richtig sortiert.

## Entscheidung

- **Login-Dienst: Keycloak.** Er ist ausgereift, weit verbreitet und gut dokumentiert, was auch den AI-Agents hilft. Er läuft als eigenes, optimiertes Image (`infra/images/keycloak`) mit dem Realm `kanalcrm`:
  - Sprache Deutsch, keine Selbstregistrierung, Schutz gegen Passwort-Raten, Passwörter mit mindestens 12 Zeichen.
  - Zwei-Faktor-Anmeldung: Jeder neue Benutzer muss beim ersten Login eine Authenticator-App einrichten.
  - Client `crm-web` für die Weboberfläche mit PKCE. Der Client für die App kommt mit der App dazu.
  - Keycloak liegt hinter dem Reverse Proxy unter `/auth`.
- **Reverse Proxy: Caddy** mit interner Zertifizierungsstelle. Zertifikate aus dem Internet scheiden aus, weil die VM nicht öffentlich erreichbar ist. Das Stammzertifikat wird über Mosyle und auf die Büro-PCs verteilt.
- **Datenbank: PostgreSQL 18** mit ICU-Sortierung `de-AT`. Keycloak und CRM haben je eine eigene Datenbank mit eigenem Benutzer. PostgreSQL 19 ist gerade erst als Version 19.0 erschienen; der Umstieg folgt nach den ersten Fehlerbehebungen.

## Folgen

- Keycloak braucht mehr Arbeitsspeicher als Zitadel. Das ist bei der Größe der App-VM einzuplanen.
- Jedes Gerät, das das CRM nutzt, muss das Stammzertifikat von Caddy vertrauen. Geht das Volume `caddy-data` verloren, muss ein neues Stammzertifikat verteilt werden.
- Die Einstellungen des Realms stehen im Repo und werden beim ersten Start importiert. Später im Admin-Bereich geänderte Einstellungen überschreibt ein Neustart nicht.
