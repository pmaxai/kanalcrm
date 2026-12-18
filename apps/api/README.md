# API

TypeScript-Dienst mit Fastify und Kysely ([ADR 0012](../../docs/adr/0012-api-fastify-kysely.md)). Läuft im Stack hinter dem Reverse Proxy unter `/api`. Aus demselben Image läuft der Worker, der E-Mails über Microsoft 365 verschickt ([ADR 0015](../../docs/adr/0015-mailversand-worker.md)).

## Endpunkte

| Pfad                                                                         | Rollen                                                             | Zweck                                                                                                                       |
| ---------------------------------------------------------------------------- | ------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------- |
| `GET /health`                                                                | ohne Login                                                         | `ok`, wenn die Datenbank erreichbar ist, sonst `degraded` (503)                                                             |
| `GET /me`                                                                    | jede Anmeldung                                                     | Identität und Rollen; legt den Benutzer beim ersten Aufruf an                                                               |
| `GET /users`                                                                 | Admin                                                              | Alle Benutzer mit Rollen                                                                                                    |
| `PUT /users/{userId}/roles`                                                  | Admin                                                              | Rollen setzen; der letzte Admin bleibt Admin                                                                                |
| `GET /customers`                                                             | Dispatcher, Buchhaltung, Geschäftsführung                          | Kunden suchen (Name, Nummer, Telefon in jeder Schreibweise, E-Mail, Adresse, Kontaktpersonen)                               |
| `POST /customers`                                                            | Dispatcher, Techniker                                              | Kunden anlegen; Kundennummer ab 10001                                                                                       |
| `GET /customers/{customerId}`                                                | Dispatcher, Buchhaltung, Geschäftsführung                          | Kundenkarte mit Kontaktpersonen                                                                                             |
| `PUT /customers/{customerId}`                                                | Dispatcher                                                         | Kunden ändern, mit `version` gegen fremde Änderungen (409)                                                                  |
| `POST /customers/{customerId}/archive`, `…/restore`                          | Dispatcher                                                         | Archivieren und wiederherstellen, nie löschen                                                                               |
| `GET /properties`                                                            | Dispatcher, Buchhaltung, Geschäftsführung                          | Objekte suchen (Adresse, Bezeichnung, Objektnummer HV, Einheiten, Verwalter, Eigentümer); `customerId` filtert nach Kunde   |
| `POST /properties`                                                           | Dispatcher, Techniker                                              | Objekt mit Einheiten anlegen                                                                                                |
| `GET /properties/{propertyId}`                                               | Dispatcher, Buchhaltung, Geschäftsführung                          | Objektkarte mit Einheiten, Verwalter und Eigentümer                                                                         |
| `PUT /properties/{propertyId}`                                               | Dispatcher                                                         | Objekt und Einheiten ändern, mit `version` (409)                                                                            |
| `POST /properties/{propertyId}/archive`, `…/restore`                         | Dispatcher                                                         | Archivieren und wiederherstellen, nie löschen                                                                               |
| `GET /legal-entities`                                                        | Admin, Dispatcher, Buchhaltung, Geschäftsführung                   | Rechtsträger mit aktuellem Steuerstatus und nächster Rechnungsnummer                                                        |
| `POST /legal-entities`                                                       | Admin                                                              | Rechtsträger anlegen                                                                                                        |
| `GET /legal-entities/{legalEntityId}`                                        | Admin, Dispatcher, Buchhaltung, Geschäftsführung                   | Rechtsträger mit Zeiträumen, Lage und Außenstellen                                                                          |
| `PUT /legal-entities/{legalEntityId}`                                        | Admin                                                              | Ändern, mit `version` (409); Startnummer nur für Jahre ohne vergebene Nummer (409)                                          |
| `POST /legal-entities/{legalEntityId}/archive`, `…/restore`                  | Admin                                                              | Archivieren nimmt auch den Standard weg                                                                                     |
| `GET /price-lists`, `GET /price-lists/{priceListId}`                         | Admin, Dispatcher, Buchhaltung, Geschäftsführung                   | Preislisten mit Preisständen und dem heute gültigen                                                                         |
| `POST /price-lists`, `PUT /price-lists/{priceListId}`                        | Admin                                                              | Anlegen und ändern mit `version` (409); eine Standard-Preisliste                                                            |
| `POST /price-lists/{priceListId}/archive`, `…/restore`                       | Admin                                                              | Archivieren nimmt auch den Standard weg                                                                                     |
| `GET /jobs`                                                                  | Dispatcher, Buchhaltung, Geschäftsführung                          | Aufträge suchen; Filter `status` (mehrfach), `urgency`, `customerId`, `propertyId`, `unplanned`                             |
| `POST /jobs`                                                                 | Dispatcher, Techniker                                              | Auftrag anlegen; Nummer `A-2026-0001`, ohne `legalEntityId` der Standard-Rechtsträger                                       |
| `GET /jobs/{jobId}`                                                          | Dispatcher, Buchhaltung, Geschäftsführung                          | Auftragskarte mit allen Rollen                                                                                              |
| `PUT /jobs/{jobId}`                                                          | Dispatcher                                                         | Ändern mit `version`; verrechnete und stornierte Aufträge nicht (409)                                                       |
| `POST /jobs/{jobId}/status`                                                  | Dispatcher                                                         | Status wechseln nach festen Übergängen, Stornieren mit Grund                                                                |
| `GET /jobs/{jobId}/history`                                                  | Dispatcher, Buchhaltung, Geschäftsführung                          | Verlauf aus dem Audit-Log                                                                                                   |
| `GET /visits?from=…&to=…`                                                    | Dispatcher, Buchhaltung, Geschäftsführung                          | Dispositionsplan: geplante Einsätze im Zeitraum (höchstens 15 Tage) mit Auftrag und Überschneidungen                        |
| `GET /my-visits?from=…&to=…`                                                 | Techniker                                                          | Eigene Einsätze (höchstens 15 Tage) für vor Ort, mit Preisen, Abrechnung und Kilometervorschlag                             |
| `GET /jobs/{jobId}/visits`                                                   | Dispatcher, Buchhaltung, Geschäftsführung                          | Einsätze eines Auftrags mit Besetzung und Überschneidungen                                                                  |
| `POST /jobs/{jobId}/visits`                                                  | Dispatcher, Techniker                                              | Einsatz planen; Techniker nur als Folgetermin für sich selbst; setzt einen offenen Auftrag auf „Geplant“                    |
| `PUT /visits/{visitId}`                                                      | Dispatcher                                                         | Einsatz ändern mit `version` (409)                                                                                          |
| `POST /visits/{visitId}/cancel`                                              | Dispatcher                                                         | Einsatz absagen, optional mit Grund; ohne geplanten Einsatz geht der Auftrag zurück auf „Offen“                             |
| `POST /visits/{visitId}/progress`                                            | Techniker der Besetzung                                            | Unterwegs, vor Ort, abgeschlossen; beim Abschluss entsteht die Rechnung                                                     |
| `GET /visits/{visitId}/billing`                                              | Dispatcher, Buchhaltung, Geschäftsführung, Techniker der Besetzung | Abrechnung des Einsatzes mit berechneten Positionen                                                                         |
| `PUT /visits/{visitId}/billing`                                              | Dispatcher, Techniker der Besetzung                                | Arbeitszeit, Ergebnis, Kilometer und freie Positionen erfassen, mit `version` des Einsatzes (409)                           |
| `GET /visits/{visitId}/report`                                               | Dispatcher, Buchhaltung, Geschäftsführung, Techniker der Besetzung | Bericht des Einsatzes; `recorded: false`, solange keiner erfasst ist                                                        |
| `PUT /visits/{visitId}/report`                                               | Dispatcher, Techniker der Besetzung                                | Bericht erfassen, mit `version` des Berichts (409); Pflicht vor dem Abschluss                                               |
| `GET /report-catalog`, `PUT`                                                 | alle Rollen lesen, Admin ändert                                    | Berichtsvorlagen: Ursachen, Verfahren, Textbausteine                                                                        |
| `GET /visits/{visitId}/media`                                                | Dispatcher, Buchhaltung, Geschäftsführung, Techniker der Besetzung | Fotos und Videos des Einsatzes ohne entfernte                                                                               |
| `POST /visits/{visitId}/media`                                               | Techniker der Besetzung                                            | Foto oder Video mit Prüfsumme anmelden; Videos bis 2 GB und bis zur Rechnung, sonst 409                                     |
| `PUT /media/{mediaId}/content`                                               | Techniker der Besetzung                                            | Original eines Fotos hochladen (bis 30 MB); falsche Größe oder Prüfsumme 422                                                |
| `GET /media/{mediaId}/content`                                               | wie Fotos des Einsatzes                                            | Original unverändert                                                                                                        |
| `POST /media/{mediaId}/tickets`                                              | `upload`: Techniker der Besetzung; `view`: wie Fotos des Einsatzes | Ticket statt Zugriffstoken (ADR 0025): Upload 7 Tage, solange das Original fehlt; Abspielen 4 Stunden                       |
| `PUT /media-tickets/{ticket}/content`                                        | ohne Anmeldung, mit Upload-Ticket                                  | Original hochladen, bis 2 GB, geprüft beim Empfang; 413 zu groß, 422 falsche Prüfsumme, 404 Ticket ungültig                 |
| `GET /media-tickets/{ticket}/content`                                        | ohne Anmeldung, mit View-Ticket                                    | Original abspielen, auch in Teilbereichen (`Range`); `download=true` als Anhang                                             |
| `GET /visits/{visitId}/video-shares`                                         | Dispatcher, Buchhaltung, Geschäftsführung, Techniker der Besetzung | Freigabelinks des Einsatzes mit Mails; Techniker ohne Adressen                                                              |
| `POST /visits/{visitId}/video-shares`                                        | Dispatcher, Buchhaltung, Techniker der Besetzung                   | Link auf hochgeladene Videos, Gültigkeit wählbar; mit Empfänger gleich per Mail, Techniker nur an den Kunden                |
| `POST /video-shares/{shareId}/mails`                                         | Dispatcher, Buchhaltung, Techniker der Besetzung                   | Link an Kunde, Versicherung oder andere Adresse schicken; Techniker nur an den Kunden                                       |
| `POST /video-shares/{shareId}/revoke`                                        | Dispatcher, Buchhaltung, Techniker der Besetzung                   | Link widerrufen; wartende Mails gehen nicht hinaus, der Worker löscht die Kopien                                            |
| `GET /video-share-settings`, `PUT`                                           | alle Rollen lesen, Admin ändert                                    | Vorausgewählte Gültigkeit und ob der Objektspeicher eingerichtet ist                                                        |
| `GET /radio`                                                                 | Dispatcher, Techniker                                              | Funk eingerichtet, Adresse des Medienservers, wer den Funk eingeschaltet hat; kein Verlauf                                  |
| `POST /radio/channels/{channelId}/token`                                     | Dispatcher, Techniker                                              | Zugang zum Kanal für 10 Minuten: hören und mit dem Mikrofon sprechen                                                        |
| `POST /radio/channels/{channelId}/listeners`                                 | Techniker                                                          | Funk am Gerät einschalten: Push-Token für Apples Push-to-Talk; gibt den Schlüssel für den Funk zurück (ADR 0028)            |
| `DELETE /radio/channels/{channelId}/listeners/{pushToken}`                   | Techniker                                                          | Funk am eigenen Gerät ausschalten                                                                                           |
| `POST /radio/channels/{channelId}/wake`                                      | Dispatcher, Techniker                                              | Zu sprechen beginnen: weckt die anderen Geräte, nur mit dem Namen des Sprechers                                             |
| `POST /radio/device/token`                                                   | ohne Anmeldung, mit Schlüssel für den Funk                         | Zugang zum Kanal für das gesperrte iPhone; 404, wenn Schlüssel unbekannt oder die Rolle Techniker fehlt                     |
| `POST /radio/device/wake`                                                    | ohne Anmeldung, mit Schlüssel für den Funk                         | Zu sprechen beginnen vom Sperrbildschirm; 404 wie oben                                                                      |
| `POST /radio/device/leave`                                                   | ohne Anmeldung, mit Schlüssel für den Funk                         | Funk am Gerät ausschalten, auch nach dem Abmelden; der Schlüssel gilt danach nicht mehr                                     |
| `POST /media/{mediaId}/remove`                                               | Dispatcher, Techniker der Besetzung                                | Foto mit Grund entfernen; Original bleibt                                                                                   |
| `PUT /media/{mediaId}/annotation`                                            | Techniker der Besetzung                                            | Markierungen als eigene Ebene setzen; nur, was vor dem Abschluss entstand; leer entfernt sie                                |
| `GET /visits/{visitId}/documents`                                            | Dispatcher, Buchhaltung, Geschäftsführung                          | Unterschriebene Arbeitsberichte, neueste Fassung zuerst; ältere als ersetzt markiert                                        |
| `POST /visits/{visitId}/documents`                                           | Techniker der Besetzung                                            | Unterschriebenes PDF anmelden: Prüfsumme, Unterschriften, Bruttosumme; nur vor dem Abschluss entstanden                     |
| `PUT /documents/{documentId}/content`                                        | Techniker der Besetzung                                            | Das PDF vom iPhone, höchstens 10 MB; Prüfsumme geprüft, unverändert abgelegt                                                |
| `GET /documents/{documentId}/content`                                        | Dispatcher, Buchhaltung, Geschäftsführung                          | Das unterschriebene PDF                                                                                                     |
| `GET /legal-texts`                                                           | Admin                                                              | Texte für Auftrag und Abtretung in allen Fassungen, mit Freigabe                                                            |
| `POST /legal-texts/{kind}`                                                   | Admin                                                              | Neue Fassung (`order`, `assignment`) mit Bestätigungen zum Ankreuzen; noch nicht freigegeben                                |
| `POST /legal-texts/{kind}/{version}/release`                                 | Admin                                                              | Fassung freigeben; gilt für Einsätze, bei denen der Techniker danach vor Ort ankommt                                        |
| `GET /visits/{visitId}/damage-reports`                                       | Dispatcher, Buchhaltung, Geschäftsführung                          | Fassungen des Schadensberichts, neueste zuerst; ob und wann gesendet                                                        |
| `GET /damage-reports/{damageReportId}/pdf`                                   | Dispatcher, Buchhaltung, Geschäftsführung                          | Schadensbericht als PDF/A-3b, bis zu 16 Fotos verkleinert, alle mit Prüfsumme                                               |
| `POST /damage-reports/{damageReportId}/mails`                                | Dispatcher, Buchhaltung                                            | Fassung per E-Mail an den Rechnungsempfänger (`customer`) oder das Schadenpostfach (`insurer`)                              |
| `POST /visits/{visitId}/invoice`                                             | Dispatcher, Buchhaltung                                            | Rechnung aus der Abrechnung ausstellen: Nummer, Kopie aller Angaben, Umsatzsteuer nach Rechtsträger                         |
| `GET /invoices`, `GET /invoices/{invoiceId}`                                 | Dispatcher, Buchhaltung, Geschäftsführung                          | Rechnungen, neueste zuerst, optional `jobId`; mit bezahltem und offenem Betrag; `open=true` nur offene Posten               |
| `GET /invoices/{invoiceId}/pdf`                                              | Dispatcher, Buchhaltung, Geschäftsführung                          | Rechnung als PDF mit Bezahl-QR-Code, nur aus den festgeschriebenen Angaben                                                  |
| `POST /invoices/{invoiceId}/cancel`                                          | Buchhaltung                                                        | Stornorechnung mit eigener Nummer und Grund; gibt die Abrechnung wieder frei                                                |
| `GET /invoices/{invoiceId}/payments`                                         | Dispatcher, Buchhaltung, Geschäftsführung                          | Zahlungen einer Rechnung                                                                                                    |
| `POST /invoices/{invoiceId}/payments`, `DELETE /payments/{paymentId}`        | Buchhaltung                                                        | Zahlung erfassen, falsch erfasste entfernen, solange nicht übergeben                                                        |
| `GET /dunning/due`                                                           | Buchhaltung, Geschäftsführung                                      | Rechnungen, bei denen heute eine Mahnstufe fällig ist, und solche für Inkasso oder Anwalt                                   |
| `GET /invoices/{invoiceId}/dunning-notices`, `GET /dunning-notices/{id}/pdf` | Dispatcher, Buchhaltung, Geschäftsführung                          | Erinnerungen und Mahnungen einer Rechnung, als PDF mit Bezahl-QR-Code                                                       |
| `POST /invoices/{invoiceId}/dunning-notices`                                 | Buchhaltung                                                        | Nächste fällige Stufe als unveränderlichen Beleg erstellen                                                                  |
| `PUT /invoices/{invoiceId}/dunning-hold`, `DELETE …`                         | Buchhaltung                                                        | Mahnsperre mit Grund und Enddatum (höchstens 180 Tage) setzen oder aufheben                                                 |
| `GET /dunning-settings`, `PUT /dunning-settings`                             | Admin                                                              | Fristen, Zinsen, Pauschale und Basiszinssätze                                                                               |
| `GET /accounting-exports`, `GET /accounting-exports/pending?month=`          | Buchhaltung, Geschäftsführung                                      | Bisherige Exporte an den Steuerberater, und was ein Export bis zum Monatsende enthielte                                     |
| `POST /accounting-exports`                                                   | Buchhaltung                                                        | Export bis zum Ende eines Monats erstellen; nimmt alles, was noch nicht übergeben ist                                       |
| `GET /accounting-exports/{exportId}/zip`                                     | Buchhaltung, Geschäftsführung                                      | ZIP mit BMD-Buchungsdatei, Rechnungsausgangsbuch, Zahlungen und Rechnungs-PDFs                                              |
| `GET /export-settings`, `PUT /export-settings`                               | Admin                                                              | Sammelkonto, Erlöskonten, Bankkonto und Steuercodes für die BMD-Buchungsdatei                                               |
| `GET /small-business-limits?year=`                                           | Buchhaltung, Geschäftsführung, Admin                               | Jahresumsatz je Rechtsträger gegen die Kleinunternehmergrenze, mit Vorjahr und Stufe der Warnung                            |
| `GET /collective-invoices/pending?month=`                                    | Buchhaltung, Geschäftsführung                                      | Einsätze von Kunden mit Sammelrechnung bis Monatsende, je Rechtsträger, Kunde, Objekt und Umsatzsteuer-Status               |
| `POST /collective-invoices`                                                  | Buchhaltung                                                        | Sammelrechnung einer Gruppe ausstellen und per E-Mail schicken                                                              |
| `GET /insurers`, `GET /insurers/{insurerId}`                                 | Dispatcher, Buchhaltung, Geschäftsführung                          | Versicherer mit Schadenpostfach und Anforderungen an den Bericht                                                            |
| `POST /insurers`, `PUT /insurers/{insurerId}`                                | Dispatcher, Buchhaltung                                            | Versicherer anlegen und ändern (mit `version`)                                                                              |
| `PUT /jobs/{jobId}/insurance-claim`, `DELETE …`                              | Dispatcher, Buchhaltung                                            | Versicherungsfall des Auftrags erfassen, ändern, entfernen                                                                  |
| `GET /legal-entities/{legalEntityId}/external-revenues`, `PUT …/{year}`      | Admin                                                              | Umsatz außerhalb des CRM je Jahr, zählt zur Kleinunternehmergrenze                                                          |
| `POST /invoices/{invoiceId}/release`, `…/discard`                            | Dispatcher, Buchhaltung                                            | Entwurf aus dem Prüfkorb ausstellen oder verwerfen                                                                          |
| `GET /review-rules`, `PUT /review-rules`                                     | Admin                                                              | Prüfregeln ein- und ausschalten, Schwellwert in Cent                                                                        |
| `GET /mails`                                                                 | Dispatcher, Buchhaltung, Geschäftsführung                          | Rechnungs- und Terminmails mit Stand des Versands, optional `jobId` oder `invoiceId`; sagt, ob der Versand eingerichtet ist |
| `POST /invoices/{invoiceId}/mails`                                           | Dispatcher, Buchhaltung                                            | Rechnung noch einmal per E-Mail an eine Adresse; beim Ausstellen geht sie automatisch an den Rechnungsempfänger             |
| `GET /mail-templates`, `PUT /mail-templates/{kind}`, `DELETE …`              | Admin                                                              | Mailtexte mit Platzhaltern ändern oder auf den Standard zurücksetzen; unbekannte Platzhalter ergeben 400                    |
| `GET /technicians`                                                           | Admin, Dispatcher, Buchhaltung, Geschäftsführung                   | Benutzer mit der Rolle Techniker                                                                                            |
| `GET /teams`, `POST /teams`, `PUT /teams/{teamId}`, `DELETE /teams/{teamId}` | Lesen Admin und Dispatcher, schreiben Admin                        | Teams als Vorlage für die Besetzung                                                                                         |

