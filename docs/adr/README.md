# Architekturentscheidungen

Jede grundlegende technische Entscheidung steht hier als eigene Datei. Sie wird nicht nachträglich umgeschrieben: Ändert sich eine Entscheidung, kommt eine neue Datei dazu, und die alte bekommt den Status „ersetzt durch …“.

Neue Entscheidungen beginnen als Kopie von [0000-vorlage.md](0000-vorlage.md) mit der nächsten freien Nummer.

| Nr.                                                  | Entscheidung                                           | Status                                   |
| ---------------------------------------------------- | ------------------------------------------------------ | ---------------------------------------- |
| [0001](0001-architekturentscheidungen-festhalten.md) | Architekturentscheidungen im Repo festhalten           | Angenommen                               |
| [0002](0002-monorepo-typescript-swift.md)            | Ein Repo mit TypeScript und nativer iOS-App            | Angenommen                               |
| [0003](0003-betrieb-exoscale-docker-compose.md)      | Betrieb auf Exoscale mit Docker Compose                | Angenommen, teilweise ersetzt durch 0022 |
| [0004](0004-nur-vpn-oeffentlich.md)                  | Nur der VPN-Zugang ist aus dem Internet erreichbar     | Angenommen                               |
| [0005](0005-eigener-login-dienst.md)                 | Eigener Login-Dienst mit OpenID Connect                | Angenommen                               |
| [0006](0006-sprache.md)                              | Englisch im Code, Deutsch in Oberfläche und Doku       | Angenommen                               |
| [0007](0007-belege-unveraenderlich.md)               | Belege und Beweise sind unveränderlich                 | Angenommen                               |
| [0008](0008-abnahme-durch-pruefungen.md)             | Abnahme durch Prüfungen, der Agent merged selbst       | Angenommen, teilweise ersetzt durch 0010 |
| [0009](0009-auslieferung.md)                         | Auslieferung als Container-Images und App-Builds       | Angenommen                               |
| [0010](0010-oeffentliches-repo.md)                   | Öffentliches Repo ohne Branch-Schutz                   | Angenommen                               |
| [0011](0011-basisdienste.md)                         | Basisdienste Keycloak, Caddy und PostgreSQL 18         | Angenommen                               |
| [0012](0012-api-fastify-kysely.md)                   | API mit Fastify, Kysely und Vertragstests              | Angenommen                               |
| [0013](0013-weboberflaeche-react-vite.md)            | Weboberfläche mit React, Vite und Anmeldung            | Angenommen                               |
| [0014](0014-rollen-im-crm.md)                        | Rollen im CRM, Rechte im Vertrag                       | Angenommen                               |
| [0015](0015-mailversand-worker.md)                   | Mailversand über Microsoft Graph aus einem Worker      | Angenommen                               |
| [0016](0016-techniker-app-projekt-und-signatur.md)   | Techniker-App: Projekt, Netzwerk-Code und Signatur     | Angenommen, teilweise ersetzt durch 0018 |
| [0017](0017-anmeldung-techniker-app.md)              | Anmeldung der Techniker-App                            | Angenommen                               |
| [0018](0018-app-vertraegt-neue-felder.md)            | Die Techniker-App verträgt neue Felder in Antworten    | Angenommen                               |
| [0019](0019-app-rechnet-preise.md)                   | Die Techniker-App rechnet Preise ohne Netz             | Angenommen                               |
| [0020](0020-koordinaten-adressregister.md)           | Koordinaten der Objekte aus dem Adressregister des BEV | Angenommen                               |
| [0021](0021-routendienst-osrm.md)                    | Routendienst mit OSRM und OpenStreetMap-Daten          | Angenommen                               |
| [0022](0022-schadensbericht-pdf-a.md)                | Schadensbericht als PDF/A aus der API                  | Angenommen                               |
| [0023](0023-markierungen-als-vektoren.md)            | Markierungen als Vektoren statt PencilKit              | Angenommen                               |
| [0024](0024-unterschriebene-dokumente-vom-iphone.md) | Unterschriebene Dokumente als PDF vom iPhone           | Angenommen                               |
| [0025](0025-videos-mit-tickets.md)                   | Videos mit Tickets hochladen und abspielen             | Angenommen                               |
| [0026](0026-freigabelinks-im-objektspeicher.md)      | Freigabelinks über den Objektspeicher von Exoscale     | Angenommen                               |
| [0027](0027-funk-mit-livekit-und-push-to-talk.md)    | Funk mit LiveKit und Apples Push-to-Talk               | Angenommen, teilweise ersetzt durch 0028 |
| [0028](0028-funkschluessel-gesperrte-iphones.md)     | Schlüssel für den Funk auf gesperrten iPhones          | Angenommen                               |
| [0029](0029-funk-team-und-einzelkanaele.md)          | Team- und Einzelkanäle im Funk                         | Angenommen                               |
