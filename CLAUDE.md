# Regeln für AI-Agents im KanalMax CRM

Dieses Repo enthält das selbst gehostete CRM von KanalMax, einer Kanal- und Rohrreinigung in Moosbrunn (Österreich): Weboberfläche fürs Büro, native iOS-App für Techniker, Rechnungen und Schadensberichte. Der Code wird von AI-Agents geschrieben, über automatische Prüfungen abgenommen und vom Agent selbst gemergt.

Lies vor jeder Aufgabe:

- [docs/konzept.md](docs/konzept.md): fachliches Konzept, Entscheidungen, offene Punkte
- [docs/adr/](docs/adr/): Architekturentscheidungen
- [docs/glossar.md](docs/glossar.md): Fachbegriffe und ihre Namen im Code

## Rollen

- **Product Owner:** Max Pinter. Er legt Ziele und Prioritäten fest und beantwortet fachliche Fragen. Er prüft und genehmigt keine Pull Requests.
- **Coding Agent:** hält Vorgaben als Issues fest, setzt sie um, öffnet Pull Requests und merged sie selbst, sobald alle Prüfungen grün sind. Er liefert fertige Ergebnisse: Container-Images in der Registry und App-Builds in App Store Connect, sodass der Product Owner nur das Hosting neu starten muss ([ADR 0009](docs/adr/0009-auslieferung.md)).

## Sprache

- **Code, Bezeichner, Datenbank, API-Pfade, Commit-Messages:** Englisch. Fachbegriffe werden nach [docs/glossar.md](docs/glossar.md) übersetzt, nie frei erfunden. Fehlt ein Begriff, kommt er im selben PR ins Glossar.
- **Oberfläche, PDFs, E-Mails:** Deutsch (Österreich). Datum `13.12.2026`, Betrag `1.234,50 €`, österreichische Begriffe wie „Jänner“, „Polizze“, „Top“.
- **Doku, Architekturentscheidungen, Issues, PR-Beschreibungen:** Deutsch.

## Struktur

| Pfad                 | Inhalt                                                      |
| -------------------- | ----------------------------------------------------------- |
| `apps/api`           | API und Worker (TypeScript)                                 |
| `apps/web`           | Weboberfläche für Büro und Admin-Portal (TypeScript, React) |
| `apps/ios`           | Techniker-App (Swift, SwiftUI)                              |
| `packages/contracts` | OpenAPI-Vertrag, Quelle für TypeScript-Typen und Swift-Code |
| `infra`              | Docker Compose, Gateway- und Betriebskonfiguration          |
| `docs`               | Konzept, Glossar, Architekturentscheidungen                 |
| `.github`            | Prüfungen (CI), Vorlagen für Issues und PRs                 |

## Arbeitsweise

1. Jede Änderung gehört zu einem Issue mit Abnahmekriterien. Vorgaben des Product Owners aus dem Chat hält der Agent zuerst als Issue fest. Sind die Kriterien unklar, frag den Product Owner, statt zu raten.
2. Ein PR setzt ein Issue um, klein und in sich geschlossen. Branch-Namen: `feat/…`, `fix/…`, `docs/…`, `chore/…`.
3. Commit-Messages folgen Conventional Commits, z. B. `feat(api): add job creation endpoint`.
4. Die PR-Beschreibung folgt der Vorlage und geht jedes Abnahmekriterium einzeln durch.
5. Vor jedem Push muss `pnpm check` grün sein. Prüfungen werden nie abgeschaltet, übersprungen oder abgeschwächt.
6. Weil kein Mensch den Code prüft, sind die Tests die Abnahme: Jedes Abnahmekriterium bekommt einen automatischen Test, wo das technisch möglich ist. Wo nicht, steht in der PR-Beschreibung, wie es geprüft wurde.
7. Der Agent merged den PR selbst (Squash), aber nur, wenn alle Prüfungen der CI auf dem letzten Commit grün sind. Direkt auf `main` wird nie gepusht. Kein Branch-Schutz erzwingt das, nur diese Regel ([ADR 0010](docs/adr/0010-oeffentliches-repo.md)).
8. Eine neue Architekturentscheidung bekommt eine neue Datei in `docs/adr/`. Angenommene Entscheidungen werden nicht umgeschrieben, sondern durch eine neue ersetzt.
9. Weicht eine Änderung vom Konzept ab, gehört die Konzeptänderung in denselben PR und wird in der Beschreibung hervorgehoben.
10. `docs/konzept.md` ist die maßgebliche Fassung des Konzepts. Jede Änderung daran wird ins Claude Doc „KanalMax CRM – Konzept“ gespiegelt, damit der Product Owner mitlesen kann. Fehlt dem Agent dafür das Werkzeug, steht das in der PR-Beschreibung.
11. Neue Abhängigkeiten nur mit Begründung im PR. Verbreitete, aktiv gepflegte Pakete haben Vorrang.
12. Annahmen, die du treffen musstest, stehen in der PR-Beschreibung.

