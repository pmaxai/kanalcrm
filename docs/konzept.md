# KanalMax CRM – Konzept

Stand: 13.12.2026 · Product Owner: Max Pinter

> Diese Datei ist die maßgebliche Fassung des Konzepts. Änderungen laufen per Pull Request. Das Claude Doc „KanalMax CRM – Konzept“ ist eine Lesekopie, die der Coding Agent bei jeder Änderung mitzieht.

## Ziel und Grundsätze

KanalMax bekommt ab dem ersten Einsatz ein eigenes, selbst gehostetes CRM. Es bildet jeden Auftrag vom Anruf über den Einsatz bis zu Rechnung und Schadensbericht ab.

**Rahmen**

- Unternehmen: Kanal- und Rohrreinigung mit Sitz in Moosbrunn (Bezirk Bruck an der Leitha), Schwerpunkt Verstopfungen in Küche, Bad, WC und Garten ([kanalmax.at](https://kanalmax.at/)).
- Kunden: Privathaushalte, Unternehmen und Hausverwaltungen.
- Rechtsform: Einzelunternehmen als Kleinunternehmer, später GmbH.
- Erreichbarkeit: 24/7-Bereitschaft.
- Projekt: Der Gründer ist Product Owner und legt Ziele und Prioritäten fest. Ein Coding Agent setzt um, merged nach grünen Prüfungen selbst und liefert fertige Container-Images und App-Builds.

**Grundsätze**

1. Öffentlich erreichbar ist nur der VPN-Zugang. Backend und Datenbank hängen nicht im Internet.
2. Die Rollen am Auftrag sind getrennt: Auftraggeber, Rechnungsempfänger, Leistungsort, Ansprechpartner vor Ort und Kostenträger.
3. Der Rechtsträger ist ein eigenes Objekt. Der Umstieg auf die GmbH ist eine Einstellung, keine Datenmigration.
4. Die Dokumentation ist beweissicher: Originalfotos und -videos werden nie verändert.
5. Die Techniker-App funktioniert vollständig offline und synchronisiert später.
6. Rechnungen sind strukturierte Daten. Das PDF ist nur eine Darstellung davon.
7. Strenge Typen, automatische Tests und kleine PRs halten den von Agents gepflegten Code verlässlich. Die Tests sind die Abnahme.

**Nicht im Umfang:** Materialwirtschaft (keine Maschinenpauschalen, eigener Werkzeugbauer), Finanzbuchhaltung (bleibt beim Steuerberater), Zahlung vor Ort.

## Entscheidungen

Die Grundsatzentscheidungen für Geschäftsprozess, Technik und Betrieb sind getroffen. Neue Entscheidungen kommen als neue Zeile oben dazu.

| Datum      | Thema                   | Entscheidung                                                                                                                                                                                                                                                                                                                                                         | Begründung                                                                                                                           |
| ---------- | ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| 18.12.2026 | Funk: Team und Einzel   | Teamkanäle hängen an den Team-Vorlagen; die Disposition kann Teamkanäle öffnen, Einzelgespräche bleiben unter den zwei Beteiligten; Einzelgespräche zwischen Technikern und mit der Disposition; die Sprechtaste auf dem Sperrbildschirm antwortet dem letzten Sprecher                                                                                              | Einzelgespräche über ein Postfach je Person, in das andere nur sprechen (ADR 0029)                                                   |
| 18.12.2026 | Funk                    | Zuerst nur der Kanal „Zentrale“, Team- und Einzelkanäle danach; keine Aufzeichnung und kein Verlauf; Techniker schalten den Funk selbst ein und aus; Notruf mit Vorrang später als eigenes Issue                                                                                                                                                                     | LiveKit im privaten Netz, Apples Push-to-Talk (ADR 0027)                                                                             |
| 17.12.2026 | Freigabelinks           | Kopien ausgewählter Videos im Objektspeicher von Exoscale in Wien; Gültigkeit 7, 14 oder 30 Tage, 6 Monate oder 1 Jahr, Vorgabe im Admin-Portal; Disposition, Buchhaltung und Techniker erzeugen und schicken Links, Techniker nur an den Kunden; Abrufe werden nicht protokolliert                                                                                  | Das CRM bleibt nur über das VPN erreichbar (ADR 0026)                                                                                |
| 17.12.2026 | Videos                  | Videos der Kanalkamera sind wie Fotos vorher oder nachher; übernehmen bis zur Rechnung, auch nach dem Abschluss; bis 2 GB als MP4 oder MOV; Kunde und Versicherung bekommen sie über einen Freigabelink (#112)                                                                                                                                                       | Hochladen und Abspielen mit Tickets (ADR 0025)                                                                                       |
| 17.12.2026 | Auftrag und Abtretung   | Auftrag mit Preisinfo bei jedem Einsatz, Abtretungserklärung nur bei „Direktabwicklung gewünscht“ am Versicherungsfall; Pflicht für den Abschluss, sobald der Admin den Text freigegeben hat, Ausnahme mit Grund; Bestätigungen zum Ankreuzen                                                                                                                        | Texte liefert der Anwalt; kein Rechtsrat                                                                                             |
| 17.12.2026 | Arbeitsbericht          | Der Kunde unterschreibt Bericht, Zeiten und Positionen mit Preisen; Abschluss nur mit unterschriebenem Arbeitsbericht, ohne Kundenunterschrift nur mit Grund; Kopie mit der Rechnungsmail; das PDF entsteht auf dem iPhone ([ADR 0024](adr/0024-unterschriebene-dokumente-vom-iphone.md))                                                                            | Texte für Auftrag und Abtretung in #109                                                                                              |
| 17.12.2026 | Markierungen            | Nur der Techniker markiert, in der App und bis zum Abschluss des Einsatzes; im Schadensbericht Original und markierte Fassung nebeneinander, zählt als eines der 16 Fotos; eigenes Vektorformat statt PencilKit ([ADR 0023](adr/0023-markierungen-als-vektoren.md))                                                                                                  | Offline Markiertes kommt auch nach dem Abschluss an                                                                                  |
| 17.12.2026 | Schadensbericht         | Je Einsatz ein PDF/A, auch an der Sammelrechnung; nach Änderungen von Bericht, Fotos oder Versicherungsfall eine neue Fassung, die das Büro per Knopf sendet; an den Versicherer nur der Schadensbericht; bis zu 16 Fotos verkleinert, alle mit Zeit und Prüfsumme; kein PDF-Dienst, PDFs aus der API ([ADR 0022](adr/0022-schadensbericht-pdf-a.md))                | Zu große E-Mails teilt der Worker: weitere Berichte gehen einzeln                                                                    |
| 16.12.2026 | Stufe 5 der App         | Reihenfolge: Bericht und Fotos, Schadensbericht, Markierungen, Unterschriften, Videos; Abschluss nur mit Bericht (Ursache, Maßnahmen, Ergebnis), fehlende Fotos nur Warnung; Schadensbericht zu jedem Einsatz mit der Rechnung, bei Versicherungsfällen auch ans Schadenpostfach; Unterschrift vorerst nur am Arbeitsbericht                                         | Rechtstexte kommen vom Anwalt; Admin pflegt sie im Admin-Portal                                                                      |
| 16.12.2026 | Kilometer und Standorte | Koordinaten der Objekte aus dem Adressregister des BEV im CRM ([ADR 0020](adr/0020-koordinaten-adressregister.md)); Kilometer zählen ab dem Firmensitz des Rechtsträgers, bei Außenstellen wählt der Disponent den Startpunkt je Einsatz; berechnete Kilometer werden kaufmännisch auf ganze km gerundet und gehen dem Wert vom letzten Einsatz vor                  | Keine Kundenadressen an fremde Dienste; Techniker fahren auch von Außenstellen los                                                   |
| 15.12.2026 | Preise in der App       | Mit jedem Einsatz kommen die Preise, die für ihn gelten: Preisliste, Abschlag des Rechnungsempfängers und Umsatzsteuer; die App zeigt sie und rechnet ohne Netz nach denselben Regeln wie das CRM, verbindlich bleibt die Rechnung des CRM; gemeinsame Rechenbeispiele halten beide Rechnungen gleich ([ADR 0019](adr/0019-app-rechnet-preise.md))                   | Preise ändern sich selten, und der Techniker nennt sie dem Kunden auch ohne Netz                                                     |
| 15.12.2026 | Status und Abschluss    | Techniker melden unterwegs, vor Ort und abgeschlossen, ohne Netz mit der Uhrzeit am iPhone; vor Ort startet und Abschließen beendet die Arbeitszeit; beim Abschluss entsteht die Rechnung automatisch, die Prüfregeln entscheiden; freie Positionen mit Preis erlaubt; Kilometer trägt vorerst der Techniker ein, der Routendienst kommt danach                      | Das Büro sieht, wo jeder steht, und fasst nur noch Fälle aus dem Prüfkorb an                                                         |
| 15.12.2026 | Einsätze in der App     | Die App zeigt heute und die nächsten 7 Tage und hält den letzten Abruf mit Uhrzeit auf dem Gerät; sie lädt beim Öffnen und beim Herunterziehen; Techniker bekommen nur ihre eigenen Einsätze mit Objekt, Einheit, Zugangshinweisen und Ansprechpartner, ohne Kunden- und Rechnungsdaten und ohne interne Notizen; Preise siehe „Preise in der App“                   | Ohne Netz weiß der Techniker, wann er wo sein muss; auf dem Gerät liegt nur, was er vor Ort braucht                                  |
| 14.12.2026 | Anmeldung in der App    | Eigener Client `crm-app` mit PKCE im Anmeldefenster des Systems; dauerhafte Anmeldung mit Offline-Token, solange die App mindestens alle 30 Tage genutzt wird; Face ID oder Gerätecode beim Start und nach mehr als 5 Minuten im Hintergrund; Abmelden löscht alle Daten der App auf dem iPhone                                                                      | Passwort und Zwei-Faktor-Code nur bei der ersten Anmeldung, danach genügt Face ID; ein verlorenes Gerät bleibt gesperrt              |
| 14.12.2026 | Techniker-App           | Zuerst nur iPhone ab iOS 26; Reihenfolge: Grundgerüst mit Verbindungsprüfung und TestFlight, Anmeldung, eigene Einsätze, dann Status und Abrechnung, dann Fotos, Bericht, Unterschrift und Schadensbericht; bis Push kommt, lädt die App beim Öffnen; TestFlight zuerst nur für den Product Owner; Projekt mit XcodeGen, Signatur mit dem Cloud-Zertifikat von Apple | Jede Stufe ist sofort auf dem iPhone testbar; die Abrechnung vor Ort bringt früh den größten Nutzen; keine Zertifikate zu verwalten  |
| 14.12.2026 | Versicherungsfall       | Versicherer sind Stammdaten, die Dispatcher und Buchhaltung pflegen; der Versicherungsfall am Auftrag hat den Versicherungsnehmer als Kunden aus der Kartei, vorbelegt mit dem Auftraggeber; Rechnung und Rechnungsmail nennen die Schadendaten                                                                                                                      | Der Kunde reicht leichter ein; Grundlage für die spätere Direktabwicklung                                                            |
| 14.12.2026 | Sammelrechnung          | Eine Rechnung je Monat, Kunde und Objekt; die Buchhaltung stellt sie per Knopf aus einer Liste aus, Nachzügler kommen in die nächste; je Einsatz ein Abschnitt mit Zwischensumme; Einzelrechnung nur als Ausnahme der Buchhaltung                                                                                                                                    | Hausverwaltungen verrechnen je Liegenschaft weiter; nichts geht doppelt                                                              |
| 14.12.2026 | Kleinunternehmergrenze  | Jahresumsatz nach Leistungsdatum plus Umsätze außerhalb des CRM, die der Admin je Jahr einträgt; Hinweis ab 80 %, Warnung auf jeder Seite ab 55.000 €; über 60.500 € oder nach einem Vorjahr über 55.000 € stellt das CRM keine Rechnung ohne Umsatzsteuer aus, bis der Admin die Regelbesteuerung einträgt                                                          | Keine Rechnung geht ohne Umsatzsteuer hinaus, die Umsatzsteuer bräuchte                                                              |
| 14.12.2026 | Export an Steuerberater | Monatlich lädt die Buchhaltung ein ZIP mit BMD-Buchungsdatei, Rechnungsausgangsbuch, Zahlungen und allen Rechnungs-PDFs herunter; alle Kunden auf einem Sammelkonto, der Name im Buchungstext; Konten im Admin-Portal; das CRM merkt sich, was übergeben ist, der nächste Export bringt Nachträge mit                                                                | Kein Zugang von außen nötig; nichts geht doppelt oder verloren; der Steuerberater prüft die erste Datei                              |
| 14.12.2026 | Mahnsperre              | Nur die Buchhaltung setzt sie, immer mit Grund und Enddatum, höchstens 180 Tage; danach ist eine fällige Stufe sofort fällig                                                                                                                                                                                                                                         | Bei Reklamation oder Ratenzahlung geht keine Mahnung hinaus, und keine Rechnung bleibt vergessen liegen                              |
| 14.12.2026 | Zahlungen und Mahnwesen | Zahlungseingänge erfasst die Buchhaltung mit Datum und Betrag, Teilzahlungen möglich; Zahlungserinnerung und zwei Mahnungen nach einstellbaren Fristen; das CRM listet fällige Mahnungen, die Buchhaltung schickt sie per Knopf; die Erinnerung ist kostenlos, Mahnungen verlangen gesetzliche Verzugszinsen, bei Unternehmen dazu 40 € Pauschale                    | Keine Mahnung geht hinaus, die niemand gesehen hat; die Erinnerung bleibt freundlich                                                 |
| 14.12.2026 | Mailversand             | Absender ist das bestehende Büro-Postfach; Rechnungen und Stornorechnungen gehen beim Ausstellen automatisch als PDF an den Rechnungsempfänger; Terminbestätigungen gehen an Auftraggeber und Ansprechpartner vor Ort; kurze Standardtexte, im Admin-Portal änderbar                                                                                                 | Antworten der Kunden landen dort, wo das Büro ohnehin liest; nichts muss mehr von Hand verschickt werden                             |
| 14.12.2026 | Rechnungen              | Das Büro stellt die Rechnung per Knopf aus der Abrechnung eines Einsatzes aus, mit der App später automatisch beim Einsatzabschluss; unveränderlich ab der Rechnungsnummer; ein Auftrag ist verrechnet, wenn er erledigt ist und jeder abgerechnete Einsatz eine Rechnung hat; Storno als Stornorechnung mit eigener Nummer                                          | Was eine Nummer hat, ändert sich nicht mehr; ein erfolgloser Versuch wird für sich verrechnet                                        |
| 13.12.2026 | Preise                  | Den Zuschlag bestimmt allein der Arbeitsbeginn vor Ort; Feiertage sind die 13 gesetzlichen; bei „Kein Erfolg“ kommen Kilometer über 20 km und Zuschlag dazu; außer der Preisliste gibt es freie Positionen mit Text und Preis                                                                                                                                        | Einfach zu erklären und zu prüfen; freie Positionen decken Material und Sonderleistungen, der Prüfkorb fängt sie ab                  |
| 13.12.2026 | Einsätze                | Beginn und Dauer im 15-Minuten-Raster; Überschneidungen werden gewarnt, nicht verhindert; Dispatcher planen, Techniker planen eigene Folgetermine; Terminbestätigung per E-Mail kommt mit dem Mailversand über Microsoft 365                                                                                                                                         | Planung bleibt flexibel, Notfälle dürfen dazwischengeschoben werden; der Techniker vor Ort weiß am besten, wann er wiederkommen muss |
| 13.12.2026 | Aufträge                | Nummer `A-2026-0001`; Status Offen, Geplant, In Arbeit, Erledigt, Verrechnet, Storniert; Dringlichkeit Notfall, Heute, Normal; Herkunft ist der Kanal der Anfrage                                                                                                                                                                                                    | Klar unterscheidbar von Rechnungsnummern; Einsätze schalten „Geplant“ und „In Arbeit“ später selbst                                  |
| 13.12.2026 | Rechnungsnummern        | Jahr und laufende Nummer (`2026-0001`), lückenlos je Rechtsträger und Jahr; Startnummer einstellbar bis zur ersten Rechnung des Jahres                                                                                                                                                                                                                               | Gut lesbar für Kunden und Steuerberater; Anschluss an bisherige Rechnungen möglich                                                   |
| 13.12.2026 | Kunden                  | Kundennummer fortlaufend ab 10001 vom Server; Kunden und Objekte werden archiviert statt gelöscht                                                                                                                                                                                                                                                                    | Eindeutig am Telefon und für den BMD-Export; Rechnungen und Historie bleiben vollständig                                             |
| 13.12.2026 | Rollen                  | Rollen im CRM, vergeben im Admin-Portal; Kunden und Objekte bearbeiten nur Dispatcher; Techniker legen vor Ort spontan Aufträge an                                                                                                                                                                                                                                   | Rechte gehören zum CRM, der Login-Dienst nur zur Anmeldung; Aufträge entstehen auch beim Nachbarn                                    |
| 13.12.2026 | Weboberfläche           | React mit Vite, Anmeldung im Browser mit PKCE, Tokens nur im Arbeitsspeicher, strenge Content-Security-Policy                                                                                                                                                                                                                                                        | Kein eigener Server nötig; ein Token lässt sich nicht aus dem Browser-Speicher stehlen                                               |
| 13.12.2026 | API                     | Fastify und Kysely, Login-Pflicht für jede Route, Vertragstests, Migrationen beim Start                                                                                                                                                                                                                                                                              | Schlicht und gut prüfbar, ohne versteckte Magie                                                                                      |
| 13.12.2026 | Basisdienste            | Keycloak als Login-Dienst, Caddy mit interner Zertifizierungsstelle, PostgreSQL 18 mit Sortierung de-AT                                                                                                                                                                                                                                                              | Ausgereift und gut dokumentiert; HTTPS ohne öffentliche Adresse; deutsche Namen richtig sortiert                                     |
| 13.12.2026 | Repo                    | Öffentlich, ohne Branch-Schutz und ohne automatisches Löschen von Branches                                                                                                                                                                                                                                                                                           | Kostenlose CI-Runner und Schutz vor eingecheckten Zugangsdaten; Merge nur nach grüner CI per Vereinbarung                            |
| 13.12.2026 | Konzept                 | Das Repo ist die maßgebliche Fassung, das Claude Doc eine Lesekopie                                                                                                                                                                                                                                                                                                  | Eine Quelle für Agents und Menschen                                                                                                  |
| 13.12.2026 | Abnahme                 | Der Coding Agent merged nach grünen Prüfungen selbst, der Product Owner prüft keine PRs                                                                                                                                                                                                                                                                              | Die Tests sind die Abnahme                                                                                                           |
| 13.12.2026 | Auslieferung            | Container-Images in der GitHub Container Registry, App-Builds in App Store Connect; der Product Owner startet nur das Hosting neu                                                                                                                                                                                                                                    | Fertige Ergebnisse ohne Handarbeit                                                                                                   |
| 13.12.2026 | Datensicherung          | VM-Snapshot plus Restic-Sicherung der Datenbank, betreut vom Team                                                                                                                                                                                                                                                                                                    | Die bestehende Restic-Sicherung eines anderen PostgreSQL-Servers wird angepasst                                                      |
| 13.12.2026 | Lizenz                  | Keine Lizenzdatei, der Code ist proprietär                                                                                                                                                                                                                                                                                                                           | Internes Projekt                                                                                                                     |
| 13.12.2026 | US-Anbieter             | Mosyle und Microsoft 365 bleiben, mit Schutzmaßnahmen                                                                                                                                                                                                                                                                                                                | Bei Mosyle liegen keine Kundendaten, das CRM-Login ist unabhängig von beiden                                                         |
| 13.12.2026 | Repo                    | GitHub-Repo pmaxai/kanalcrm                                                                                                                                                                                                                                                                                                                                          | Ein Repo für API, Web, App und Infrastruktur                                                                                         |
| 13.12.2026 | MDM                     | Mosyle Business                                                                                                                                                                                                                                                                                                                                                      | Wahl des Product Owners, App-VPN mit IKEv2 wird vor dem Rollout getestet                                                             |
| 13.12.2026 | Login                   | Eigener Login-Dienst statt Microsoft 365                                                                                                                                                                                                                                                                                                                             | Nicht jeder Mitarbeiter bekommt ein Microsoft-Konto                                                                                  |
| 13.12.2026 | Nacht und Kilometer     | Nachts gilt von 18 bis 7 Uhr, Kilometer zählen als einfache Strecke ab Moosbrunn                                                                                                                                                                                                                                                                                     | Eindeutig für die automatische Berechnung                                                                                            |
| 13.12.2026 | Zuschlag                | +70 % auf den Nettogesamtbetrag, nachts sowie an Sonn- und Feiertagen                                                                                                                                                                                                                                                                                                | Eine Regel für alle Positionen                                                                                                       |
| 13.12.2026 | Prüfkorb                | Das Büro gibt Rechnungen ab 400 € frei                                                                                                                                                                                                                                                                                                                               | Größere Beträge prüft ein Mensch                                                                                                     |
| 13.12.2026 | Netz                    | App-VM ohne öffentliche Adresse, nach außen nur über das Gateway                                                                                                                                                                                                                                                                                                     | Kleinste Angriffsfläche                                                                                                              |
| 13.12.2026 | E-Mail                  | Versand über Microsoft 365 (Graph API)                                                                                                                                                                                                                                                                                                                               | Microsoft 365 ist vorhanden, die Verbindung geht nur nach außen                                                                      |
| 13.12.2026 | Kanalkamera             | Die App übernimmt Videos aus der Fotomediathek, die Übertragung von der Kamera ist ein eigenes Projekt                                                                                                                                                                                                                                                               | Die App bleibt unabhängig vom Kameramodell                                                                                           |
| 13.12.2026 | Zahlung                 | Nur Rechnung und Überweisung, Bezahl-QR-Code auf der Rechnung                                                                                                                                                                                                                                                                                                        | Keine Registrierkasse, keine eingehenden Meldungen von Zahlungsanbietern                                                             |
| 13.12.2026 | Rechnungsversand        | Automatisch beim Einsatzabschluss, Auffälliges gibt das Büro frei                                                                                                                                                                                                                                                                                                    | Schnell beim Kunden, Fehler werden vorher abgefangen                                                                                 |
| 13.12.2026 | Buchhaltung             | Rechnungen, Storno und Mahnwesen im CRM, Export an den Steuerberater (vermutlich BMD)                                                                                                                                                                                                                                                                                | Die Finanzbuchhaltung bleibt beim Steuerberater                                                                                      |
| 13.12.2026 | Teams                   | Feste Teams als Vorlage, Besetzung pro Einsatz frei änderbar                                                                                                                                                                                                                                                                                                         | Beides kommt im Alltag vor                                                                                                           |
| 13.12.2026 | Preise                  | Pauschalen und Viertelstundentakt, Sonderkonditionen pro Kunde, Techniker sehen Preise                                                                                                                                                                                                                                                                               | Techniker beraten den Kunden vor Ort                                                                                                 |
| 13.12.2026 | Telefon                 | Kundenkarte öffnet sich bei Anruf automatisch, 24/7-Bereitschaft                                                                                                                                                                                                                                                                                                     | Schnelle Annahme auch nachts                                                                                                         |
| 13.12.2026 | App-Funktionen          | Navigation per Tipp, Kanal-TV-Videos, Unterschrift am Gerät, Funk später                                                                                                                                                                                                                                                                                             | Nicht gewählt: Live-Standort, Arbeitszeiterfassung                                                                                   |
| 13.12.2026 | Stack                   | TypeScript für Backend und Web, native Swift-App                                                                                                                                                                                                                                                                                                                     | Eine Sprache für Web und Backend erleichtert AI-Agents die Arbeit                                                                    |
| 13.12.2026 | Betrieb                 | VMs mit Docker Compose auf Exoscale                                                                                                                                                                                                                                                                                                                                  | Das Team kennt Docker, schlanker Start                                                                                               |
| 13.12.2026 | Datenbank               | PostgreSQL auf derselben VM, Sicherung der ganzen VM                                                                                                                                                                                                                                                                                                                 | Einfacher Betrieb, eine Maschine                                                                                                     |
| 13.12.2026 | VPN                     | Eingebautes iOS-VPN (IKEv2) als App-VPN, verteilt über MDM mit Apple Business Manager                                                                                                                                                                                                                                                                                | Keine Zusatz-App, öffentlich ist nur der VPN-Zugang                                                                                  |

## Rollen und Berechtigungen

Fünf Rollen decken den Start ab. Eine Person kann mehrere Rollen haben. Am Anfang ist der Gründer vermutlich Admin, Dispatcher und Techniker zugleich.

| Rolle            | Arbeitet in   | Darf                                                                                                                                                                                                                                                                                                                                                                                             |
| ---------------- | ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Admin            | Admin-Portal  | Benutzer, Rollen, Teams, Rechtsträger, Preislisten, Prüfregeln, Berichtsvorlagen, E-Mail-Vorlagen, Mahnwesen, Konten für den Export, Umsätze außerhalb des CRM und weitere Vorlagen verwalten                                                                                                                                                                                                    |
| Dispatcher       | Weboberfläche | Kunden, Objekte, Versicherer und Aufträge anlegen, bearbeiten und abschließen, Einsätze zuweisen, Rechnungen freigeben, Bereitschaftsplan pflegen                                                                                                                                                                                                                                                |
| Techniker        | App           | Eigene Einsätze sehen, Status melden, Bericht, Fotos, Videos und Unterschriften erfassen, Positionen mit Preisen erfassen, Einsatz abschließen, eigene Folgetermine planen (nur mit sich selbst in der Besetzung, für selbst angelegte Aufträge oder solche, bei denen er schon im Einsatz war), vor Ort spontan einen neuen Auftrag anlegen (z. B. beim Nachbarn), samt neuem Kunden und Objekt |
| Buchhaltung      | Weboberfläche | Rechnungen, Stornos, Mahnungen und Export an den Steuerberater, Versicherer und Versicherungsfälle, Aufträge sonst nur lesen                                                                                                                                                                                                                                                                     |
| Geschäftsführung | Weboberfläche | Alles lesen, Auswertungen                                                                                                                                                                                                                                                                                                                                                                        |

Bereitschaft ist keine eigene Rolle, sondern ein Eintrag im Bereitschaftsplan. Wer Bereitschaft hat, darf nachts in der App zusätzlich Aufträge aus Anrufen anlegen und sich selbst zuweisen.

Die Anmeldung läuft über einen zentralen Login-Dienst mit Zwei-Faktor-Anmeldung. Die Berechtigungen liegen im CRM: Rollen vergibt der Admin im Admin-Portal, den ersten Admin legt die Betriebskonfiguration fest. Jede Änderung an Aufträgen, Rechnungen und Dokumenten wird mit Person und Zeitpunkt protokolliert.

Später kommen externe Rollen dazu: Hausverwaltungen und Versicherungen mit Lesezugriff über ein eigenes Portal.

## Fachliches Datenmodell

Der Auftrag ist das Herzstück: Er verbindet Rechtsträger, Kunden, Objekt und Kostenträger und hat einen oder mehrere Einsätze. Jede Rolle am Auftrag ist ein eigenes Feld, weil sie bei Hausverwaltungen fast immer auf verschiedene Personen fällt.

```mermaid
erDiagram
  RECHTSTRAEGER ||--o{ AUFTRAG : "gehört zu"
  RECHTSTRAEGER ||--o{ RECHNUNG : "Nummernkreis"
  KUNDE ||--o{ AUFTRAG : "Auftraggeber"
  KUNDE ||--o{ AUFTRAG : "Rechnungsempfänger"
  KUNDE ||--o{ KONTAKTPERSON : "hat"
  OBJEKT ||--o{ EINHEIT : "Stiege, Top"
  OBJEKT ||--o{ AUFTRAG : "Leistungsort"
  AUFTRAG ||--|{ EINSATZ : "1 bis n"
  AUFTRAG ||--o{ RECHNUNG : "wird verrechnet"
  AUFTRAG ||--o| VERSICHERUNGSFALL : "optional, ab Phase 3"
  AUFTRAG ||--o{ DOKUMENT : "hat"
  EINSATZ ||--o{ MEDIUM : "Fotos, Videos"
  EINSATZ }o--|{ TECHNIKER : "Besetzung, ein Einsatzleiter"
  TEAM }o--o{ TECHNIKER : "Vorlage"
```

Auftraggeber und Rechnungsempfänger sind Beziehungen zwischen Auftrag und Kunde, keine Eigenschaften des Kunden. So kann dieselbe Hausverwaltung einmal beauftragen und ein anderes Mal nur die Rechnung bekommen.

| Objekt            | Wichtigste Inhalte                                                                                                                                                                                              | Beziehung                                                                         |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| Rechtsträger      | Name, Rechtsform, Anschrift, Bankverbindung, Umsatzsteuer-Status mit Gültigkeitszeitraum, UID und Firmenbuchnummer (später), Nummernkreise, Briefpapier, Außenstellen                                           | Jeder Auftrag und jede Rechnung gehört zu genau einem Rechtsträger                |
| Kunde             | Typ (Privat, Unternehmen, Hausverwaltung, Eigentümergemeinschaft), Rechnungsadresse, Zahlungsziel, Sonderkonditionen, Sammelrechnung ja/nein, Bestellnummer verpflichtend ja/nein                               | Kann am Auftrag Auftraggeber, Rechnungsempfänger oder beides sein                 |
| Kontaktperson     | Name, Funktion, Telefonnummern im internationalen Format, E-Mail                                                                                                                                                | Gehört zu einem Kunden, z. B. Sachbearbeiterin der Hausverwaltung oder Mieter     |
| Objekt            | Liegenschaft mit Adresse, Koordinaten, Zugangshinweisen (Schlüssel, Lage des Schachts, Parken), Verwalter, Eigentümer                                                                                           | Hat Einheiten (Stiege, Top) und die gesamte Einsatzhistorie                       |
| Auftrag           | Auftraggeber, Rechnungsempfänger, Objekt und Einheit, Ansprechpartner vor Ort mit Telefon und E-Mail, Kostenträger, Problem (Küche, Bad, WC, Garten, Sonstiges), Dringlichkeit, Herkunft, Bestellnummer, Status | Hat einen oder mehrere Einsätze, Rechnungen und optional einen Versicherungsfall  |
| Einsatz           | Beginn und Dauer im 15-Minuten-Raster, Besetzung mit genau einem Einsatzleiter, Hinweis für die Techniker, Status Geplant oder Abgesagt, Statusmeldungen mit Zeitstempel, Positionen, Bericht                   | Gehört zu einem Auftrag, z. B. Erstversuch und zweiter Einsatz nach "kein Erfolg" |
| Team              | Name, Mitglieder (Techniker), Standard-Einsatzleiter                                                                                                                                                            | Vorlage für die Besetzung eines Einsatzes                                         |
| Medium            | Foto oder Video, Prüfsumme des Originals, Aufnahmezeit und -ort, Markierungen als eigene Ebene, Beschreibung                                                                                                    | Gehört zu einem Einsatz                                                           |
| Dokument          | Auftrag mit Preisinfo, Arbeitsbericht, Schadensbericht, Abtretungserklärung, jeweils versioniert und mit Unterschrift                                                                                           | Gehört zu Auftrag oder Einsatz                                                    |
| Rechnung          | Nummer, Empfänger als Kopie zum Rechnungszeitpunkt, Positionen, Steuerbehandlung, Status (Entwurf, im Prüfkorb, ausgestellt, storniert), Zahlungen mit Datum und Betrag                                         | Bezieht sich auf einen oder mehrere Einsätze, nach dem Versand unveränderlich     |
| Versicherungsfall | Versicherer, Polizzen- und Schadennummer, Versicherungsnehmer, Schadendatum, Deckungsstatus, Abtretung                                                                                                          | Gehört zu einem Auftrag (ab Phase 3)                                              |
| Bereitschaftsplan | Zeitraum, Person                                                                                                                                                                                                | Steuert nachts Telefon und Rechte in der App                                      |

Adressen auf Rechnungen und Dokumenten werden zum Ausstellungszeitpunkt kopiert. Spätere Änderungen am Kunden verändern so keine versendeten Belege.

## Weboberfläche für das Büro

Die Weboberfläche ist der Arbeitsplatz der Dispatcher: Anruf annehmen, Auftrag anlegen, Einsatz zuweisen und Rechnungen prüfen. Das Admin-Portal ist ein eigener Bereich derselben Anwendung, nur für Admins sichtbar.

**Bereiche**

- **Anrufannahme:** Bei einem Anruf öffnet sich die Kundenkarte. Bei unbekannter Nummer öffnet sich ein neuer Kunde mit vorbefüllter Nummer. Aus der Karte entsteht der Auftrag mit allen bekannten Daten.
- **Aufträge:** Liste mit Filtern nach Status, Dringlichkeit, Techniker und Objekt. Die Detailansicht zeigt alle Rollen, Einsätze, Fotos, Dokumente, Rechnungen, die E-Mails an Kunden mit ihrem Stand und den Verlauf.
- **Disposition:** Tages- und Wochenplan aller Techniker, daneben die Aufträge ohne Einsatz. Einsätze werden per Ziehen oder ohne Maus über ein Formular eingeplant und verschoben, Überschneidungen sind markiert. Teams als Vorlage und die genaue Besetzung stellt der Dispatcher am Auftrag ein. Statusmeldungen aus der App erscheinen im Plan, sobald es die App gibt.
- **Terminbestätigung:** Wird ein Einsatz geplant, verschoben oder abgesagt, bekommen Auftraggeber und Ansprechpartner vor Ort je eine E-Mail mit Tag, Uhrzeit von–bis, Leistungsort und Auftragsnummer, aber ohne Techniker, Notizen oder Absagegrund. Nur Beginn und Dauer zählen als Verschiebung, nicht Besetzung oder Notiz. Die E-Mail wartet zwei Minuten, bevor sie hinausgeht. Wird in der Zeit noch einmal verschoben, ersetzt eine neue E-Mail die wartende, und sie nennt den Termin, den der Kunde zuletzt bekommen hat. Für begonnene Termine geht nichts mehr hinaus.
- **Prüfkorb:** Rechnungen, die eine Prüfregel ausgelöst haben, warten hier auf Freigabe.
- **Sammelrechnungen:** Je Kunde mit Sammelrechnung und Objekt die abgerechneten Einsätze bis Monatsende, mit Knopf zum Ausstellen.
- **Mahnungen:** Rechnungen, bei denen heute Zahlungserinnerung oder Mahnung fällig ist, und solche für Inkasso oder Anwalt.
- **Export:** Monatsexport an den Steuerberater als ZIP und die bisherigen Exporte.
- **Kunden und Objekte:** Stammdaten, Sonderkonditionen und die Einsatzhistorie jedes Objekts.
- **Versicherer:** Stammdaten mit Schadenpostfach und Anforderungen an den Bericht.
- **Bereitschaftsplan:** Kalender, wer wann Bereitschaft hat.

**Telefon und Bereitschaft**

Das automatische Öffnen der Kundenkarte braucht eine Telefonanlage, die eingehende Anrufe an das CRM meldet. Ein iPhone gibt Apps die Nummer eines normalen Anrufs nicht weiter.

Vorschlag:

1. Eine VoIP-Telefonanlage läuft im privaten Netz, angebunden über einen SIP-Anschluss eines österreichischen Anbieters. Sie meldet jeden Anruf mit Nummer an das CRM.
2. Tagsüber klingelt es im Büro, und im Browser des Dispatchers öffnet sich die Kundenkarte.
3. Nachts leitet die Anlage nach dem Bereitschaftsplan auf das Handy der Bereitschaft weiter. Gleichzeitig schickt das CRM eine Push-Nachricht an deren App. Ein Tipp öffnet die Kundenkarte.
4. Die Push-Nachricht enthält keine Kundendaten. Die App lädt die Details über das VPN.

Die Hotline ist derzeit eine Handynummer ([kanalmax.at](https://kanalmax.at/)). Ob sie auf die Anlage übertragen werden kann, klären wir mit dem Anbieter. Sonst leitet das Handy dauerhaft auf die Nummer der Anlage um.

Eine Cloud-Telefonanlage wäre die Alternative. Sie bräuchte aber eine öffentlich erreichbare Stelle, an die sie Anrufe meldet.

## Techniker-App für iPhone und iPad

Die App führt den Techniker von der Benachrichtigung bis zum Abschluss durch den Einsatz, auch ohne Netz. Sie ist eine native Swift-App und wird über das MDM verteilt, nicht öffentlich im App Store.

**Ablauf eines Einsatzes**

1. Ein neuer Einsatz kommt als Push-Nachricht ohne Kundendaten und erscheint unter „Heute“.
2. Der Techniker nimmt an und meldet „unterwegs“. Ein Tipp öffnet Apple Karten mit den Koordinaten des Objekts.
3. Bei „vor Ort“ sieht er Zugangshinweise, frühere Einsätze am Objekt und den Ansprechpartner.
4. Vor Arbeitsbeginn zeigt er dem Kunden die Preisinfo, und der Kunde unterschreibt den Auftrag.
5. Er dokumentiert: Fotos vorher und nachher mit Markierungen, Videos der Kanalkamera, Bericht aus Textbausteinen und Freitext.
6. Er erfasst die Positionen. Die Viertelstunden laufen ab „vor Ort“ automatisch mit und sind änderbar. Zuschläge setzt die App nach Uhrzeit und Tag, die laufende Summe ist immer sichtbar.
7. Der Kunde unterschreibt den Arbeitsbericht, bei Versicherungsabwicklung zusätzlich die Abtretungserklärung.
8. Der Techniker schließt ab. Die Prüfregeln laufen, danach gehen Rechnung und Schadensbericht raus oder in den Prüfkorb.

**Funktionen im Detail**

- **Offline:** Die Einsätze der nächsten Tage liegen auf dem Gerät. Alle Eingaben werden lokal gespeichert und bei Netz übertragen. Widersprüche zwischen Büro und App werden angezeigt, nicht still überschrieben.
- **Preise ohne Netz:** Mit jedem Einsatz kommen die Preise, die für ihn gelten. Die App zeigt sie und rechnet damit nach denselben Regeln wie das CRM; verbindlich ist die Rechnung des CRM. Gemeinsame Rechenbeispiele halten beide Rechnungen gleich ([ADR 0019](adr/0019-app-rechnet-preise.md)).
- **Abschluss ohne Netz:** Die Rechnungsnummer vergibt immer der Server, damit die Nummern lückenlos bleiben. Ein offline abgeschlossener Einsatz wird deshalb erst bei Netz verrechnet.
- **Fotos markieren:** Pfeile, Kreise, Freihand und Text mit Finger oder Apple Pencil. Das Original bleibt unverändert, die Markierungen sind eine eigene Ebene.
- **Videos:** Die Kanalkamera stellt Videos in der Fotomediathek bereit, die App übernimmt sie von dort, als „vorher“ oder „nachher“. Die Übertragung von der Kamera aufs Gerät ist ein eigenes Projekt. Der Upload läuft im Hintergrund, auch bei geschlossener App, standardmäßig nur im WLAN; Mobilfunk lässt sich in der App erlauben. Übernehmen geht bis zur Rechnung, auch nach dem Abschluss; dafür zeigt die App unter „Videos nachreichen“ die Einsätze der letzten zwei Wochen, die noch nicht verrechnet sind.
- **Unterschrift:** Auf dem Bildschirm, mit Name in Druckschrift und Zeitstempel. Das unterschriebene PDF entsteht auf dem iPhone und ist sofort ansehbar, auch ohne Netz ([ADR 0024](adr/0024-unterschriebene-dokumente-vom-iphone.md)).
- **Bereitschaft:** Wer Bereitschaft hat, legt nachts selbst Aufträge an und öffnet die Kundenkarte direkt aus der Anrufmeldung.
- **iPad (später):** Zweispaltige Ansicht und mehr Platz zum Markieren.
- **Sicherheit:** Anmeldung mit dem Firmenkonto, schnelles Entsperren mit Face ID, Daten auf dem Gerät verschlüsselt. Ein verlorenes Gerät wird über das MDM gelöscht.

**Umsetzung in Stufen** (Entscheidung vom 14.12.2026, [ADR 0016](adr/0016-techniker-app-projekt-und-signatur.md))

1. Grundgerüst (umgesetzt): Adresse des CRM aus der App-Konfiguration von Mosyle oder einmal eingegeben, Verbindungsprüfung, Build und Upload zu TestFlight durch die CI.
2. Anmeldung mit dem Firmenkonto und Face ID (umgesetzt, [ADR 0017](adr/0017-anmeldung-techniker-app.md)).
3. Eigene Einsätze von heute und den nächsten 7 Tagen, auch ohne Netz (umgesetzt).
4. Status und Abrechnung: unterwegs, vor Ort, Positionen und Abschluss mit Rechnung. Umgesetzt sind die Statusmeldungen: Die App schickt sie, nach einem Funkloch der Reihe nach mit der ursprünglichen Uhrzeit; Disposition und Auftragskarte zeigen sie, „vor Ort“ und „abgeschlossen“ setzen die Arbeitszeit und den Auftragsstatus. Die App zeigt im Einsatz die Preise, auch ohne Netz. Der Techniker erfasst die Abrechnung in der App; ohne Netz rechnet die App die Summe selbst und schickt die Abrechnung später, vor einem danach gemeldeten Abschluss. Hat das Büro inzwischen etwas anderes erfasst, zeigt die App beide Fassungen, und der Techniker entscheidet. „Abschließen“ öffnet die Abrechnung mit dem Arbeitsende jetzt; das CRM nimmt einen Abschluss nur mit Abrechnung an und stellt dabei die Rechnung aus: Die Prüfregeln entscheiden, ob sie gleich hinausgeht oder in den Prüfkorb kommt, Kunden mit Sammelrechnung warten auf diese. Fehlt dem CRM etwas für die Rechnung, gilt der Abschluss trotzdem, und der Verlauf des Auftrags sagt, warum keine Rechnung entstanden ist.
5. Fotos, Videos, Bericht, Unterschrift und Schadensbericht, in dieser Reihenfolge (Entscheidung vom 16.12.2026): Bericht und Fotos, Schadensbericht, Markierungen, Unterschriften, Videos. Umgesetzt ist zuerst der Bericht: Der Techniker hält fest, ob der Schaden innen oder außen liegt, Symptome, Ursache, Maßnahmen mit den eingesetzten Verfahren und das Ergebnis (behoben, nicht behoben oder Empfehlung), auch ohne Netz. Ursachen und Verfahren wählt er aus den Berichtsvorlagen und ergänzt sie in eigenen Worten, für die Freitexte gibt es Textbausteine; beides pflegt der Admin im Admin-Portal. Das Büro sieht und ändert den Bericht auf der Auftragskarte; hat es inzwischen etwas anderes erfasst, zeigt die App beide Fassungen. Das CRM nimmt einen Abschluss nur mit Bericht an; die App fragt beim Abschließen zuerst nach dem Bericht, dann nach der Abrechnung. Umgesetzt sind auch die Fotos vorher und nachher: Die App fotografiert mit der eigenen Kamera, bildet beim Aufnehmen die Prüfsumme (SHA-256) des Originals und lädt es hoch, sobald Netz da ist. Das CRM prüft die Prüfsumme, legt das Original unverändert im Dateispeicher ab und setzt einen eigenen Zeitstempel. Das Büro sieht die Fotos auf der Auftragskarte; entfernt wird ein Foto nur mit Grund, das Original bleibt für den Nachweis erhalten. Fehlen beim Abschließen Fotos vorher oder nachher, fragt die App nach, lässt aber abschließen. Umgesetzt ist auch der Schadensbericht (Entscheidung vom 17.12.2026, [ADR 0022](adr/0022-schadensbericht-pdf-a.md)): Mit der Rechnung entsteht je Einsatz mit Bericht die erste Fassung als PDF/A und geht als Anhang mit der Rechnung hinaus, an der Sammelrechnung ein PDF je Einsatz. Bei einem Versicherungsfall geht der Schadensbericht allein auch an das Schadenpostfach des Versicherers, sofern eines hinterlegt ist. Ändern sich danach Bericht, Fotos oder Versicherungsfall, entsteht eine neue Fassung; das Büro sieht auf der Auftragskarte, welche Fassung gesendet ist, und schickt die neue per Knopf an den Kunden oder die Versicherung. Im PDF stehen bis zu 16 Fotos verkleinert, alle Fotos mit Aufnahmezeit, Eingang am Server, Techniker, Gerät und Prüfsumme; die Originale bleiben im CRM. Umgesetzt sind auch die Markierungen (Entscheidung vom 17.12.2026, [ADR 0023](adr/0023-markierungen-als-vektoren.md)): Der Techniker tippt in der App auf ein eigenes Foto und markiert mit Finger oder Apple Pencil Pfeile, Kreise, Freihand und Text in Rot, Gelb oder Weiß, auch ohne Netz. Die Markierungen sind eine eigene Ebene, das Original bleibt unverändert. Markieren geht bis zum Abschluss des Einsatzes; was vorher offline markiert wurde, kommt auch später noch an. Die Auftragskarte zeigt unter dem Original die markierte Fassung, der Schadensbericht beide nebeneinander; ändern sich Markierungen nach dem Versand, entsteht eine neue Fassung. Umgesetzt ist auch die Unterschrift am Arbeitsbericht (Entscheidung vom 17.12.2026, [ADR 0024](adr/0024-unterschriebene-dokumente-vom-iphone.md)): Beim Abschließen folgt auf die Abrechnung der Arbeitsbericht mit Bericht, Zeiten und Positionen mit Preisen. Der Kunde unterschreibt auf dem Bildschirm mit Name in Druckschrift, der Techniker ebenso; unterschreibt der Kunde nicht, braucht es einen Grund, der im Arbeitsbericht steht. Das PDF entsteht auf dem iPhone, ist sofort ansehbar, auch ohne Netz, und geht unverändert mit Prüfsumme zum CRM. Ohne unterschriebenen Arbeitsbericht nimmt das CRM keinen Abschluss an. Jede Unterschrift ist eine neue Fassung, ältere bleiben sichtbar. Der Kunde bekommt den Arbeitsbericht mit der Rechnungsmail. Umgesetzt sind auch Auftrag mit Preisinfo und Abtretungserklärung (Entscheidung vom 17.12.2026): Die Texte pflegt der Admin im Admin-Portal unter „Rechtstexte“, mit Bestätigungen zum Ankreuzen; jede Änderung ist eine neue Fassung, die erst gilt, wenn er sie freigibt. Danach unterschreibt der Kunde vor Arbeitsbeginn bei jedem Einsatz den Auftrag mit den Preisen des Einsatzes, und ist am Versicherungsfall „Direktabwicklung gewünscht“ gesetzt, die Abtretungserklärung; beides auf dem iPhone wie der Arbeitsbericht. Ohne diese Unterschriften oder einen Grund nimmt das CRM keinen Abschluss an, sofern der Text schon freigegeben war, als der Techniker vor Ort ankam. Mit der Rechnungsmail gehen Auftrag, Abtretung und Arbeitsbericht als PDF hinaus. Umgesetzt sind auch die Videos der Kanalkamera (Entscheidung vom 17.12.2026, ADR 0025): Der Techniker übernimmt sie aus der Fotomediathek, als „vorher“ oder „nachher“, bis zur Rechnung, auch nach dem Abschluss. Die App bildet beim Übernehmen die Prüfsumme, liest Aufnahmezeit und Länge aus der Datei und übergibt das Video dem iPhone, das es im Hintergrund hochlädt, standardmäßig nur im WLAN. Das CRM prüft Größe und Prüfsumme beim Empfang und legt das Original unverändert ab, bis 2 GB als MP4 oder MOV. Das Büro spielt die Videos auf der Auftragskarte ab und lädt die Originale herunter; der Schadensbericht listet sie. Kunde und Versicherung bekommen die Videos über einen Freigabelink (Entscheidung vom 17.12.2026, ADR 0026): Disposition, Buchhaltung und Techniker wählen hochgeladene Videos und die Gültigkeit, vorausgewählt ist die Vorgabe aus dem Admin-Portal. Das CRM kopiert die Videos mit einer einfachen Seite in den Objektspeicher von Exoscale in Wien und schickt den Link erst dann per Mail, das Büro an Kunde, Versicherung oder eine andere Adresse, der Techniker an die hinterlegte Adresse des Kunden. Nach Ablauf oder Widerruf löscht das CRM die Kopien; Abrufe werden nicht protokolliert.

Zuerst nur für iPhone ab iOS 26. Bis Push-Nachrichten kommen, lädt die App neue Einsätze beim Öffnen und beim Herunterziehen. Testversionen gehen über TestFlight zuerst nur an den Product Owner, später an die Techniker.

## Dokumentation und Schadensbericht

Der Schadensbericht muss vor einem Gutachter der Versicherung bestehen. Deshalb ist jede Aufnahme nachweisbar unverändert und zeitlich zugeordnet.

**Beweissicherheit**

- Jedes Foto und Video bekommt schon auf dem Gerät eine Prüfsumme. Der Server prüft sie beim Upload und setzt einen eigenen Zeitstempel.
- Originale werden nie überschrieben. Markierungen liegen als eigene Ebene darüber, der Bericht zeigt beide Fassungen.
- Aufnahmen aus der App-Kamera gelten als Primärbeleg. Videos der Kanalkamera und andere Importe aus der Fotomediathek bekommen beim Import ihre Prüfsumme und werden mit ihrer Quelle gekennzeichnet, z. B. "Kanalkamera".
- Zu jeder Aufnahme werden Zeit, Gerät, Techniker und Einsatz gespeichert.
- Unterschriebene Dokumente sind unveränderlich. Eine Korrektur erzeugt eine neue Version, die alte bleibt sichtbar.
- Alle Belege werden für die gesetzliche Aufbewahrungsfrist archiviert, in der Regel sieben Jahre.

**Inhalt des Schadensberichts**

- Auftrag, Objekt und Einheit, Auftraggeber, Versicherungsnehmer (falls bekannt)
- Zeitpunkte von Meldung, Ankunft und Ende
- Schadensbild: betroffene Stelle (Küche, Bad, WC, Garten), innen oder außen, Symptome
- Ursache als Auswahl plus Freitext, z. B. Fett, Fremdkörper, Wurzeleinwuchs, Ablagerungen, Rohrschaden
- Maßnahmen und eingesetzte Verfahren
- Ergebnis: behoben, nicht behoben oder Empfehlung für weitere Schritte
- Fotos vorher und nachher mit Markierungen, Liste der Videos mit Aufnahmezeit, Übernahme, Länge, Größe, Quelle und Prüfsumme
- Unterschriften von Techniker und Kunde

Der Bericht wird als archivtaugliches PDF (PDF/A-3b) in der API erzeugt ([ADR 0022](adr/0022-schadensbericht-pdf-a.md)). Zum Start gibt es eine Standardvorlage, später bei Bedarf eigene Vorlagen pro Versicherer.

## Preise und Rechnungen

Das CRM rechnet mit der Preisliste der Website und erlaubt Sonderkonditionen pro Kunde. Die Rechnung entsteht automatisch aus den Positionen des Einsatzes.

**Preisliste** (Endpreise ohne Umsatzsteuer, [kanalmax.at](https://kanalmax.at/), Stand 13.12.2026)

| Position                               | Preis         | Enthalten oder Regel                                                                                              |
| -------------------------------------- | ------------- | ----------------------------------------------------------------------------------------------------------------- |
| Einsatz zum Fixpreis                   | 185 €         | Anfahrt bis 20 km, Maschinen und Werkzeug, 30 Minuten Arbeitszeit, geringwertige Verschleißteile, Schadensbericht |
| Kein Erfolg                            | 75 €          | Nur die Anfahrt                                                                                                   |
| Jede weitere angefangene Viertelstunde | 34,50 €       | Nach den ersten 30 Minuten                                                                                        |
| Anfahrt über 20 km                     | 2,80 € pro km | Einfache Strecke ab Moosbrunn                                                                                     |
| Zuschlag nachts, Sonn- und Feiertag    | +70 %         | Auf den Nettogesamtbetrag des Einsatzes, nachts heißt 18 bis 7 Uhr                                                |

**Preislogik**

- Preislisten haben Preisstände mit „gültig ab“. Welcher Preisstand gilt, entscheidet der Tag, an dem der Auftrag angelegt wurde: Neue Preise gelten nur für neue Aufträge. Eine Preisliste ist Standard für alle Kunden ohne Sonderkondition; gepflegt werden sie im Admin-Portal.
- Sonderkonditionen hängen am Kunden: eigene Preisliste oder Abschlag in Prozent, nie beides, z. B. für den Rahmenvertrag einer Hausverwaltung. Maßgeblich ist der Rechnungsempfänger des Auftrags. Der Abschlag gilt zuletzt, auf den Nettogesamtbetrag einschließlich Zuschlag. Sonderkonditionen vergibt das Büro; sie werden wie die Preisliste beim ersten Erfassen der Abrechnung am Einsatz festgehalten.
- Zuschläge setzt das System nach Uhrzeit und österreichischem Feiertagskalender. Der Zuschlag von 70 % gilt auf den Nettogesamtbetrag, nachts heißt von 18 bis 7 Uhr. Allein der Arbeitsbeginn vor Ort entscheidet: Wer um 17:50 beginnt, zahlt keinen Zuschlag, auch wenn die Arbeit nach 18 Uhr endet. Feiertage sind die 13 gesetzlichen nach dem Arbeitsruhegesetz; der 24. und 31. Dezember zählen nicht.
- Bei „Kein Erfolg“ kommen wie beim Fixpreis die Kilometer über 20 km und der Zuschlag dazu.
- Die Abrechnung eines Einsatzes besteht aus Arbeitsbeginn und -ende vor Ort, Ergebnis, Kilometern und freien Positionen. Bis die App da ist, erfasst sie das Büro auf der Auftragskarte. Die Preisliste wird beim ersten Erfassen am Einsatz festgehalten; eine später gewählte Standard-Preisliste ändert die Abrechnung nicht mehr. Bis zur Rechnung rechnet das CRM mit den aktuellen Werten des Preisstands.
- Außer den Positionen der Preisliste gibt es freie Positionen mit Text, Menge und Preis, etwa für Material. Eine Rechnung mit freien Positionen geht in den Prüfkorb.
- Die Kilometer der einfachen Strecke berechnet ein Routendienst im privaten Netz mit OpenStreetMap-Daten. Sie zählen ab dem Firmensitz des Rechtsträgers. Hat der Rechtsträger Außenstellen, wählt der Disponent beim Einsatz, von wo die Techniker losfahren; ohne Wahl gilt der Firmensitz. Außenstellen pflegt der Admin am Rechtsträger; eine Außenstelle, von der ein Einsatz startet, wird archiviert statt entfernt. Der Routendienst ist OSRM mit der Österreich-Karte von Geofabrik, die die CI ins Image vorrechnet; er bekommt nur Koordinaten ([ADR 0021](adr/0021-routendienst-osrm.md)). Das CRM rechnet beim Planen und danach im Hintergrund für jeden geplanten Einsatz ohne erfasste Abrechnung, kaufmännisch auf ganze Kilometer gerundet, und rechnet neu, wenn sich Startpunkt oder Objekt ändern. App und Abrechnung im Büro schlagen die berechneten Kilometer vor und nennen den Startpunkt; fehlen sie, schlägt die App die Kilometer vom letzten Einsatz am selben Objekt vor. Wo berechnete Kilometer stehen, steht „© OpenStreetMap-Mitwirkende“. Der Techniker kann den Wert ändern. Die Koordinaten der Objekte kommen aus dem Adressregister des BEV, das im CRM liegt; die Adressen verlassen das CRM dafür nicht.

**Rechnung**

- Die Rechnungsnummer ist fortlaufend und lückenlos, mit einem eigenen Nummernkreis pro Rechtsträger. Sie besteht aus Jahr und laufender Nummer, z. B. `2026-0001`, und beginnt jedes Jahr neu. Im Anschluss an ein anderes Programm lässt sich die erste Nummer eines Jahres einstellen, solange in dem Jahr noch keine Rechnung ausgestellt wurde.
- Ab der Rechnungsnummer ist die Rechnung unveränderlich, auch vor dem Versand. Korrekturen laufen über eine Stornorechnung mit eigener Nummer im selben Nummernkreis und eine neue Rechnung. Die Stornorechnung übernimmt alle Angaben mit negativen Beträgen und nennt Rechnung und Grund; die stornierte Rechnung bleibt unverändert. Danach lässt sich die Abrechnung des Einsatzes ändern und neu verrechnen, ein verrechneter Auftrag geht zurück auf „Erledigt“. Stornieren darf die Buchhaltung.
- Jeder Einsatz bekommt seine eigene Rechnung. Bis die App den Einsatzabschluss meldet, stellt das Büro sie per Knopf aus der Abrechnung aus. Alles, was die Rechnung zeigt, wird dabei kopiert: Rechtsträger samt Bankkonto, Rechnungsempfänger, abweichender Auftraggeber, Leistungsort mit Objektnummer, Auftrags- und Bestellnummer, Positionen.
- Ein Auftrag ist „Verrechnet“, wenn er erledigt ist und jeder abgerechnete Einsatz eine Rechnung hat.
- Beim Ausstellen geht die Rechnung automatisch als PDF per E-Mail aus dem Büro-Postfach in Microsoft 365 an den Rechnungsempfänger, später zusammen mit dem Schadensbericht; Stornorechnungen ebenso. Hat der Rechnungsempfänger keine E-Mail-Adresse, sagt das die Rechnungskarte, und das Büro schickt das PDF per Post. Auf der Rechnungskarte steht, ob die E-Mail gesendet wurde oder warum nicht, und das Büro kann sie an eine andere Adresse noch einmal senden. Ist Microsoft 365 nicht erreichbar, versucht es der Worker etwa zwei Stunden lang wieder. Betreff und Text jeder Art von E-Mail stellt der Admin im Admin-Portal unter „E-Mail-Vorlagen“ ein, mit Platzhaltern wie `{rechnungsnummer}` und `{termin}`; darunter steht immer die Signatur des Rechtsträgers mit Adresse, Kontakt und Firmenbuchangaben. Ohne Änderung gilt ein kurzer Standardtext. Ein Bezahl-QR-Code nach EPC-Standard („Zahlen mit Code“) enthält IBAN, Betrag und Rechnungsnummer als Verwendungszweck. Das PDF entsteht immer aus den festgeschriebenen Angaben der Rechnung.
- Kunden mit Sammelrechnung bekommen je Monat und Objekt eine Rechnung über alle Einsätze. Ein abgerechneter Einsatz eines solchen Kunden bekommt keine Einzelrechnung; die Abrechnung sagt, dass er in die Sammelrechnung kommt.
- Die Seite „Sammelrechnungen“ zeigt für einen Monat (vorgeschlagen der Vormonat) je Rechtsträger, Kunde und Objekt alle abgerechneten, noch nicht verrechneten Einsätze bis Monatsende, mit Summe. Nachzügler aus früheren Monaten kommen mit und sind markiert, ebenso Einsätze ohne verpflichtende Bestellnummer. Die Buchhaltung stellt je Gruppe nach Rückfrage die Sammelrechnung aus; sie bekommt Nummer und Rechnungsdatum von heute und geht per E-Mail mit eigener Vorlage an den Kunden. Prüfregeln greifen dabei nicht, die Buchhaltung prüft in der Liste. Die Geschäftsführung sieht die Liste.
- Die Sammelrechnung hat je Einsatz einen Abschnitt: Datum, Auftrag, Top und Bestellnummer als Überschrift, bei einem anderen Auftraggeber dessen Name, darunter die Positionen und eine Zwischensumme. Leistungsort ist das Objekt; dazu stehen Abrechnungsmonat und Leistungszeitraum auf der Rechnung. Wechselt im Monat der Umsatzsteuer-Status, entstehen zwei Rechnungen.
- Storno, Zahlungen, Mahnungen, Export und Kleinunternehmergrenze gehen wie bei jeder Rechnung; ein Storno gibt die Einsätze für eine neue Rechnung frei. Für die Kleinunternehmergrenze zählt jeder Einsatz an seinem eigenen Tag.
- Als Ausnahme stellt die Buchhaltung nach Rückfrage für einen Einsatz eine Einzelrechnung aus, etwa wenn es dringend ist. Der Einsatz fällt damit aus der Sammelrechnung; das Audit-Log hält die Ausnahme fest.
- Zahlungseingänge erfasst die Buchhaltung an der Rechnung mit Tag, Betrag und optionaler Notiz; Teilzahlungen sind möglich, eine falsch erfasste Zahlung lässt sich entfernen, solange sie nicht an den Steuerberater übergeben ist. Die Rechnung selbst ändert sich dadurch nicht: Bezahlt, offen, überzahlt und überfällig (nach dem Fälligkeitstag noch etwas offen) ergeben sich aus den Zahlungen. Die Rechnungsliste zeigt auf Wunsch nur offene Rechnungen, die älteste Fälligkeit zuerst. Geld auf einer stornierten Rechnung erscheint als überzahlt, damit das Büro es gutschreibt oder zurückzahlt. Ein Import von Kontoauszügen kann später dazukommen.
- Das Mahnwesen kennt drei Stufen: Zahlungserinnerung, 1. Mahnung und 2. Mahnung. Die Erinnerung ist 7 Tage nach der Fälligkeit fällig, jede weitere Stufe 14 Tage nach der vorigen; danach steht die Rechnung in der Liste „Für Inkasso oder Anwalt“. Die Fristen stellt der Admin im Admin-Portal unter „Mahnwesen“ ein. Jede Erinnerung und Mahnung nennt als neue Zahlungsfrist den Tag, an dem die nächste Stufe fällig wird.
- Bei Reklamation oder Ratenzahlung setzt die Buchhaltung an der Rechnung eine Mahnsperre mit Grund und Enddatum, höchstens 180 Tage. Bis einschließlich zum Enddatum entsteht keine Erinnerung oder Mahnung; die Seite „Mahnungen“ zeigt gesperrte Rechnungen getrennt. Am Tag danach ist eine Stufe, die in der Zwischenzeit fällig geworden wäre, sofort fällig. Die Buchhaltung kann die Sperre vorzeitig aufheben; Verzugszinsen laufen weiter.
- Die Seite „Mahnungen“ zeigt der Buchhaltung, wo heute eine Stufe fällig ist; per Knopf entsteht sie und geht per E-Mail mit Mahnung und Rechnung als PDF an den Rechnungsempfänger. Ohne E-Mail-Adresse oder ohne eingerichteten Mailversand steht „per Post“ dabei, und die Buchhaltung schickt das PDF. Jede Erinnerung und Mahnung ist ein eigener, unveränderlicher Beleg mit Adressen, Bankverbindung und Beträgen vom Tag der Erstellung, als PDF mit Bezahl-QR-Code.
- Die Erinnerung ist kostenlos. Ab der 1. Mahnung kommen gesetzliche Verzugszinsen ab dem Tag nach der Fälligkeit auf den jeweils offenen Betrag dazu: bei Privatkunden und Eigentümergemeinschaften 4 % im Jahr, bei Unternehmen Basiszinssatz plus 9,2 Prozentpunkte, dazu einmal 40 € Pauschale für Betreibungskosten (§ 458 UGB). Maßgeblich ist der Basiszinssatz am ersten Tag des Halbjahres; der Admin trägt ihn mit „gültig ab“ ein. Zinsen und Pauschale lassen sich abschalten. Zahlungen zählen auf den Rechnungsbetrag; Zinsen und Pauschale verfolgt das CRM nicht als eigene offene Posten.

**Prüfregeln**

Eine Rechnung geht in den Prüfkorb statt direkt zum Kunden, wenn eine dieser Regeln greift. Jede Regel und jeder Schwellwert ist im Admin-Portal einstellbar. Im Prüfkorb wartet sie als Entwurf ohne Nummer; Dispatcher oder Buchhaltung geben sie frei, dann bekommt sie Nummer und Rechnungsdatum, oder verwerfen sie, dann lässt sich die Abrechnung wieder ändern. Ein Entwurf verbraucht keine Nummer.

- Betrag ab 400 € (brutto)
- Preis oder Rabatt von Hand geändert: freie Positionen mit Preis von Hand
- Versicherungsabwicklung gewählt (kommt mit der Direktabwicklung)
- Die verpflichtende Bestellnummer fehlt. Die frühere Regel „Kunde mit Sammelrechnung“ ist entfallen, seit diese Kunden Sammelrechnungen bekommen (Entscheidung vom 14.12.2026).
- Pflichtangaben fehlen, z. B. die Rechnungsadresse: Diese Fälle lässt das CRM gar nicht erst zu. Rechnungsadresse, Umsatzsteuer-Status und Bankkonto sind Pflicht, sonst entsteht keine Rechnung.
- "Kein Erfolg" zusammen mit weiteren Positionen: zusammen mit freien Positionen, weil Kilometer und Zuschlag zu „Kein Erfolg“ gehören (Entscheidung vom 13.12.2026)

**Umsatzsteuer**

- Derzeit gilt die Kleinunternehmerregelung. Rechnungen weisen keine Umsatzsteuer aus und tragen den Hinweis „Umsatzsteuerbefreit – Kleinunternehmer gem. § 6 Abs. 1 Z 27 UStG“ aus dem Rechnungsmuster der WKO ([WKO](https://www.wko.at/steuern/kleinunternehmerrechnung-muster)). Bei Regelbesteuerung weist die Rechnung 20 % Umsatzsteuer aus; maßgeblich ist der Status des Rechtsträgers am Leistungsdatum.
- Die Grenze liegt bei 55.000 € brutto. Bei bis zu 10 % Überschreitung bleibt die Befreiung bis Jahresende, ab 60.500 € gilt die Steuerpflicht sofort ([WKO](https://www.wko.at/wien/steuern/kleinunternehmerregelung-oesterreich-faq)). Maßgeblich ist, wann die Leistung erbracht wurde, nicht der Zahlungseingang, und die Grenze gilt für den ganzen Umsatz des Unternehmers ([USP](https://www.usp.gv.at/steuern-finanzen/umsatzsteuer-ueberblick/weitere-informationen-zur-umsatzsteuer/weitere-steuertatbestaende-und-befreiungen/kleinunternehmen.html)).
- Das CRM zählt je Rechtsträger alle ausgestellten Rechnungen und Stornorechnungen des Jahres nach Leistungsdatum, brutto, und dazu den Umsatz außerhalb des CRM, etwa vor dem Start des CRM oder aus anderen Tätigkeiten. Diesen trägt der Admin je Jahr am Rechtsträger ein.
- Die Startseite zeigt Buchhaltung, Geschäftsführung und Admin den Jahresumsatz gegen die Grenze, ab 80 % (44.000 €) mit Hinweis. Ab 55.000 € steht für sie auf jeder Seite eine Warnung, dass ab dem nächsten Jahr Umsatzsteuerpflicht gilt.
- Eine Rechnung ohne Umsatzsteuer, mit der der Jahresumsatz 60.500 € überschreiten würde, stellt das CRM nicht aus, auch nicht aus dem Prüfkorb; ebenso keine, wenn das Vorjahr über 55.000 € lag. Die Meldung sagt, dass der Admin beim Rechtsträger die Regelbesteuerung ab dem Leistungsdatum einträgt; danach geht die Rechnung mit 20 % hinaus. Eine wartende Rechnung im Prüfkorb wird dafür verworfen und neu erstellt.
- Der Umsatzsteuer-Status ist eine Eigenschaft des Rechtsträgers mit Gültigkeitsdatum. Der Wechsel in die Steuerpflicht oder zur GmbH braucht keine Programmänderung.
- Ab der Steuerpflicht wird Reverse Charge relevant: Die Reinigung von Bauwerken gilt als Bauleistung ([WKO](https://www.wko.at/information-consulting/entsorgungs-ressourcenmanagement/uebergang-der-steuerschuld-bei-der-reinigung-von-bauwerken)). Erbringt der Kunde selbst Bauleistungen, schuldet er die Steuer ([USP](https://www.usp.gv.at/themen/steuern-finanzen/umsatzsteuer-ueberblick/weitere-informationen-zur-umsatzsteuer/umsaetze-mit-auslandsbezug/reverse-charge.html)). Dafür gibt es ein Kennzeichen am Kunden. Die Details klärt der Steuerberater.

**Export und E-Rechnung**

- Monatlich wählt die Buchhaltung auf der Seite „Export“ einen Monat und erstellt per Knopf den Export. Er übergibt alle Rechnungen und Stornorechnungen mit Rechnungsdatum und alle Zahlungen mit Zahlungsdatum bis zum Monatsende, die noch in keinem Export waren. Was später mit älterem Datum dazukommt, etwa eine spät erfasste Zahlung, geht als Nachtrag mit dem nächsten Export; nichts geht doppelt. Vor dem Erstellen zeigt die Seite, wie viel offen ist und wie viele Nachträge dabei sind. Die Geschäftsführung sieht die Exporte und lädt sie herunter.
- Der Export ist ein ZIP: die Buchungsdatei im Importformat von BMD (CSV mit Strichpunkt, Dezimalkomma, Datum `TT.MM.JJJJ`, UTF-8), das Rechnungsausgangsbuch und die Zahlungen als lesbare Listen für Excel und alle Rechnungen und Stornorechnungen als PDF. Jede Rechnung ist eine Buchung mit Buchungssymbol AR im Soll des Sammelkontos gegen das Erlöskonto, mit Bruttobetrag, Steuersatz und Steuercode; Stornorechnungen mit umgekehrtem Vorzeichen. Jede Zahlung ist eine Buchung mit Buchungssymbol BK im Haben des Sammelkontos gegen das Bankkonto. Alle Kunden laufen über ein Sammelkonto, der Kundenname steht im Buchungstext, die Rechnungsnummer ist Belegnummer.
- Sammelkonto, Erlöskonten mit Umsatzsteuer und steuerfrei, Bankkonto und die BMD-Steuercodes stellt der Admin im Admin-Portal unter „Export-Konten“ ein. Eingetragen sind Platzhalter, die der Steuerberater bestätigen muss; die erste Datei prüft er, bevor sie regelmäßig kommt. Ein Export behält die Konten vom Tag seiner Erstellung, jeder Download liefert dieselbe Datei.
- Eine übergebene Zahlung lässt sich nicht mehr entfernen; eine Korrektur klärt die Buchhaltung mit dem Steuerberater.
- Eine allgemeine E-Rechnungspflicht zwischen Unternehmen gibt es in Österreich derzeit nicht ([EY](https://www.ey.com/de_at/insights/tax/e-rechnungspflicht)). Weil Rechnungen strukturiert gespeichert sind, ist ein Format wie ebInterface oder Peppol später nur ein weiterer Export.

## Versicherungsabwicklung

Ab Phase 3 rechnet KanalMax auf Wunsch des Kunden direkt mit dessen Versicherung ab. Bis dahin bekommt der Kunde Rechnung und Schadensbericht zum Einreichen.

**Ablauf der Direktabwicklung**

1. Bei der Auftragsannahme fragt der Dispatcher nach einem Versicherungsfall und erfasst Versicherer, Polizzennummer und Versicherungsnehmer.
2. Vor Ort unterschreibt der Kunde die Abtretungserklärung. Damit tritt er seinen Anspruch gegen die Versicherung an KanalMax ab.
3. Das CRM schickt die Deckungsanfrage mit Schadensbericht an den Versicherer, zunächst per E-Mail. Der Deckungsstatus ist offen, bestätigt, teilweise bestätigt oder abgelehnt.
4. Die Rechnung teilt die Kosten auf: Die Versicherung trägt den gedeckten Teil, der Kunde den Selbstbehalt und nicht gedeckte Positionen.
5. Lehnt die Versicherung ab, geht die volle Rechnung an den Kunden. Darauf weist der Auftrag mit Preisinfo vorab hin.
6. Zahlungseingang und Mahnwesen laufen getrennt pro Kostenträger.

**Vorbereitung (umgesetzt)**

- Versicherer sind Stammdaten mit Telefon, E-Mail, Schadenpostfach, Adresse und Anforderungen an den Bericht. Dispatcher und Buchhaltung legen sie an und ändern sie, die Geschäftsführung sieht sie.
- Am Auftrag erfassen Dispatcher und Buchhaltung den Versicherungsfall: Versicherer, Polizzennummer, Schadennummer, Schadendatum und Versicherungsnehmer. Der Versicherungsnehmer ist ein Kunde aus der Kartei, vorbelegt mit dem Auftraggeber. Änderungen stehen im Verlauf.
- Solange der Kunde selbst einreicht, nennen Rechnung, PDF und Rechnungsmail die Schadendaten. Die Rechnung übernimmt sie beim Ausstellen; spätere Änderungen am Auftrag ändern sie nicht. Sammelrechnungen nennen keine Schadendaten.
- Der Schadensbericht entsteht aus der Dokumentation und den Fotos der Techniker-App und kommt mit ihr.
- Die Direktabwicklung (Abtretung, Deckungsanfrage, Aufteilung, Deckungsstatus) kommt danach.

**Mit Fachleuten zu klären**

- Text der Abtretungserklärung und der Hinweis auf die Zahlungspflicht bei Ablehnung: Anwalt.
- Eine Rechnung mit Aufteilung oder zwei Rechnungen: Steuerberater.
- Sobald KanalMax umsatzsteuerpflichtig ist: Ersetzt die Versicherung bei vorsteuerabzugsberechtigten Kunden nur den Nettobetrag, geht die Umsatzsteuer an den Kunden. Das klären wir mit den Versicherern.
- Spätere Anbindung an Portale oder Schnittstellen der Versicherer, dann über eine abgeschottete öffentliche Empfangsstelle.

## Funk über die App

Der Funk ersetzt echte Funkgeräte und kommt nach der ersten Version. Das Konzept legt jetzt nur fest, was die Grundlage dafür schon können muss.

- **Sternverkehr:** Kanal "Zentrale" mit allen Technikern und dem Dispatcher.
- **Direktverkehr:** Teamkanäle je Team-Vorlage und Einzelgespräche zwischen Technikern und mit der Disposition.
- **Technik:** Apples Push-to-Talk-Funktion liefert die System-Oberfläche und empfängt auch bei gesperrtem Gerät. Die Sprache läuft über einen eigenen WebRTC-Medienserver im privaten Netz, z. B. LiveKit. Der Dispatcher funkt aus dem Browser.
- **Was jetzt schon gilt:** Kanäle hängen an Teams und Benutzern. Die Echtzeitverbindung zur App gibt es ohnehin für Statusmeldungen. Das App-VPN muss bei einem eingehenden Funkspruch schnell genug verbinden, das prüfen wir im VPN-Test.
- **Entschieden (18.12.2026, ADR 0027):** Zuerst nur der Kanal „Zentrale“, Team- und Einzelkanäle danach (#117). Funksprüche werden nicht aufgezeichnet, und das CRM speichert auch nicht, wer wann gefunkt hat. Techniker schalten den Funk selbst ein und aus, etwa zu Dienstbeginn und -ende. Ein Notruf mit Vorrang kommt später als eigenes Issue (#118).
- **Entschieden (18.12.2026, ADR 0029):** Teamkanäle hängen an den Team-Vorlagen. Die Disposition kann Teamkanäle öffnen; Einzelgespräche bleiben unter den zwei Beteiligten, auch die Disposition hört nicht mit. Einzelgespräche gibt es zwischen Technikern und zwischen Technikern und Disposition. Auf dem Sperrbildschirm antwortet die Sprechtaste dem, der zuletzt gesprochen hat, sonst spricht sie in den zuletzt gewählten Kanal.
- **Umgesetzt:** Medienserver im Stack und die Funk-Leiste der Disposition im Browser: verbinden, mit gedrückter Taste oder Leertaste sprechen, sehen, wer spricht, wer verbunden ist und wer über das iPhone erreichbar ist. Beim Sprechen weckt das CRM die iPhones mit eingeschaltetem Funk. In der App schaltet der Techniker den Funk im Reiter „Funk“ ein und aus und spricht mit gehaltener Taste, in der App oder auf dem Sperrbildschirm. Push-to-Talk weckt das iPhone auch gesperrt; dafür hat jedes iPhone einen Schlüssel nur für den Funk, die Anmeldung bleibt gesperrt (ADR 0028). Abmelden schaltet den Funk aus. In der Funk-Leiste wählt die Disposition, ob sie in die Zentrale, in ein Team oder zu einer Person spricht. Sie hört die Zentrale, Einzelgespräche an sie und die Teamkanäle, die sie geöffnet hat; wer sie direkt anfunkt, steht mit „Antworten“ in der Leiste. In der App wählt der Techniker unter „Sprechen in“ die Zentrale, eines seiner Teams oder eine Person. Nach einem Funkspruch antwortet die Sprechtaste zwei Minuten lang in dessen Kanal, auch auf dem Sperrbildschirm; die Anzeige des iPhones nennt den Kanal.

## Architektur und Betrieb

Zum Start laufen alle Dienste mit Docker Compose auf einer App-VM bei Exoscale in Wien. Davor steht ein VPN-Gateway, das als einziges aus dem Internet erreichbar ist.

```mermaid
flowchart LR
  subgraph aussen["Zugriff von außen"]
    geraete["iPhones und iPads<br/>App-VPN, IKEv2"]
    buero["Büro<br/>IPsec, dauerhaft"]
    laptops["Laptops<br/>IKEv2 mit Zertifikat"]
  end
  subgraph exoscale["Exoscale, Zone Wien"]
    gateway["VPN-Gateway (strongSwan)<br/>einziger öffentlich erreichbarer Port"]
    subgraph appvm["App-VM mit Docker Compose, ohne öffentliche Adresse"]
      proxy["Reverse Proxy"]
      api["API"]
      web["Weboberfläche"]
      worker["Worker"]
      login["Login-Dienst"]
      db[("PostgreSQL")]
      dateien[("Dateispeicher")]
      routen["Routendienst"]
      telefon["Telefonanlage"]
      ueberwachung["Überwachung"]
    end
  end
  subgraph ausgehend["Nur ausgehend, über das Gateway"]
    mail["E-Mail über M365"]
    push["Apple-Push"]
    sip["SIP-Anbieter"]
    sicherung["Sicherung, 2. Zone"]
    objekt["Objektspeicher, Freigabelinks"]
  end
  geraete -- Internet --> gateway
  buero -- Internet --> gateway
  laptops -- Internet --> gateway
  gateway -- privates Netz --> proxy
  proxy --> api
  proxy --> web
  proxy --> login
  api --> db
  api --> dateien
  worker --> db
  worker --> dateien
  api --> routen
  telefon --> api
  worker --> mail
  worker --> push
  worker --> objekt
  telefon --> sip
  db --> sicherung
```

iPhones, Büro und Laptops kommen nur über das VPN-Gateway ins private Netz. Von der App-VM gehen nur ausgehende Verbindungen weg.

**Dienste**

| Dienst                                           | Aufgabe                                                                                              |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------------- |
| VPN-Gateway (strongSwan, eigene kleine VM)       | IKEv2 für iPhones und iPads, Standortverbindung zum Büro                                             |
| Reverse Proxy (Caddy)                            | Verschlüsselte Verbindungen mit interner Zertifizierungsstelle, verteilt Anfragen                    |
| API (TypeScript, Fastify, Kysely)                | Geschäftslogik, eine Schnittstelle für Web und App, PDFs (Schadensbericht als PDF/A) und Exporte     |
| Worker (TypeScript)                              | E-Mails über Microsoft 365 (Graph API) mit PDF-Anhang, Push-Nachrichten, Warteschlange in PostgreSQL |
| Weboberfläche (TypeScript, React, Vite)          | Büro und Admin-Portal                                                                                |
| Login-Dienst (Keycloak)                          | Firmenkonten, Zwei-Faktor-Anmeldung                                                                  |
| PostgreSQL                                       | Alle Geschäftsdaten                                                                                  |
| Dateispeicher                                    | Fotos, Videos und PDFs auf einem eigenen Volume der VM                                               |
| Objektspeicher (Exoscale SOS, Zone Wien)         | Kopien von Videos für Freigabelinks, mit Ablauf und Widerruf (ADR 0026)                              |
| Routendienst (OSRM mit OpenStreetMap Österreich) | Kilometer zum Objekt                                                                                 |
| Telefonanlage (Asterisk-basiert)                 | Anrufe, Weiterleitung nach Bereitschaftsplan, Anrufmeldung an das CRM                                |
| Medienserver (LiveKit)                           | Funk: Sprache über WebRTC im privaten Netz, keine Aufzeichnung (ADR 0027)                            |
| Überwachung                                      | Erreichbarkeit, Auslastung, Fehlerprotokolle, Alarm aufs Handy                                       |

Die App-VM nimmt keine Verbindungen aus dem Internet an, das regeln Exoscale-Sicherheitsgruppen. Sie läuft ohne öffentliche Adresse und geht nur über das Gateway nach außen. Nach außen gehen nur E-Mails über Microsoft 365, Apple-Push, der SIP-Anschluss, die Sicherungen und die Kopien für Freigabelinks in den Objektspeicher.

**Code und Entwicklung**

- Ein Repo für alles (GitHub: pmaxai/kanalcrm, öffentlich, Code proprietär): API, Weboberfläche, iOS-App, gemeinsamer Schnittstellenvertrag und Infrastruktur.
- Die Schnittstelle ist als OpenAPI beschrieben. Daraus entstehen die TypeScript-Typen und der Swift-Code der App automatisch.
- Die App nutzt SwiftUI, ein eigenes Vektorformat für Markierungen ([ADR 0023](adr/0023-markierungen-als-vektoren.md)), eine lokale Datenbank für den Offline-Betrieb und Hintergrund-Uploads.
- Leitplanken für AI-Agents: Konventionen und Architekturentscheidungen stehen im Repo. Jeder PR durchläuft Typprüfung, Tests und Schnittstellentests. PRs bleiben klein und tragen die Abnahmekriterien ihres Issues. Sind alle Prüfungen grün, merged der Coding Agent selbst.
- Test- und Produktionsumgebung sind getrennt, beide nur über das VPN erreichbar.
- Auslieferung Server: Jeder Merge auf `main` legt fertige Container-Images in der privaten GitHub Container Registry ab. Die App-VM lädt sie über das Gateway; ein Neustart des Hostings bringt die neue Version. Datenbankmigrationen laufen beim Start automatisch.
- Auslieferung App: Die CI lädt jeden Build zu App Store Connect hoch. Testversionen kommen über TestFlight, im Betrieb kommt die App als private App über Apple Business Manager, und Mosyle installiert sie als verwaltete App. Nur so greift das App-VPN.

**Datensicherung**

Die ganze VM wird regelmäßig als Snapshot gesichert. Zusätzlich sichert das Team die Datenbank mit Restic; dafür wird die bestehende Restic-Sicherung eines anderen PostgreSQL-Servers angepasst.

Die Wiederherstellung wird regelmäßig getestet, nicht erst im Ernstfall.

## Netzwerk, Sicherheit und Datenschutz

iPhones und iPads erreichen das CRM über das eingebaute iOS-VPN (IKEv2) als App-VPN, das Büro über eine feste Standortverbindung. Dahinter prüft das CRM trotzdem bei jedem Aufruf Login und Rechte.

**Mobilgeräte**

- Die Geräte werden über Apple Business Manager als betreute Geräte eingerichtet. Das MDM verteilt App, VPN-Profil und ein Zertifikat pro Gerät.
- Apple unterstützt App-VPN mit dem eingebauten IKEv2-Client ([Apple](https://support.apple.com/guide/deployment/depae3d361d0)). Nur der Verkehr der CRM-App geht durch den Tunnel, Apple Karten und alles andere nicht.
- Ein App-VPN kann zusätzlich einzelne Adressen in Safari einschließen ([Apple](https://support.apple.com/guide/security/sec802e8ab55/web)). So öffnet ein iPad bei Bedarf auch die Weboberfläche.
- Ein gesperrtes Gerät verliert sein Zertifikat und wird über das MDM gelöscht.
- Das MDM ist Mosyle Business, ein Cloud-Dienst des US-Anbieters Mosyle. Hosting-Region und Auftragsverarbeitungsvertrag prüfen wir vor dem Start. Ein selbst betriebenes MDM müsste aus dem Internet erreichbar sein, weil Geräte es auch ohne VPN erreichen müssen.
- Vor dem Rollout testen wir mit zwei Geräten: Akku, Wiederverbindung nach Funkloch, Verbindungsaufbau bei Push und später Funk.

**MDM-Auswahl**

Entscheidend ist, dass das MDM ein App-VPN mit dem eingebauten IKEv2-Client einrichten und der CRM-App zuordnen kann. Apple unterstützt das grundsätzlich, nicht jedes MDM aber bietet es an.

| Anbieter                                                                                                                   | Stärken                                                                                                                                                                   | Zu prüfen                                                                                                                                                                        |
| -------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Jamf Pro](https://learn.jamf.com/r/en-US/jamf-pro-documentation-current/Setting_up_Per-App_Networking_for_Mobile_Devices) | Auf Apple spezialisiert, App-VPN wird pro App in der Verteilung zugeordnet                                                                                                | App-VPN mit IKEv2 gegen strongSwan im Testzeitraum bestätigen, Preis                                                                                                             |
| Mosyle Business                                                                                                            | Nur Apple, auf kleine Firmen ausgerichtet                                                                                                                                 | App-VPN mit IKEv2 im Testzeitraum bestätigen, Preis                                                                                                                              |
| [Microsoft Intune](https://learn.microsoft.com/en-us/mem/intune/configuration/vpn-setting-configure-per-app)               | Passt zu eurem Microsoft 365, verteilt IKEv2-Profile                                                                                                                      | Laut Microsoft kein App-VPN mit IKEv2 auf iOS, nur Geräte-VPN; Lizenz mit Intune nötig                                                                                           |
| [IKARUS mobile.management](https://www.ikarussecurity.com/en/?p=18104)                                                     | Österreichischer Anbieter, Daten auf Exoscale-Servern in Wien, unterstützt Apples Geräteregistrierung und App-Verteilung, Abrechnung pro Benutzer mit bis zu drei Geräten | App-VPN mit dem eingebauten IKEv2-Client ist nicht dokumentiert. Das eigene App-VPN von IKARUS basiert auf OpenVPN und bräuchte eine Zusatz-App. Bei IKARUS anfragen und testen. |

Entscheidung: Mosyle Business. Vor dem Rollout testen wir mit zwei Geräten, ob das App-VPN mit dem eingebauten IKEv2-Client zuverlässig läuft. Klappt das nicht, schickt ein Always-on-VPN den ganzen Geräteverkehr durch den Tunnel.

Schutzmaßnahmen bei Mosyle und Microsoft 365:

- Bei Mosyle liegen nur Geräte- und Mitarbeiterdaten, keine Kundendaten. Die Ortung eines Geräts ist nur für den Verlustfall vorgesehen.
- Admin-Konten bei Mosyle und Microsoft 365 nutzen Zwei-Faktor-Anmeldung, und nur wenige Personen haben sie.
- Ein VPN-Zertifikat allein öffnet nichts: Jeder API-Aufruf braucht ein Login über den eigenen Login-Dienst mit Zwei-Faktor-Anmeldung.
- Die Auftragsverarbeitungsverträge mit Mosyle und Microsoft stützen den Datentransfer auf den EU-US-Datenschutzrahmen und auf Standardvertragsklauseln als Rückfallebene.

**Büro und Laptops**

- Die Büro-Firewall hält eine dauerhafte IPsec-Verbindung zum Gateway. Büro-PCs erreichen das CRM direkt.
- Laptops außerhalb des Büros, z. B. in der Nachtbereitschaft, nutzen ebenfalls IKEv2 mit Gerätezertifikat.

**Schutzschichten**

- Öffentlich erreichbar ist nur der VPN-Port des Gateways. Freigabelinks zeigen auf Kopien im Objektspeicher von Exoscale, nicht auf das CRM (ADR 0026). Die App-VM nimmt aus dem VPN neben 443 nur die Sprach-Ports des Funks an (ADR 0027).
- Jede Anfrage an die API braucht ein gültiges Login. Rechte prüft der Server, nicht die App.
- Auch im privaten Netz läuft alles verschlüsselt.
- Volumes, Sicherungen und App-Daten auf dem Gerät sind verschlüsselt.
- Push-Nachrichten über Apple enthalten keine Kunden- oder Auftragsdaten. Die Berechtigung des CRM in Microsoft 365 ist auf das Büro-Postfach beschränkt, aus dem es sendet (Exchange „RBAC for Applications“), und nur der Worker kennt die Zugangsdaten.
- Sicherheitsupdates für VMs und Container laufen automatisch, Abhängigkeiten werden in jedem PR geprüft.

**Datenschutz**

- Ein Verzeichnis der Verarbeitungstätigkeiten und Auftragsverarbeitungsverträge mit Exoscale, Mosyle, Microsoft und SIP-Anbieter.
- Fotos in Wohnungen zeigen nur den Schaden, keine Personen. Der Auftrag weist darauf hin.
- Ein Löschkonzept legt pro Datenart die Aufbewahrungsfrist fest. Danach löscht das System automatisch.
- Ein Live-Standort der Techniker ist bewusst nicht vorgesehen. Status-Zeitstempel und eine mögliche Funk-Aufzeichnung können trotzdem als Kontrollmaßnahme gelten. Das lassen wir arbeitsrechtlich prüfen, bevor die ersten Mitarbeiter starten.

## Phasenplan

```mermaid
flowchart LR
  p1["Phase 1: Fundament<br/>Netz und Gateway<br/>iOS-VPN und MDM<br/>Login-Dienst<br/>Build und Deployment<br/>Datensicherung<br/>Regeln für Agents"]
  p2["Phase 2: Erste Version<br/>Kunden, Aufträge<br/>Disposition<br/>App, auch offline<br/>Fotos und Videos<br/>Unterschrift<br/>Rechnung, Prüfregeln<br/>Schadensbericht<br/>Export an BMD"]
  p3["Phase 3: Ausbau<br/>Mahnwesen<br/>Sammelrechnungen<br/>Telefonanlage<br/>Anruf öffnet Karte<br/>Versicherung direkt"]
  p4["Phase 4: Später<br/>Funk über die App<br/>Portal für Verwalter<br/>E-Rechnungsformate<br/>Umstieg auf GmbH"]
  p1 -->|"VPN-Test bestanden"| p2
  p2 -->|"Go-live: erste echte Einsätze"| p3
  p3 --> p4
```

Nach Phase 2 laufen echte Einsätze komplett über das CRM. Mahnwesen, Telefonanlage und Versicherungs-Direktabwicklung folgen in Phase 3, Funk und Portale danach.

## Offene Punkte

- [x] Preise: Gilt der Zuschlag von 70 % für Pauschale, Viertelstunden oder beides? Ab welcher Uhrzeit gilt "nachts"? Zählen die Kilometer einfach oder hin und zurück? Zuschlag gilt auf alles, ergo den nettogesamtbetrag. Nachts ist 18 bis 07 Uhr. Kilometer einfach.
- [x] Prüfkorb: Ab welchem Betrag muss das Büro freigeben? 400€
- [ ] Telefon: Kann die Hotline-Nummer auf eine VoIP-Anlage übertragen werden? Welcher SIP-Anbieter? Wäre das Ziel, aktuell noch nicht definiert.
- [x] MDM-Anbieter auswählen. Noch nicht definiert, bringe gerne Vorschläge.
- [x] Exoscale: Kann die App-VM ohne öffentliche Adresse laufen? Ja.
- [ ] Steuerberater: BMD bestätigen, Konten und Steuercodes für den Export bestätigen und die erste Exportdatei prüfen, Reverse Charge und Rechnungsaufteilung bei Versicherungsfällen klären.
- [x] Freigabelink: Wie lange gilt ein Link auf die Videos für Kunde und Versicherung, und wo läuft der Dienst, der dafür aus dem Internet erreichbar ist (#112)? Wählbar von 7 Tagen bis 1 Jahr, Vorgabe im Admin-Portal; die Kopien liegen im Objektspeicher von Exoscale in Wien, das CRM bleibt im VPN (ADR 0026).
- [ ] Anwalt: Auftrag mit Preisinfo (Rücktrittsrecht bei Aufträgen beim Kunden zuhause), Abtretungserklärung, AGB.
- [ ] Arbeitsrecht: Status-Zeitstempel. Funksprüche werden nicht aufgezeichnet und nicht protokolliert (Entscheidung vom 18.12.2026).
- [x] Kanalkamera: Welches Modell, und wie kommen die Videos aufs iPhone? Das Video wird in der Galerie bereitgestellt. Übertragung von Kamera aufs iPad ist ein anderes Projekt.
- [ ] Hausverwaltungen: Welche Angaben verlangen sie auf Rechnungen, z. B. Bestell- oder Objektnummer? Beide Felder gibt es im CRM schon (Bestellnummer verpflichtend am Kunden, Objektnummer der Hausverwaltung am Objekt).
- [x] Koordinaten für Objekte: Die Navigation läuft vorerst über die Adresse. Wie kommen Koordinaten dazu, ohne Adressen an einen fremden Dienst zu schicken, z. B. über das Adressregister des BEV? Aus dem Adressregister des BEV, das im CRM liegt (Entscheidung vom 16.12.2026, ADR 0020).
- [x] Mail-Dienst für den Versand von Rechnungen und Berichten wählen. M365 Graph API.
- [x] Login: Soll die Anmeldung über Microsoft 365 (Entra ID) laufen statt über einen eigenen Login-Dienst? Nein, da nicht jeder Mitarbeiter ein Microsoft Konto haben wird.
- [x] Zuschlag bei Einsätzen über 7 oder 18 Uhr hinweg: Zählt die Ankunftszeit, oder wird anteilig gerechnet? Der Arbeitsbeginn vor Ort entscheidet allein.
- [ ] Mosyle: Hosting-Region und Auftragsverarbeitungsvertrag (mit Standardvertragsklauseln) prüfen.
- [x] Login-Dienst: Keycloak (ADR 0011).
- [x] Apple: Mitgliedschaft im Apple Developer Program, Zugang zu App Store Connect und Apple Business Manager, API-Schlüssel für die CI. Alles eingerichtet, die App `com.antalyse.kanalcrm` ist angelegt, der API-Schlüssel liegt in den GitHub-Secrets.
- [x] GitHub: Das Repo ist öffentlich, Branch-Schutz und automatisches Löschen von Branches sind bewusst weggelassen (ADR 0010).

## Quellen

- [KanalMax: Preise, Leistungen, Einsatzgebiet](https://kanalmax.at/)
- [WKO: Kleinunternehmerregelung FAQ](https://www.wko.at/wien/steuern/kleinunternehmerregelung-oesterreich-faq)
- [WKO: Reinigung von Bauwerken als Bauleistung](https://www.wko.at/information-consulting/entsorgungs-ressourcenmanagement/uebergang-der-steuerschuld-bei-der-reinigung-von-bauwerken)
- [USP: Reverse Charge](https://www.usp.gv.at/themen/steuern-finanzen/umsatzsteuer-ueberblick/weitere-informationen-zur-umsatzsteuer/umsaetze-mit-auslandsbezug/reverse-charge.html)
- [WKO: Registrierkassenpflicht FAQ](https://www.wko.at/steuern/registrierkassenpflicht-faq)
- [EY: E-Rechnungspflicht in Österreich](https://www.ey.com/de_at/insights/tax/e-rechnungspflicht)
- [Apple: VPN und App-VPN in der Geräteverwaltung](https://support.apple.com/guide/deployment/depae3d361d0)
- [Apple: VPN-Sicherheit](https://support.apple.com/guide/security/sec802e8ab55/web)
- [GitHub: Geschützte Branches](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches)
- [GitHub: Abrechnung von GitHub Actions](https://docs.github.com/en/billing/managing-billing-for-github-actions/about-billing-for-github-actions)
- [GitHub: Schutz vor Zugangsdaten in öffentlichen Repos](https://github.blog/news-insights/product-news/keeping-secrets-out-of-public-repositories/)
- [Microsoft: App-VPN für iOS in Intune](https://learn.microsoft.com/en-us/mem/intune/configuration/vpn-setting-configure-per-app)
- [Jamf: App-Netzwerk für Mobilgeräte](https://learn.jamf.com/r/en-US/jamf-pro-documentation-current/Setting_up_Per-App_Networking_for_Mobile_Devices)
- [IKARUS: FAQ zu mobile.management](https://www.ikarussecurity.com/en/?p=18104)