## Eingaben und Fehler

Eingaben prüft Zod in `src/<bereich>/input.ts`, mit deutschen Meldungen. Bei 400 nennt `errors` jedes Feld als JSON Pointer mit einer Meldung, aber nie den eingegebenen Wert. Telefonnummern bringt `libphonenumber-js` ins internationale Format (`src/phone.ts`). Datensätze mit `version` lehnen das Speichern einer veralteten Fassung mit 409 ab.

## Zeiträume und Rechnungsnummern

Umsatzsteuer-Status und Bankverbindungen eines Rechtsträgers haben nur ein „gültig ab“. Jeder Eintrag gilt bis zum Tag vor dem nächsten; `validOn` in `src/time.ts` findet den gültigen. Tage und Jahre zählen in Wiener Zeit, gespeichert wird in UTC.

Rechnungsnummern vergibt nur `issueInvoiceNumber` in `src/legal-entities/invoice-numbers.ts`, innerhalb der Transaktion der Rechnung: Die Zeilensperre reiht gleichzeitige Rechnungen hintereinander, und eine abgebrochene Transaktion gibt ihre Nummer zurück. So bleiben die Nummern lückenlos.

Rechnungen entstehen in `src/invoices/issue.ts`: erst als Entwurf mit allen kopierten Angaben, dann bekommen sie in derselben Transaktion ihre Nummer. Ab der Nummer verweigern Trigger in der Datenbank jede Änderung an Rechnung und Positionen, außer dem Wechsel von ausgestellt auf storniert. `settleJob` setzt einen erledigten Auftrag auf „Verrechnet“, sobald jeder abgerechnete Einsatz eine Rechnung hat. Greift eine Prüfregel (`src/invoices/review.ts`), bleibt der Entwurf ohne Nummer im Prüfkorb (`in_review`), bis jemand freigibt (`issueDraft`) oder verwirft.