## Niemals

- Geheimnisse ins Repo: Passwörter, Tokens, private Schlüssel, Zertifikate, `.env`-Dateien. Erlaubt ist nur `.env.example` mit Platzhaltern. Geheimnisse für die CI liegen in den GitHub-Secrets.
- Echte Kundendaten, Fotos oder Rechnungen ins Repo, auch nicht als Testdaten. Testdaten sind erfunden.
- Produktive Hostnamen, IP-Adressen oder VPN-Konfigurationen mit echten Werten ins Repo.
- Einen Dienst aus dem Internet erreichbar machen (offener Port, Webhook, Tunnel), solange keine Architekturentscheidung das erlaubt.
- Personenbezogene Daten in Logs, Push-Nachrichten oder Fehlermeldungen an externe Dienste.
- Echte Namen, Adressen, Telefonnummern oder E-Mail-Adressen von Kunden in Issues, Pull Requests, Commits oder Branch-Namen. Das Repo ist öffentlich.
- Eine Lizenzdatei hinzufügen: Der Code ist proprietär.

## Fachliche Regeln

Diese Regeln gelten immer. Tests sichern sie ab.

1. Eine Rechnung ist ab ihrer Rechnungsnummer unveränderlich, auch vor dem Versand. Korrekturen laufen nur über Storno und neue Rechnung.
2. Rechnungsnummern vergibt nur der Server, fortlaufend und lückenlos pro Rechtsträger, innerhalb einer Datenbanktransaktion.
3. Originale von Fotos und Videos werden nie verändert. Die Prüfsumme (SHA-256) entsteht beim Erfassen, der Server prüft sie beim Upload und setzt einen eigenen Zeitstempel. Markierungen sind eine eigene Ebene.
4. Unterschriebene Dokumente sind unveränderlich. Eine Änderung erzeugt eine neue Version.
5. Auftraggeber, Rechnungsempfänger, Leistungsort, Ansprechpartner vor Ort und Kostenträger sind getrennte Felder am Auftrag.
6. Adressen und Konditionen werden zum Ausstellungszeitpunkt in den Beleg kopiert.
7. Umsatzsteuer-Status, Nummernkreise und Bankdaten hängen am Rechtsträger, jeweils mit Gültigkeitszeitraum. Kein Code nimmt fest an, dass KanalMax Kleinunternehmer oder Einzelunternehmen ist.
8. Geldbeträge sind ganze Cent (Integer), nie Gleitkommazahlen. Rundungen sind ausdrücklich programmiert und getestet.
9. Zeitpunkte werden in UTC gespeichert. Angezeigt und berechnet (Zuschläge, Feiertage) wird in `Europe/Vienna`.
10. Berechtigungen prüft immer der Server. Weboberfläche und App blenden nur aus.
11. Jede Änderung an Aufträgen, Rechnungen und Dokumenten landet im Audit-Log mit Person, Zeitpunkt und Inhalt.
12. Push-Nachrichten enthalten keine Kunden- oder Auftragsdaten. Die App lädt Details über das VPN nach.

## Prüfungen

- `pnpm check`: Formatierung (Prettier), OpenAPI-Vertrag (Redocly), aktuelle Typen aus dem Vertrag, Typprüfung aller Pakete
- `pnpm test`: Tests aller Apps; die API testet mit einem eingebetteten PostgreSQL, ohne Docker
- CI zusätzlich: Suche nach Geheimnissen (Gitleaks), der ganze Server-Stack mit echten Containern (`infra/tests/stack-test.sh`) und ein Browser-Test der Anmeldung mit Playwright (`infra/tests/browser-test.sh`)
- Mit jeder neuen App kommen deren Typprüfung und Tests in `pnpm check`, `pnpm test` und in die CI.
- Neue API-Endpunkte: erst Vertrag mit Rollen in `x-roles`, dann `pnpm contracts:generate`, dann Umsetzung mit Vertragstest ([ADR 0012](docs/adr/0012-api-fastify-kysely.md), [ADR 0014](docs/adr/0014-rollen-im-crm.md)).
