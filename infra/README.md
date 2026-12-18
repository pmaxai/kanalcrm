# Infrastruktur

Alles, was auf der App-VM läuft: Docker Compose, Reverse Proxy, Datenbank, Login-Dienst und das Skript für Neustart und Update. Die CI startet denselben Stack bei jedem Pull Request und prüft ihn mit [`tests/stack-test.sh`](tests/stack-test.sh) und einem Browser-Test der Anmeldung ([`tests/browser-test.sh`](tests/browser-test.sh)).

## Dienste

| Dienst             | Image                                              | Aufgabe                                                                           | Von außen erreichbar |
| ------------------ | -------------------------------------------------- | --------------------------------------------------------------------------------- | -------------------- |
| `proxy`            | `caddy:2.11`                                       | HTTPS mit interner Zertifizierungsstelle, leitet `/auth/`, `/api/` und `/` weiter | Port 443             |
| `postgres`         | `postgres:18`                                      | Datenbanken `crm` und `keycloak`, Sortierung de-AT                                | nein                 |
| `keycloak`         | `ghcr.io/pmaxai/kanalcrm-keycloak` (eigen)         | Login-Dienst, Realm `kanalcrm` mit Zwei-Faktor-Pflicht                            | nur über `proxy`     |
| `api`              | `ghcr.io/pmaxai/kanalcrm-api` (eigen)              | API des CRM unter `/api`, migriert die Datenbank beim Start                       | nur über `proxy`     |
| `worker`           | `ghcr.io/pmaxai/kanalcrm-api` (eigen)              | E-Mails über Microsoft 365, Adressregister, Kilometer der Einsätze; nur ausgehend | nein                 |
| `address-register` | `ghcr.io/pmaxai/kanalcrm-address-register` (eigen) | Legt das Adressregister des BEV für den Worker ins Volume                         | nein                 |
| `routing`          | `ghcr.io/pmaxai/kanalcrm-routing` (eigen)          | Routendienst (OSRM) mit OpenStreetMap-Karte von Österreich, für API und Worker    | nein                 |
| `web`              | `ghcr.io/pmaxai/kanalcrm-web` (eigen)              | Weboberfläche unter `/`, statische Dateien mit Content-Security-Policy            | nur über `proxy`     |

## Erstinstallation auf der App-VM

Voraussetzungen: Docker mit Compose-Plugin, git, und die VM ist über das VPN erreichbar.