Das PDF setzt `src/invoices/pdf.ts` mit pdfkit (A4, Anschriftfeld nach DIN 5008 Form B, Standardschrift Helvetica). Den Bezahl-QR-Code nach EPC069-12 (Version 002, UTF-8) baut `src/invoices/epc-qr.ts`; Tests lesen den Text des PDFs mit unpdf.

Preise kommen aus dem Preisstand, der am Tag der Auftragsanlage gilt. Beim ersten Erfassen der Abrechnung hält der Einsatz die Konditionen des Rechnungsempfängers fest (`conditionsFor` in `src/billing/routes.ts`): dessen eigene Preisliste, sonst die Standard-Preisliste (`visit.price_list_id`), und einen Abschlag (`visit.discount_percent`). `calculate` in `src/billing/calculate.ts` rechnet die Positionen; den Zuschlag bestimmt allein der Arbeitsbeginn in Wiener Zeit, Feiertage kommen aus `src/holidays.ts`. Beträge sind ganze Cent, Prozente werden kaufmännisch gerundet (`percentOf`).

Einsätze beginnen im 15-Minuten-Raster und dauern ein Vielfaches von 15 Minuten. Der Server rechnet in UTC; die Weboberfläche plant und zeigt in Wiener Zeit. Überschneidungen findet `conflicts` in `src/visits/routes.ts` bei jedem Lesen neu: Sie werden gemeldet, nicht verhindert.

