# Glossar

Fachbegriffe auf Deutsch, ihre Namen im Code und was sie bedeuten. Fehlt ein Begriff, kommt er im selben PR dazu, der ihn einführt.

| Fachbegriff              | Im Code                    | Bedeutung                                                                                                                                        |
| ------------------------ | -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Rechtsträger             | `LegalEntity`              | Firma, die Aufträge annimmt und Rechnungen stellt (Einzelunternehmen, GmbH)                                                                      |
| Rechtsform               | `legalForm`                | `sole_proprietorship`, `registered_sole_proprietorship` (e.U.), `limited_company` (GmbH), `general_partnership` (OG), `limited_partnership` (KG) |
| Firmenbuchnummer         | `companyRegisterNumber`    | Nummer im Firmenbuch, z. B. FN 123456a                                                                                                           |
| Firmenbuchgericht        | `companyRegisterCourt`     | Gericht, das das Firmenbuch führt                                                                                                                |
| Umsatzsteuer-Status      | `VatStatus`                | `small_business` (Kleinunternehmer) oder `standard` (Regelbesteuerung)                                                                           |
| Bankverbindung           | `BankAccount`              | IBAN, BIC und Bank eines Rechtsträgers, mit „gültig ab“                                                                                          |
| Gültig ab                | `validFrom`                | Erster Tag eines Zeitraums; er gilt bis zum Tag vor dem nächsten                                                                                 |
| Standard-Zahlungsziel    | `defaultPaymentTermDays`   | Zahlungsziel des Rechtsträgers für Kunden ohne eigenes                                                                                           |
| Standard-Rechtsträger    | `isDefault`                | Rechtsträger, den neue Aufträge bekommen                                                                                                         |
| Rechnungsnummer          | `invoiceNumber`            | Jahr und laufende Nummer, z. B. 2026-0001                                                                                                        |
| Startnummer              | `invoiceNumberStart`       | Erste Rechnungsnummer eines Jahres, im Anschluss an ein anderes Programm                                                                         |
| Kunde                    | `Customer`                 | Privatperson, Unternehmen, Hausverwaltung oder Eigentümergemeinschaft                                                                            |
| Kontaktperson            | `Contact`                  | Person bei einem Kunden, z. B. Sachbearbeiterin der Hausverwaltung oder Mieter                                                                   |
| Kundennummer             | `Customer.number`          | Fortlaufende Nummer ab 10001, vergibt der Server                                                                                                 |
| Kundentyp                | `CustomerType`             | `private`, `company`, `property_manager`, `owners_association`                                                                                   |
| Anrede                   | `salutation`               | `ms` (Frau), `mr` (Herr)                                                                                                                         |
| Rechnungsadresse         | `billingAddress`           | Anschrift für Rechnungen, wird beim Ausstellen in den Beleg kopiert                                                                              |
| Zahlungsziel             | `paymentTermDays`          | Tage bis zur Fälligkeit; leer heißt Standard                                                                                                     |
| Bestellnummer            | `purchaseOrderNumber`      | Nummer des Kunden für einen Auftrag; `purchaseOrderRequired` macht sie Pflicht                                                                   |
| UID-Nummer               | `vatId`                    | Umsatzsteuer-Identifikationsnummer, z. B. ATU12345678                                                                                            |
| Funktion                 | `jobTitle`                 | Aufgabe einer Kontaktperson, z. B. Sachbearbeiterin                                                                                              |
| Archiviert               | `archivedAt`               | Aus Liste und Suche genommen, aber nicht gelöscht                                                                                                |
| Version                  | `version`                  | Zähler je Datensatz; schützt vor dem Überschreiben fremder Änderungen                                                                            |
| Objekt, Liegenschaft     | `Property`                 | Gebäude oder Grundstück mit Adresse, Koordinaten und Zugangshinweisen                                                                            |
| Einheit (Stiege, Top)    | `Unit`                     | Teil eines Objekts                                                                                                                               |
| Stiege                   | `staircase`                | Stiegenhaus einer Wohnhausanlage                                                                                                                 |
| Top                      | `door`                     | Wohnungs- oder Lokalnummer, z. B. Top 5                                                                                                          |
| Bezeichnung (Objekt)     | `Property.label`           | Name eines Objekts, z. B. Wohnhausanlage Nord                                                                                                    |
| Objektnummer (HV)        | `managerReference`         | Nummer, unter der die Hausverwaltung das Objekt führt                                                                                            |
| Zugangshinweise          | `accessNotes`              | Schlüssel, Lage des Schachts, Parken                                                                                                             |
| Verwalter                | `Property.manager`         | Kunde, der ein Objekt verwaltet, meist eine Hausverwaltung                                                                                       |
| Eigentümer               | `Property.owner`           | Kunde, dem ein Objekt gehört                                                                                                                     |
| Auftrag                  | `Job`                      | Ein Kundenanliegen vom Anruf bis zur Rechnung                                                                                                    |
| Auftraggeber             | `Job.client`               | Kunde, der den Auftrag erteilt                                                                                                                   |
| Rechnungsempfänger       | `Job.billTo`               | Kunde, an den die Rechnung geht                                                                                                                  |
| Ansprechpartner vor Ort  | `Job.siteContact`          | Person, die vor Ort aufsperrt oder Auskunft gibt                                                                                                 |
| Kostenträger             | `Payer`                    | Wer zahlt: Kunde oder Versicherung                                                                                                               |
| Leistungsort             | `Job.property`, `Job.unit` | Objekt und Einheit, an denen gearbeitet wird                                                                                                     |
| Auftragsnummer           | `Job.number`               | Jahr und laufende Nummer mit A davor, z. B. A-2026-0001                                                                                          |
| Auftragsstatus           | `JobStatus`                | `open` (Offen), `scheduled` (Geplant), `in_progress` (In Arbeit), `done` (Erledigt), `invoiced` (Verrechnet), `cancelled` (Storniert)            |
| Stornogrund              | `cancellationReason`       | Warum ein Auftrag storniert wurde                                                                                                                |
| Dringlichkeit            | `Urgency`                  | `emergency` (Notfall), `today` (Heute), `normal` (Normal)                                                                                        |
| Problem                  | `ProblemArea`              | `kitchen` (Küche), `bathroom` (Bad), `toilet` (WC), `garden` (Garten), `other` (Sonstiges)                                                       |
| Herkunft                 | `JobChannel`               | Kanal der Anfrage: `phone`, `email`, `website`, `on_site` (vor Ort)                                                                              |
| Verlauf                  | `JobHistory`               | Änderungen an einem Auftrag aus dem Audit-Log, mit Person und Zeitpunkt                                                                          |
| Einsatz                  | `Visit`                    | Ein Termin vor Ort; ein Auftrag hat einen oder mehrere                                                                                           |
| Besetzung                | `VisitCrew`                | Techniker, die einen Einsatz durchführen                                                                                                         |
| Einsatzleiter            | `leadTechnician`           | Techniker, der den Einsatz abschließt                                                                                                            |
| Team                     | `Team`                     | Vorlage für eine Besetzung                                                                                                                       |
| Techniker                | `Technician`               | Mitarbeiter im Außendienst                                                                                                                       |
| Dispatcher               | `Dispatcher`               | Mitarbeiter im Büro, der Aufträge annimmt und Einsätze zuweist                                                                                   |
| Bereitschaft             | `OnCallShift`              | Zeitraum, in dem eine Person nachts oder am Wochenende Anrufe übernimmt                                                                          |
| Bereitschaftsplan        | `OnCallSchedule`           | Alle Bereitschaften im Kalender                                                                                                                  |
| Statusmeldung            | `VisitStatusEvent`         | angenommen, unterwegs, vor Ort, fertig, jeweils mit Zeitstempel                                                                                  |
| Position                 | `LineItem`                 | Eine Zeile auf Einsatz oder Rechnung                                                                                                             |
| Preisliste               | `PriceList`                | Preise mit Gültigkeitszeitraum                                                                                                                   |
| Sonderkondition          | `CustomerPricing`          | Eigene Preise oder Abschlag für einen Kunden                                                                                                     |
| Pauschale                | `FlatRate`                 | Fixpreis, z. B. „Einsatz zum Fixpreis“                                                                                                           |
| Zuschlag                 | `Surcharge`                | Aufschlag nachts, an Sonn- und Feiertagen                                                                                                        |
| Rechnung                 | `Invoice`                  | Unveränderlicher Beleg nach dem Versand                                                                                                          |
| Storno                   | `InvoiceCancellation`      | Beleg, der eine Rechnung aufhebt                                                                                                                 |
| Sammelrechnung           | `CollectiveInvoice`        | Monatsrechnung über mehrere Einsätze                                                                                                             |
| Nummernkreis             | `NumberSequence`           | Lückenlose Rechnungsnummern pro Rechtsträger                                                                                                     |
| Prüfkorb                 | `ReviewQueue`              | Rechnungen, die vor dem Versand das Büro freigibt                                                                                                |
| Prüfregel                | `ReviewRule`               | Bedingung, die eine Rechnung in den Prüfkorb schickt                                                                                             |
| Mahnwesen, Mahnung       | `Dunning`                  | Zahlungserinnerung und Mahnstufen                                                                                                                |
| Kleinunternehmerregelung | `SmallBusinessExemption`   | Umsatzsteuerbefreiung bis zur Kleinunternehmergrenze                                                                                             |
| Reverse Charge           | `ReverseCharge`            | Steuerschuld geht auf den Kunden über                                                                                                            |
| Versicherungsfall        | `InsuranceClaim`           | Schaden, den eine Versicherung (teilweise) zahlt                                                                                                 |
| Versicherer              | `Insurer`                  | Versicherungsunternehmen                                                                                                                         |
| Polizze                  | `Policy`                   | Versicherungsvertrag des Kunden                                                                                                                  |
| Abtretungserklärung      | `ClaimAssignment`          | Kunde tritt seinen Anspruch gegen die Versicherung an KanalMax ab                                                                                |
| Selbstbehalt             | `Deductible`               | Anteil, den der Kunde trotz Versicherung selbst zahlt                                                                                            |
| Deckungsstatus           | `CoverageStatus`           | offen, bestätigt, teilweise bestätigt, abgelehnt                                                                                                 |
| Schadensbericht          | `DamageReport`             | Bericht für die Versicherung, als PDF/A                                                                                                          |
| Arbeitsbericht           | `WorkReport`               | Bericht über den Einsatz, vom Kunden unterschrieben                                                                                              |
| Auftrag mit Preisinfo    | `JobAuthorization`         | Vom Kunden vor Arbeitsbeginn unterschriebene Beauftragung                                                                                        |
| Dokument                 | `Document`                 | Versionierter, unterschreibbarer Beleg                                                                                                           |
| Unterschrift             | `Signature`                | Unterschrift auf dem Gerät mit Name und Zeitstempel                                                                                              |
| Medium                   | `MediaAsset`               | Foto oder Video mit Prüfsumme des Originals                                                                                                      |
| Markierung               | `Annotation`               | Zeichnung über einem Foto, als eigene Ebene                                                                                                      |
| Audit-Log                | `AuditLog`                 | Protokoll jeder Änderung mit Person und Zeitpunkt                                                                                                |
| Benutzer                 | `User` (`app_user`)        | Konto im CRM zu einer Anmeldung im Login-Dienst, mit Rollen                                                                                      |
| Rolle                    | `Role`                     | `admin`, `dispatcher`, `technician`, `accounting`, `management`                                                                                  |
| Admin                    | `admin`                    | Verwaltet Benutzer, Rollen, Teams, Rechtsträger und Vorlagen                                                                                     |
| Buchhaltung              | `accounting`               | Rolle für Rechnungen, Stornos, Mahnungen und Export                                                                                              |
| Geschäftsführung         | `management`               | Rolle, die alles lesen darf                                                                                                                      |
| Admin-Portal             | `/admin`                   | Bereich der Weboberfläche nur für Admins                                                                                                         |
