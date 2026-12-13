# Infrastruktur

Alles, was auf der App-VM läuft: Docker Compose, Reverse Proxy, Datenbank, Login-Dienst und das Skript für Neustart und Update. Die CI startet denselben Stack bei jedem Pull Request und prüft ihn mit [`tests/stack-test.sh`](tests/stack-test.sh) und einem Browser-Test der Anmeldung ([`tests/browser-test.sh`](tests/browser-test.sh)).

## Dienste

| Dienst     | Image                                      | Aufgabe                                                                           | Von außen erreichbar |
| ---------- | ------------------------------------------ | --------------------------------------------------------------------------------- | -------------------- |
| `proxy`    | `caddy:2.11`                               | HTTPS mit interner Zertifizierungsstelle, leitet `/auth/`, `/api/` und `/` weiter | Port 443             |
| `postgres` | `postgres:18`                              | Datenbanken `crm` und `keycloak`, Sortierung de-AT                                | nein                 |
| `keycloak` | `ghcr.io/pmaxai/kanalcrm-keycloak` (eigen) | Login-Dienst, Realm `kanalcrm` mit Zwei-Faktor-Pflicht                            | nur über `proxy`     |
| `api`      | `ghcr.io/pmaxai/kanalcrm-api` (eigen)      | API des CRM unter `/api`, migriert die Datenbank beim Start                       | nur über `proxy`     |
| `web`      | `ghcr.io/pmaxai/kanalcrm-web` (eigen)      | Weboberfläche unter `/`, statische Dateien mit Content-Security-Policy            | nur über `proxy`     |

## Erstinstallation auf der App-VM

Voraussetzungen: Docker mit Compose-Plugin, git, und die VM ist über das VPN erreichbar.

1. Repo holen: `git clone https://github.com/pmaxai/kanalcrm.git /opt/kanalcrm`
2. Werte setzen: `cd /opt/kanalcrm/infra`, `cp .env.example .env`, `chmod 600 .env`, dann jeden Wert in `.env` ausfüllen. Passwörter z. B. mit `openssl rand -base64 32`.
3. Starten: `./neustart.sh`
4. Stammzertifikat verteilen: `docker compose cp proxy:/data/caddy/pki/authorities/local/root.crt kanalcrm-root.crt`. Die Datei kommt als Zertifikat-Profil in Mosyle und auf die Büro-PCs. Sie bleibt gleich, solange das Volume `caddy-data` erhalten bleibt.
5. Keycloak einrichten: `https://<CRM_HOST>/auth/admin` mit dem Admin aus `.env` öffnen, im Realm `master` einen dauerhaften Admin anlegen und den ersten Admin löschen. Mitarbeiter im Realm `kanalcrm` anlegen; beim ersten Login richten sie die Zwei-Faktor-App ein.
6. Erster Admin im CRM: Den eigenen Benutzernamen aus dem Realm `kanalcrm` in `.env` bei `CRM_INITIAL_ADMINS` eintragen und `./neustart.sh` ausführen. Bei der ersten Anmeldung unter `https://<CRM_HOST>/` bekommt dieses Konto die Rolle Admin, solange es noch keinen Admin gibt. Alle weiteren Rollen vergibt der Admin im Admin-Portal unter „Benutzer“.

## Neustart und Update

```sh
/opt/kanalcrm/infra/neustart.sh
```

Das Skript holt die aktuelle Konfiguration aus dem Repo, lädt die neuesten Images, startet alles neu und wartet, bis jeder Dienst gesund ist.

## Zurückrollen

In `.env` `CRM_VERSION` auf den Commit-Hash der gewünschten Version setzen und `./neustart.sh` ausführen. Leer heißt `latest`. Jedes eigene Image trägt den Commit als Tag, siehe [ADR 0009](../docs/adr/0009-auslieferung.md).

## Eigene Images

Jedes Verzeichnis unter `images/` und jede App unter `apps/` mit einem `Dockerfile` ist ein eigenes Image. Nach jedem Merge auf `main` mit grüner CI baut die CI es neu und legt es als `ghcr.io/pmaxai/kanalcrm-<name>` mit den Tags `<commit>` und `latest` ab. Ist ein Paket in der Registry privat, braucht die VM einmalig `docker login ghcr.io` mit einem Token, das nur Pakete lesen darf.

## Datensicherung

Die VM wird als Snapshot gesichert, die Datenbank zusätzlich vom Team mit Restic ([ADR 0003](../docs/adr/0003-betrieb-exoscale-docker-compose.md)). Wichtig sind zwei Volumes:

- `postgres-data`: alle Daten. Für Restic eignet sich ein Dump: `docker compose exec -T postgres pg_dumpall -U postgres`.
- `caddy-data`: die interne Zertifizierungsstelle. Geht sie verloren, muss ein neues Stammzertifikat an alle Geräte.

## Regeln

- Keine Geheimnisse, keine echten Hostnamen, IP-Adressen oder Zertifikate im Repo. Werte stehen in `.env` auf dem Server, die nie eingecheckt wird.
- Kein Dienst bekommt einen öffentlich erreichbaren Port außer dem VPN-Gateway, siehe [ADR 0004](../docs/adr/0004-nur-vpn-oeffentlich.md). Auf der App-VM veröffentlicht nur `proxy` Port 443, und die VM hat keine öffentliche Adresse.
- Test- und Produktionsumgebung sind getrennt, siehe [ADR 0003](../docs/adr/0003-betrieb-exoscale-docker-compose.md).