## Rechte

Jede Route nennt in `config.roles`, wer sie aufrufen darf: `'any'` für jede Anmeldung oder eine Liste von Rollen. Fehlt die Angabe, startet die API nicht. Der Vertrag nennt dieselben Rollen in `x-roles`; ein Test gleicht beides ab ([ADR 0014](../../docs/adr/0014-rollen-im-crm.md)). Ohne passende Rolle antwortet die API mit 403.

Den ersten Admin legt `CRM_INITIAL_ADMINS` fest (Benutzernamen, durch Komma getrennt), aber nur, solange es noch keinen Admin gibt.

Die vollständige Beschreibung steht im [Vertrag](../../packages/contracts/openapi.yaml).

## Mailversand

Wird eine Rechnung oder Stornorechnung ausgestellt, legt `src/mail/invoice-mail.ts` in derselben Transaktion eine E-Mail an die Adresse des Rechnungsempfängers in die Tabelle `outgoing_mail`, sofern es eine gibt und `MAIL_SENDER` gesetzt ist. Betreff und Text samt Signatur des Rechtsträgers entstehen dabei aus dem Mailtext, den der Admin eingestellt hat (Tabelle `mail_template`), sonst aus dem Standardtext in `src/mail/templates.ts`.

Den Schadensbericht hält `src/damage-reports/` in Fassungen fest (Tabelle `damage_report`): `content.ts` kopiert Auftrag, Parteien, Versicherungsfall, Bericht und die Liste der Fotos, `versions.ts` legt mit der Rechnung die erste Fassung an und danach eine neue, sobald sich Bericht, Fotos oder Versicherungsfall ändern. Die Rechnungsmail nimmt die neueste Fassung jedes Einsatzes mit, bei einem Versicherungsfall geht die erste Fassung allein an das Schadenpostfach. `pdf.ts` macht daraus ein PDF/A-3b mit eingebetteter Schrift (DejaVu Sans); die Fotos kommen als Vorschau aus `MEDIA_DIR/previews`, die `src/media/preview.ts` beim Hochladen einmal verkleinert.