1. Repo holen: `git clone https://github.com/pmaxai/kanalcrm.git /opt/kanalcrm`
2. Werte setzen: `cd /opt/kanalcrm/infra`, `cp .env.example .env`, `chmod 600 .env`, dann jeden Wert in `.env` ausfüllen. Passwörter z. B. mit `openssl rand -base64 32`.
3. Starten: `./neustart.sh`
4. Stammzertifikat verteilen: `docker compose cp proxy:/data/caddy/pki/authorities/local/root.crt kanalcrm-root.crt`. Die Datei kommt als Zertifikat-Profil in Mosyle und auf die Büro-PCs. Sie bleibt gleich, solange das Volume `caddy-data` erhalten bleibt.
5. Keycloak einrichten: `https://<CRM_HOST>/auth/admin` mit dem Admin aus `.env` öffnen, im Realm `master` einen dauerhaften Admin anlegen und den ersten Admin löschen. Mitarbeiter im Realm `kanalcrm` anlegen; beim ersten Login richten sie die Zwei-Faktor-App ein.
6. Erster Admin im CRM: Den eigenen Benutzernamen aus dem Realm `kanalcrm` in `.env` bei `CRM_INITIAL_ADMINS` eintragen und `./neustart.sh` ausführen. Bei der ersten Anmeldung unter `https://<CRM_HOST>/` bekommt dieses Konto die Rolle Admin, solange es noch keinen Admin gibt. Alle weiteren Rollen vergibt der Admin im Admin-Portal unter „Benutzer“.
7. Techniker-App in Mosyle: als App-Konfiguration den Schlüssel `crmHost` mit dem Wert von `CRM_HOST` hinterlegen, siehe [`apps/ios/README.md`](../apps/ios/README.md#verbindung-zum-crm).

Keycloak liest den Realm aus [`images/keycloak/realm-kanalcrm.json`](images/keycloak/realm-kanalcrm.json) nur beim ersten Start. Kommt dort ein Client dazu, etwa `crm-app` für die Techniker-App ([ADR 0017](../docs/adr/0017-anmeldung-techniker-app.md)), übernimmt ihn eine bestehende Installation nicht von selbst: In der Admin-Konsole im Realm `kanalcrm` unter „Clients“ → „Import client“ den Abschnitt des Clients aus dieser Datei einfügen.

## Mailversand einrichten

Das CRM sendet Rechnungen aus dem Büro-Postfach über Microsoft 365 ([ADR 0015](../docs/adr/0015-mailversand-worker.md)). Dafür braucht es eine App-Registrierung, die nur aus diesem einen Postfach senden darf. Solange `MAIL_SENDER` leer ist, verschickt das CRM nichts, und die Rechnungskarte sagt das.

Im [Microsoft Entra Admin Center](https://entra.microsoft.com) mit einem Konto, das Anwendungen registrieren darf:

1. „App-Registrierungen“ → „Neue Registrierung“: Name z. B. `KanalMax CRM Mailversand`, nur Konten in diesem Verzeichnis, keine Umleitungs-URI.
2. Auf der Übersicht der App die **Verzeichnis-ID (Mandant)** nach `MAIL_TENANT_ID` und die **Anwendungs-ID (Client)** nach `MAIL_CLIENT_ID` in `.env` übernehmen.
3. „Zertifikate & Geheimnisse“ → „Neuer geheimer Clientschlüssel“, Ablauf 12 Monate. Den **Wert** sofort nach `MAIL_CLIENT_SECRET` übernehmen; er wird nur einmal angezeigt. Ablaufdatum in den Kalender eintragen.
4. Unter „API-Berechtigungen“ **nichts** hinzufügen. Eine dort erteilte Berechtigung `Mail.Send` gälte für alle Postfächer des Unternehmens.
5. „Unternehmensanwendungen“ → die App öffnen und dort **Anwendungs-ID** und **Objekt-ID** notieren. Die Objekt-ID unterscheidet sich von der in den App-Registrierungen.

In der Exchange Online PowerShell mit einem Exchange-Administrator (`Connect-ExchangeOnline`), Platzhalter ersetzen:

```powershell
New-ServicePrincipal -AppId <Anwendungs-ID> -ObjectId <Objekt-ID aus Unternehmensanwendungen> -DisplayName "KanalMax CRM Mailversand"
New-ManagementScope -Name "KanalMax CRM Büro-Postfach" -RecipientRestrictionFilter "PrimarySmtpAddress -eq '<büro-postfach>'"
New-ManagementRoleAssignment -App <Anwendungs-ID> -Role "Application Mail.Send" -CustomResourceScope "KanalMax CRM Büro-Postfach"
Test-ServicePrincipalAuthorization -Identity <Anwendungs-ID> -Resource <büro-postfach>
Test-ServicePrincipalAuthorization -Identity <Anwendungs-ID> -Resource <ein-anderes-postfach>
```

Der erste Test muss `InScope` `True` zeigen, der zweite `False`. Microsoft übernimmt die Berechtigung nach 30 Minuten bis 2 Stunden.

Zum Schluss in `.env` `MAIL_SENDER` auf das Büro-Postfach setzen und `./neustart.sh` ausführen. Die erste Rechnung danach zeigt auf ihrer Karte „Gesendet an …“, und die E-Mail liegt in „Gesendete Elemente“ des Büro-Postfachs. Steht dort „Fehlgeschlagen“ oder „nächster Versuch“, nennt die Karte Status und Fehlercode von Microsoft, z. B. `403 ErrorAccessDenied` bei fehlender Berechtigung.

Ausgehend braucht der Worker nur `login.microsoftonline.com` und `graph.microsoft.com` über HTTPS. Eingehend braucht der Mailversand nichts.

## Freigabelinks einrichten

Mit einem Freigabelink sehen Kunde oder Versicherung ausgewählte Videos eines Einsatzes, ohne Zugang zum CRM ([ADR 0026](../docs/adr/0026-freigabelinks-im-objektspeicher.md)). Der Worker kopiert die Videos dafür in einen Bucket im Objektspeicher von Exoscale (SOS) und löscht sie nach Ablauf oder Widerruf. Solange `SHARE_BUCKET_URL` leer ist, gibt es keine Freigabelinks; alles andere läuft weiter.

Im [Exoscale-Portal](https://portal.exoscale.com):

1. „Storage“ → neuen Bucket in der Zone `at-vie-1` anlegen, z. B. `kanalmax-freigaben`. Der Bucket bleibt privat; nur die einzelnen Objekte eines Links sind öffentlich lesbar. ACLs auf Objekten müssen erlaubt bleiben (Objekt-Eigentümerschaft nicht „Bucket owner enforced“).
2. „IAM“ → „Roles“ → neue Rolle `kanalmax-freigaben` mit Standard „deny“ und für den Dienst `sos` einer Regel „allow“ mit dem Ausdruck `parameters.bucket == 'kanalmax-freigaben' && operation in ['put-object', 'delete-object']`. Sonst darf die Rolle nichts.
3. „IAM“ → „Keys“ → neuen Schlüssel mit dieser Rolle anlegen. Key nach `SHARE_ACCESS_KEY`, Secret nach `SHARE_SECRET_KEY` in `.env`; das Secret wird nur einmal angezeigt.
4. In `.env` `SHARE_BUCKET_URL=https://sos-at-vie-1.exo.io/kanalmax-freigaben` setzen und `./neustart.sh` ausführen.

Ausgehend braucht der Worker `sos-at-vie-1.exo.io` über HTTPS; das Gateway muss das durchlassen. Eingehend braucht es nichts: Das CRM bleibt nur über das VPN erreichbar.

Zum Prüfen an einem Einsatz mit Video einen Link erzeugen. Nach höchstens einer Runde des Workers steht „Link geht“ an der Auftragskarte, und die Seite öffnet sich auch ohne VPN. Steht dort „Kopieren fehlgeschlagen“, nennt das Log des Workers (`docker compose logs worker`) den Fehler, z. B. `AccessDenied`; dann zuerst Rolle und Bucket prüfen. Nach „Widerrufen“ geht der Link nach einer Runde nicht mehr.

## Funk einrichten

Der Funk läuft über einen eigenen Medienserver (LiveKit) im privaten Netz; iPhones weckt Apples Push-to-Talk ([ADR 0027](../docs/adr/0027-funk-mit-livekit-und-push-to-talk.md)). Solange er nicht eingerichtet ist, gibt es keinen Funk; alles andere läuft weiter.

1. In `.env` `COMPOSE_PROFILES=funk` setzen, `RADIO_API_KEY` frei wählen (z. B. `kanalcrm`) und `RADIO_API_SECRET` mit `openssl rand -hex 24` erzeugen.
2. `RADIO_NODE_IP` auf die private Adresse der App-VM setzen, dieselbe wie `CRM_BIND_ADDRESS`. An diese Adresse schicken Geräte über das VPN die Sprache.
3. In der Exoscale-Sicherheitsgruppe der App-VM aus dem VPN-Netz `7881/TCP` und `7882/UDP` erlauben, aus dem Internet nichts.
4. Für Apples Push-to-Talk im [Apple-Developer-Konto](https://developer.apple.com/account) unter „Keys“ einen Schlüssel mit „Apple Push Notifications service (APNs)“ anlegen. Dazu die Datei `AuthKey_<id>.p8` laden (geht nur einmal) und die Key-ID notieren. Die Team-ID steht unter „Membership“. In `.env`: `APNS_KEY_ID`, `APNS_TEAM_ID` und `APNS_PRIVATE_KEY` mit dem Ergebnis von `base64 -w0 AuthKey_<id>.p8`. Für die Fähigkeit „Push to Talk“ muss der Kontoinhaber die aktuelle Programmvereinbarung angenommen haben.
5. `./neustart.sh` ausführen.

Zum Prüfen meldet sich eine Disponentin an: Über jeder Seite steht die Funk-Leiste mit „Funk verbinden“. Bleibt es bei „Der Funk ließ sich nicht verbinden“, nennt `docker compose logs livekit` den Grund; meist fehlt die Freigabe in der Sicherheitsgruppe oder `RADIO_NODE_IP` stimmt nicht. Ausgehend braucht die API `api.push.apple.com` über HTTPS; das Gateway muss das durchlassen. Steht in der Leiste „iPhones werden noch nicht geweckt“, fehlt der APNs-Schlüssel. Am iPhone schaltet ein Techniker im Reiter „Funk“ den Funk ein; danach steht er in der Funk-Leiste unter „Erreichbar über das iPhone“, und ein Funkspruch aus dem Browser weckt das gesperrte iPhone. Dafür muss das VPN am iPhone sich bei Bedarf selbst verbinden.

## Neustart und Update

```sh
/opt/kanalcrm/infra/neustart.sh
```

Das Skript holt die aktuelle Konfiguration aus dem Repo, lädt die neuesten Images, startet alles neu und wartet, bis jeder Dienst gesund ist.

## Zurückrollen

In `.env` `CRM_VERSION` auf den Commit-Hash der gewünschten Version setzen und `./neustart.sh` ausführen. Leer heißt `latest`. Jedes eigene Image trägt den Commit als Tag, siehe [ADR 0009](../docs/adr/0009-auslieferung.md).

## Eigene Images

Jedes Verzeichnis unter `images/` und jede App unter `apps/` mit einem `Dockerfile` ist ein eigenes Image. Nach jedem Merge auf `main` mit grüner CI baut die CI es neu und legt es als `ghcr.io/pmaxai/kanalcrm-<name>` mit den Tags `<commit>` und `latest` ab. Ist ein Paket in der Registry privat, braucht die VM einmalig `docker login ghcr.io` mit einem Token, das nur Pakete lesen darf.

## Adressregister

Die Koordinaten der Objekte kommen aus dem Adressregister des BEV ([ADR 0020](../docs/adr/0020-koordinaten-adressregister.md)). Das Image `address-register` bringt die Daten des Stichtags `RELEASE` aus seinem Dockerfile mit; die CI lädt sie beim Bauen vom BEV. Beim Start legt der Dienst sie ins Volume `address-register`, der Worker lädt sie in die Datenbank (einige Minuten) und sucht danach alle Objekte neu. Bis dahin zeigen Objekte „Wird gesucht“.

Neuer Stichtag (1. April und 1. Oktober, etwa zwei Wochen später beim BEV): In einem PR `RELEASE` in `images/address-register/Dockerfile` ändern, danach den Stack neu starten.

## Routendienst

Die Kilometer vom Startpunkt zum Objekt rechnet OSRM im Dienst `routing` ([ADR 0021](../docs/adr/0021-routendienst-osrm.md)). Das Image bringt die vorgerechnete Österreich-Karte vom Stand `EXTRACT` aus seinem Dockerfile mit; die CI lädt sie beim Bauen von Geofabrik. API und Worker erreichen den Dienst unter `ROUTING_URL` (`http://routing:5000`) und schicken nur Koordinaten. Ist er nicht erreichbar, rechnet der Worker später nach; die Eingabe von Hand geht immer.

Neuer Kartenstand: In einem PR `EXTRACT` in `images/routing/Dockerfile` auf einen Monatsersten setzen, danach den Stack neu starten. Die CI baut die Datenimages `routing` und `address-register` nur neu, wenn sich ihr Verzeichnis ändert. Den Österreich-Auszug hält sie im Cache von GitHub Actions, weil der Download von Geofabrik rund eine Viertelstunde dauert und Geofabrik die CI zeitweise abweist. In den Cache kommt er nur mit stimmender Prüfsumme; liegt er dort, baut das Image ohne Verbindung zu Geofabrik.

## Datensicherung

Die VM wird als Snapshot gesichert, die Datenbank zusätzlich vom Team mit Restic ([ADR 0003](../docs/adr/0003-betrieb-exoscale-docker-compose.md)). Wichtig sind drei Volumes:

- `postgres-data`: alle Daten. Für Restic eignet sich ein Dump: `docker compose exec -T postgres pg_dumpall -U postgres`.
- `media`: die Originale der Fotos, Belege für Schadensberichte. Restic sichert das Volume als Dateien; die Originale ändern sich nie, neue kommen dazu. Im Ordner `previews` liegen verkleinerte Fassungen für die PDFs; sie lassen sich jederzeit neu erzeugen. Im Ordner `documents` liegen die unterschriebenen Arbeitsberichte, wie sie vom iPhone kamen; auch sie ändern sich nie. Nur die API schreibt, der Worker liest für die Anhänge der Schadensberichte und Arbeitsberichte.
- `caddy-data`: die interne Zertifizierungsstelle. Geht sie verloren, muss ein neues Stammzertifikat an alle Geräte.

## Regeln

- Keine Geheimnisse, keine echten Hostnamen, IP-Adressen oder Zertifikate im Repo. Werte stehen in `.env` auf dem Server, die nie eingecheckt wird.
- Kein Dienst bekommt einen öffentlich erreichbaren Port außer dem VPN-Gateway, siehe [ADR 0004](../docs/adr/0004-nur-vpn-oeffentlich.md). Auf der App-VM veröffentlicht nur `proxy` Port 443, und die VM hat keine öffentliche Adresse.
- Test- und Produktionsumgebung sind getrennt, siehe [ADR 0003](../docs/adr/0003-betrieb-exoscale-docker-compose.md).