Wird ein künftiger Einsatz geplant, verschoben (Beginn oder Dauer) oder abgesagt, legt `src/mail/visit-mail.ts` E-Mails an Auftraggeber und Ansprechpartner vor Ort an, je Adresse eine. Sie warten zwei Minuten (`APPOINTMENT_HOLD_MS`); eine neuere Terminmail für denselben Einsatz und dieselbe Adresse ersetzt eine wartende (`superseded`) und nennt den zuletzt mitgeteilten Termin. Eine Terminmail, die erst nach Terminbeginn dran wäre, verfällt (`expired`).

Der Worker lädt außerdem das Adressregister des BEV ([ADR 0020](../../docs/adr/0020-koordinaten-adressregister.md)): Einmal pro Stunde sieht er nach, ob unter `ADDRESS_REGISTER_DIR` ein neuer, vollständiger Stichtag liegt (`src/addresses/register.ts`), liest `ADRESSE.csv` und `STRASSE.csv` (`src/addresses/bev.ts`), rechnet die Koordinaten nach WGS84 um (`src/addresses/mgi.ts`) und schaltet nach dem Laden auf den neuen Bestand um. Danach sucht er die Lage aller Objekte, Firmensitze und Außenstellen neu (`refreshLocations`). Die API sucht beim Anlegen und Ändern sofort; `src/addresses/normalize.ts` macht Schreibweisen von Straßen vergleichbar.

Die Kilometer der Einsätze rechnet der Routendienst ([ADR 0021](../../docs/adr/0021-routendienst-osrm.md)) unter `ROUTING_URL`; ohne den Wert bleibt die Berechnung aus. `src/distances/osrm.ts` fragt OSRM nur mit Koordinaten und rundet kaufmännisch auf ganze Kilometer, `src/distances/visits.ts` hält je Einsatz Kilometer und die Koordinaten, aus denen sie entstanden sind. Die API rechnet beim Planen und Ändern eines Einsatzes sofort, der Worker jede Runde, was fehlt oder veraltet ist (`refreshRoutes`); nach erfasster Abrechnung nicht mehr.

Der Worker (`src/worker.ts`, im Stack der Dienst `worker`) holt fällige E-Mails mit `FOR UPDATE SKIP LOCKED` (`src/mail/worker.ts`), hängt die PDFs an und sendet über Microsoft Graph (`src/mail/graph.ts`). Haben alle Anhänge zusammen mehr als 2,5 MB, gehen Schadensberichte, die nicht mehr passen, in eigenen E-Mails an dieselbe Adresse ([ADR 0022](../../docs/adr/0022-schadensbericht-pdf-a.md)). Vorübergehende Fehler wiederholt er nach 1, 2, 4, 8, 16, 32 und 60 Minuten, nach acht Versuchen ist die E-Mail fehlgeschlagen. Fehlertexte und Log enthalten nur Status und Fehlercode, nie Adressen oder Text.

## Mahnwesen

`src/dunning/stages.ts` bestimmt die nächste Stufe aus Fälligkeit, verschickten Stufen und Fristen. `src/dunning/interest.ts` rechnet Verzugszinsen Tag für Tag auf den jeweils offenen Betrag, fasst gleiche Tage zu Abschnitten zusammen und rundet jeden Abschnitt kaufmännisch auf ganze Cent; ein Tag ist ein 365stel Jahr. `src/dunning/notices.ts` schreibt die Stufe mit allen Beträgen und Adressen als Beleg in `dunning_notice`, den ein Trigger unveränderlich hält, und legt mit `src/mail/dunning-mail.ts` eine E-Mail an den Rechnungsempfänger an; der Worker hängt Mahnung und Rechnung als PDF an. Briefkopf, Bezahlblock und Fußzeile teilen Rechnungen und Mahnungen in `src/documents/letter.ts`.

## Export an den Steuerberater

`src/export/accounting.ts` nimmt beim Erstellen alle Rechnungen mit Nummer und alle Zahlungen bis zum Monatsende, die noch in keinem Export sind, und trägt sie in `accounting_export_item` ein; eindeutige Indizes verhindern, dass etwas zweimal übergeben wird, und eine Sperre auf `export_settings` lässt nur einen Export zugleich entstehen. Die Konten werden mit dem Export gespeichert. Das ZIP entsteht bei jedem Download neu aus den unveränderlichen Rechnungen und Zahlungen, mit festen Zeitstempeln, und ist deshalb jedes Mal dieselbe Datei. `src/export/files.ts` schreibt die CSV-Dateien: Strichpunkt, Dezimalkomma ohne Tausenderpunkt, `TT.MM.JJJJ`, UTF-8 mit Byte Order Mark und CR LF, damit Excel und BMD sie lesen. Das ZIP schreibt `fflate`.

## Sammelrechnung

Eine Sammelrechnung (`src/invoices/collective.ts`) ist eine Rechnung mit `billing_month` statt Auftrag und Einsatz; `invoice_section` hält je Einsatz Datum, Auftrag, Top, Bestellnummer, Auftraggeber und Zwischensumme, `invoice_line.section` ordnet die Positionen zu. Abschnitte sind wie Positionen ab der Nummer unveränderlich (derselbe Trigger). Beim Ausstellen sperrt die API die Einsätze der Gruppe und liest sie danach neu, damit kein Einsatz in zwei Rechnungen kommt. Wer zu einer Rechnung gehört, findet `invoiceOfVisit` über den Einsatz der Rechnung oder ihre Abschnitte; Rechnungsempfänger und E-Mail kommen bei Sammelrechnungen über den Auftrag des ersten Abschnitts, weil alle denselben Rechnungsempfänger haben.

## Kleinunternehmergrenze

`src/vat/small-business-limit.ts` zählt je Rechtsträger und Kalenderjahr alle Rechnungen und Stornorechnungen mit Nummer nach Leistungsdatum, brutto, plus `external_revenue`. Bevor eine Rechnung ohne Umsatzsteuer ihre Nummer bekommt, beim Ausstellen und beim Freigeben aus dem Prüfkorb, prüft `checkSmallBusinessLimit` Vorjahr und laufendes Jahr. Liegt das Vorjahr über 55.000 € oder läge das Jahr mit der Rechnung über 60.500 €, antwortet die API mit 409, und es entsteht weder Entwurf noch Nummer. Eine Sperre auf den Rechtsträger (`FOR NO KEY UPDATE`) verhindert, dass zwei gleichzeitige Rechnungen beide unter der Grenze durchrutschen. Die Grenzen stehen als Konstanten im Code; ändert der Gesetzgeber sie, ist das eine Codeänderung.

## Aufbau

| Datei            | Inhalt                                                 |
| ---------------- | ------------------------------------------------------ |
| `src/main.ts`    | Start: Konfiguration, Migrationen, Server              |
| `src/worker.ts`  | Start des Workers: Mailversand, Adressregister         |
| `src/addresses/` | Adressregister des BEV: Import, Umrechnung, Suche      |
| `src/mail/`      | Warteschlange, Mailtexte, Microsoft Graph              |
| `src/export/`    | Export an den Steuerberater: Auswahl, CSV, ZIP         |
| `src/vat/`       | Kleinunternehmergrenze und Umsatz außerhalb des CRM    |
| `src/insurers/`  | Versicherer und Versicherungsfall am Auftrag           |
| `src/app.ts`     | Routen, Login-Prüfung für jede nicht öffentliche Route |
| `src/auth.ts`    | Prüfung der Keycloak-Tokens                            |
| `src/config.ts`  | Umgebungsvariablen, geprüft beim Start                 |
| `src/routes/`    | Endpunkte, je Bereich eine Datei                       |
| `src/roles.ts`   | Rollen und Rechteprüfung                               |
| `src/audit.ts`   | Einträge ins Audit-Log                                 |
| `src/db/`        | Datenbankzugang, Tabellentypen, Migrationen            |
| `test/`          | Tests mit eingebettetem PostgreSQL und Vertragsprüfung |

## Neuer Endpunkt

1. Endpunkt im Vertrag `packages/contracts/openapi.yaml` beschreiben.
2. `pnpm contracts:generate` erzeugt die Typen.
3. Route in einem Modul unter `src/routes/` umsetzen und in `src/app.ts` eintragen. Rollen in `config.roles` wie im Vertrag (`x-roles`); `config: { public: true }` nur für Routen ohne Login.
   Änderungen an Aufträgen, Rechnungen, Dokumenten und Stammdaten in derselben Transaktion mit `writeAudit` protokollieren.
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
| `MAIL_SENDER`                                  | nein    | Büro-Postfach für den Mailversand; leer = keine E-Mails            |
| `ROUTING_URL`                                  | nein    | Routendienst, z. B. `http://routing:5000`; leer = keine Kilometer  |
| `MEDIA_DIR`                                    | nein    | Originale der Fotos; Standard `/data/media`                        |
| `SHARE_BUCKET_URL`                             | nein    | Bucket für Freigabelinks (ADR 0026); leer = keine Freigabelinks    |
| `RADIO_API_KEY`, `RADIO_API_SECRET`            | nein    | Medienserver für den Funk (ADR 0027); leer = kein Funk             |
| `APNS_KEY_ID`, `APNS_TEAM_ID`                  | nein    | Apples Push-to-Talk; leer = iPhones werden nicht geweckt           |
| `APNS_PRIVATE_KEY`                             | mit Key | APNs-Schlüssel (.p8) als Base64, siehe `infra/README.md`           |
| `APNS_TOPIC`, `APNS_URL`                       | nein    | Standard `com.antalyse.kanalcrm.voip-ptt` und Apples Adresse       |

Der Worker braucht die Datenbank wie die API, dazu:

| Variable                                                 | Pflicht           | Bedeutung                                                            |
| -------------------------------------------------------- | ----------------- | -------------------------------------------------------------------- |
| `MAIL_SENDER`                                            | nein              | Büro-Postfach; leer = der Worker sendet nichts                       |
| `MAIL_TENANT_ID`, `MAIL_CLIENT_ID`, `MAIL_CLIENT_SECRET` | mit `MAIL_SENDER` | App-Registrierung in Entra ID, siehe `infra/README.md`               |
| `MAIL_LOGIN_URL`, `MAIL_GRAPH_URL`                       | nein              | Nur für Tests gegen eine Attrappe; Standard sind Microsofts Adressen |
| `WORKER_POLL_SECONDS`, `LOG_LEVEL`                       | nein              | Standard 5 Sekunden, info                                            |
| `ADDRESS_REGISTER_DIR`                                   | nein              | Stichtage des Adressregisters; Standard `/data/address-register`     |
| `ROUTING_URL`                                            | nein              | Routendienst wie bei der API; leer = keine berechneten Kilometer     |
| `MEDIA_DIR`                                              | nein              | Fotos für Schadensberichte, nur lesend; Standard `/data/media`       |
| `SHARE_BUCKET_URL`                                       | nein              | Bucket wie bei der API; leer = der Worker kopiert keine Videos       |
| `SHARE_ACCESS_KEY`, `SHARE_SECRET_KEY`                   | mit Bucket        | Schlüssel einer Rolle nur für diesen Bucket, siehe `infra/README.md` |
| `SHARE_REGION`                                           | nein              | Zone des Objektspeichers; Standard `at-vie-1`                        |
