# Techniker-App

Native App für iPhone in Swift mit SwiftUI, ab iOS 26. Sie führt den Techniker durch den Einsatz, auch ohne Netz, und wird über das MDM (Mosyle) verteilt, nicht über den öffentlichen App Store. Aufbau und Signatur: [ADR 0016](../../docs/adr/0016-techniker-app-projekt-und-signatur.md).

**Stand:** Verbindungsprüfung, Anmeldung mit dem Firmenkonto und Face ID, eigene Einsätze auch ohne Netz, Statusmeldungen, Abrechnung mit Abschluss, Bericht, Fotos vorher und nachher. Es folgen Schadensbericht, Markierungen, Unterschriften und Videos ([Konzept](../../docs/konzept.md#techniker-app-für-iphone-und-ipad)).

**Grundregeln:**

- Die App funktioniert vollständig offline und synchronisiert später.
- Originale von Fotos und Videos werden nie verändert, siehe [ADR 0007](../../docs/adr/0007-belege-unveraenderlich.md).
- Der Netzwerk-Code wird aus `packages/contracts` erzeugt, nicht von Hand geschrieben.
- Push-Nachrichten enthalten keine Kunden- oder Auftragsdaten.

## Aufbau

| Pfad                                        | Inhalt                                                                                                                       |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `project.yml`                               | Projektbeschreibung für XcodeGen; das Xcode-Projekt wird daraus erzeugt                                                      |
| `KanalCRM/`                                 | Quellcode der App nach Bereichen (`Connection`, `SignIn`, `Visits`, `Radio` usw.), Bilder, Datenschutz-Manifest              |
| `KanalCRMTests/`                            | Tests mit Swift Testing, laufen im iOS-Simulator                                                                             |
| `Packages/KanalAPI/`                        | Netzwerk-Code, beim Build aus dem Vertrag erzeugt                                                                            |
| `Packages/KanalAPI/Sources/KanalAPI/*.yaml` | Vertrag für die App (erzeugt, ohne `additionalProperties: false`, ADR 0018) und Liste der Operationen, für die Code entsteht |
| `Package.resolved`                          | Festgehaltene Versionen der Swift-Pakete                                                                                     |
| `scripts/xcode.sh`                          | Projekt erzeugen, bauen, testen, signieren und hochladen                                                                     |
| `scripts/install-xcodegen.sh`               | XcodeGen in fester Version installieren                                                                                      |

## Auf einem Mac arbeiten

Voraussetzungen: Xcode 26 und XcodeGen (`scripts/install-xcodegen.sh` oder `brew install xcodegen`).

```sh
scripts/xcode.sh open    # Projekt erzeugen und in Xcode öffnen
scripts/xcode.sh build   # für den Simulator bauen
scripts/xcode.sh test    # Tests im Simulator (IOS_SIMULATOR="iPhone 17")
```

`pnpm check` und `pnpm test` im Hauptverzeichnis rufen `build` und `test` mit auf. Ohne Mac weisen sie nur darauf hin, dass der CI-Job „Techniker-App“ das übernimmt.

**Neuer API-Aufruf:** erst im Vertrag beschreiben, dann die `operationId` in `Packages/KanalAPI/Sources/KanalAPI/openapi-generator-config.yaml` unter `filter` eintragen. Der Generator legt Methode und Typen beim nächsten Build an, z. B. `client.getHealth()`.

**Swift-Pakete aktualisieren:** Versionen in `Packages/KanalAPI/Package.swift` oder `project.yml` (LiveKit, fertig übersetzt als XCFramework) anpassen, dann `scripts/xcode.sh resolve` und `Package.resolved` einchecken.

## Auslieferung

Die CI ([`.github/workflows/ci.yml`](../../.github/workflows/ci.yml)) baut und testet die App bei jedem PR auf einem macOS-Runner (Job „Techniker-App“). Haben sich App, Vertrag oder CI geändert, signiert sie bei PRs zur Probe und lädt nach dem Merge auf `main` hoch (Job „App zu TestFlight“). Die Build-Nummer ist die Laufnummer der CI, die Version steht in `project.yml` (`MARKETING_VERSION`).

Signiert wird mit dem Cloud-Zertifikat von Apple über den API-Schlüssel für App Store Connect. Er liegt mit der Rolle Admin in den GitHub-Secrets `APPLE_TEAM_ID`, `ASC_ISSUER_ID`, `ASC_KEY_ID` und `ASC_PRIVATE_KEY` (Inhalt der `.p8`-Datei). Zertifikate, Profile und Schlüssel kommen nie ins Repo.

Nach dem Upload verarbeitet App Store Connect den Build einige Minuten lang. Interne Tester in App Store Connect bekommen ihn dann über die App TestFlight.

## Anmeldung

Die App meldet sich als Client `crm-app` am Login-Dienst an, im Anmeldefenster des Systems mit Passwort und Zwei-Faktor-Code ([ADR 0017](../../docs/adr/0017-anmeldung-techniker-app.md)). Danach hält ein Offline-Token die Anmeldung, solange die App mindestens alle 30 Tage genutzt wird. Beim Start und nach mehr als fünf Minuten im Hintergrund fragt die App Face ID oder den Gerätecode ab.

- Tokens und Konto liegen im Schlüsselbund, nur auf diesem Gerät und nur bei entsperrtem Gerät lesbar (`SignIn/SessionStore.swift`).
- `SignIn/TokenProvider.swift` erneuert das Zugriffstoken, `SignIn/AuthenticationMiddleware.swift` hängt es an jede Anfrage an die API.
- Ohne die Rolle Techniker sagt die App, dass das Konto nicht freigeschaltet ist. Die Rolle vergibt der Admin im Admin-Portal.
- „Abmelden“ beendet die Anmeldung im Login-Dienst und löscht alle Daten der App auf dem iPhone, die Adresse des CRM bleibt.

## Einsätze

Der Reiter „Einsätze“ zeigt heute und die nächsten 7 Tage aus `GET /api/my-visits`, Zeiten in Wiener Zeit. Die App lädt beim Öffnen, beim Zurückkehren in die App und beim Herunterziehen. Den letzten Abruf legt sie mit vollständigem Dateischutz unter Application Support ab (`Visits/VisitsModel.swift`); ohne Netz zeigt sie ihn mit „Stand: …“. Beim Abmelden wird er gelöscht. Im Einsatz öffnet die Adresse Apple Karten mit der Route, die Telefonnummer des Ansprechpartners ruft an.

## Statusmeldungen

Im Einsatz meldet der Techniker „Unterwegs“ (öffnet zusätzlich die Route), „Vor Ort“ und „Abschließen“; angeboten wird nur der nächste sinnvolle Schritt. „Abschließen“ öffnet die Abrechnung mit dem Arbeitsende jetzt; gespeichert kommen erst die Abrechnung und dahinter der Abschluss in den Ausgang, denn beim Abschluss stellt das CRM die Rechnung aus. Ohne Abrechnung oder bei einem offenen Widerspruch lässt sich nicht abschließen; kommt die Abrechnung nicht an, wartet auch der Abschluss. Jede Meldung kommt mit der Uhrzeit am iPhone in einen Ausgang (`Visits/ProgressOutbox.swift`, vollständiger Dateischutz) und geht von dort der Reihe nach an `POST /api/visits/{visitId}/progress`, sofort oder nach einem Funkloch beim nächsten Laden. Bis dahin steht „wird gesendet“ dabei. Lehnt das CRM eine Meldung ab, zeigt die App den Grund beim Einsatz. Vor Ort läuft die Zeit sichtbar mit. Beim Abmelden warnt die App, wenn noch Meldungen im Ausgang liegen.

## Preise

Mit jedem Einsatz kommen die Preise, die für ihn gelten (`prices` in `GET /api/my-visits`): Preisliste und Preisstand, Abschlag und Umsatzsteuer. Sie liegen mit dem Einsatz auf dem Gerät, und der Einsatz zeigt sie im Abschnitt „Preise“, auch ohne Netz. `Billing/PriceCalculator.swift` rechnet eine Abrechnung nach denselben Regeln wie das CRM; `BillingExampleTests` prüft das an den gemeinsamen Rechenbeispielen in `packages/contracts/examples/billing-examples.json`, die das Projekt als Ressource in die Tests einbindet ([ADR 0019](../../docs/adr/0019-app-rechnet-preise.md)). Verbindlich ist die Rechnung des CRM.

## Bericht

Unter „Bericht“ hält der Techniker fest, ob der Schaden innen oder außen liegt, Symptome, Ursache, Maßnahmen mit den eingesetzten Verfahren und das Ergebnis. Auswahl und Textbausteine kommen als `reportCatalog` mit `GET /api/my-visits` und liegen mit den Einsätzen auf dem Gerät. `Report/ReportForm.swift` prüft und bereinigt wie das CRM. Gespeichert wird in denselben Ausgang wie Statusmeldungen und Abrechnung; beim Senden gleicht die App wie bei der Abrechnung zuerst mit dem Stand im CRM ab (`GET`, dann `PUT /api/visits/{visitId}/report`) und zeigt bei einem Widerspruch beide Fassungen. „Abschließen“ öffnet ohne Bericht zuerst den Bericht und danach die Abrechnung, denn ohne Bericht nimmt das CRM keinen Abschluss an.

## Fotos

Unter „Fotos“ fotografiert der Techniker mit der Kamera vorher und nachher (`Photos/CameraView.swift`). Die App speichert das Bild als JPEG; genau diese Bytes sind das Original, aus ihnen bildet sie die Prüfsumme (SHA-256) und legt sie mit Aufnahmezeit und Gerät unter `Visits/Photos` ab (`Photos/LocalPhoto.swift`, vollständiger Dateischutz, beim Abmelden gelöscht). Hochgeladen wird in zwei Schritten: anmelden mit Prüfsumme (`POST /api/visits/{visitId}/media`), dann das Original (`PUT /api/media/{mediaId}/content`). Die Kennung vergibt die App, so geht nach einem Funkloch nichts doppelt. Was das CRM ablehnt, zeigt die App mit Grund. Originale bleiben als Vorschau, solange der Einsatz in der Liste steht, Wartendes bis es beim CRM ist. Fehlen beim Abschließen Fotos vorher oder nachher, fragt die App nach.

## Videos

Unter „Videos der Kanalkamera“ übernimmt der Techniker Videos aus der Fotomediathek, vorher oder nachher (`Videos/VideosSection.swift`, `PhotosPicker` mit unveränderter Datei). Die App bildet die Prüfsumme in Stücken von 4 MB, liest Aufnahmezeit und Länge aus der Datei (`Videos/LocalVideo.swift`) und legt die Kopie unter `Visits/Videos` ab, geschützt bis zum ersten Entsperren, damit das System sie auch bei gesperrtem iPhone lesen kann. Dann meldet sie das Video an (`POST /api/visits/{visitId}/media`), holt ein Upload-Ticket (`POST /api/media/{mediaId}/tickets`) und übergibt die Datei einer `URLSession` im Hintergrund (`Videos/VideoTransfer.swift`), die mit dem Ticket nach `PUT /api/media-tickets/{ticket}/content` hochlädt ([ADR 0025](../../docs/adr/0025-videos-mit-tickets.md)). Ohne Erlaubnis unter Konto nur im WLAN. Das System weckt die App nach dem Upload; das Ergebnis liegt dann in einer Datei, bis `Videos/VideosModel.swift` es abholt. Nach dem Upload löscht die App die Kopie. Übernehmen geht bis zur Rechnung, auch nach dem Abschluss: Dafür lädt die App die Einsätze der letzten zwei Wochen und zeigt die noch nicht verrechneten unter „Videos nachreichen“.

Ist der Objektspeicher eingerichtet, schickt `GET /api/my-visits` die vorausgewählte Gültigkeit von Freigabelinks mit (`videoShareDefault`). Dann zeigt der Abschnitt „Link an den Kunden schicken“: Der Techniker wählt Videos, die schon im CRM sind, und die Gültigkeit; das CRM schickt den Link an die hinterlegte Adresse des Kunden, die App sieht sie nicht (`Videos/VideoShares.swift`, [ADR 0026](../../docs/adr/0026-freigabelinks-im-objektspeicher.md)). Darunter stehen die Links des Einsatzes; Wischen widerruft einen.

## Markierungen

Tippt der Techniker auf ein eigenes Foto, öffnet sich `Photos/MarkingEditor.swift`: Pfeil, Kreis, Freihand und Text in Rot, Gelb oder Weiß, mit Finger oder Apple Pencil, Rückgängig und Alle löschen. Gespeichert wird nur die Ebene darüber (`Photos/Marking.swift`), als Anteile des aufrecht angezeigten Fotos; das Original und seine Prüfsumme bleiben unverändert ([ADR 0023](../../docs/adr/0023-markierungen-als-vektoren.md)). Die Markierungen liegen mit der Uhrzeit am iPhone beim Foto und gehen hoch, sobald das CRM das Foto kennt (`PUT /api/media/{mediaId}/annotation`). Markieren geht bis zum Abschluss des Einsatzes, auch wenn der noch im Ausgang wartet; danach zeigt die App die Markierungen nur an. Was vor dem Abschluss offline markiert wurde, nimmt das CRM auch später noch an.

## Arbeitsbericht

Beim Abschließen folgt auf die Abrechnung „Weiter“ zum Unterschreiben (`WorkReport/SignWorkReportView.swift`): Der Kunde sieht Bericht, Arbeitszeit und Positionen mit Preisen und unterschreibt mit Name in Druckschrift, der Techniker ebenso; unterschreibt der Kunde nicht, braucht es einen Grund. Daraus entsteht das PDF auf dem iPhone (`WorkReport/WorkReportPDF.swift`), mit Prüfsumme in der Ablage (`FileDocumentStore`), sofort ansehbar auf der Einsatzseite, auch ohne Netz ([ADR 0024](../../docs/adr/0024-unterschriebene-dokumente-vom-iphone.md)). Im Ausgang stehen Abrechnung, Arbeitsbericht und Abschluss in dieser Reihenfolge; ohne Arbeitsbericht nimmt das CRM keinen Abschluss an. Wartet der Abschluss, geht der Arbeitsbericht nicht hinaus, und beim nächsten Abschließen wird neu unterschrieben.

## Auftrag und Abtretung

Hat der Admin die Texte freigegeben, schickt `GET /api/my-visits` sie mit (`legalTexts`) und sagt je Einsatz, was der Kunde unterschreibt (`requiredDocuments`). Die Einsatzseite zeigt dann „Vor Arbeitsbeginn“: Auftrag mit Preisinfo und, bei Direktabwicklung, Abtretungserklärung (`WorkReport/SignLegalTextView.swift`), mit Text, beim Auftrag den Preisen des Einsatzes, Bestätigungen zum Ankreuzen und beiden Unterschriften. Das PDF entsteht wie beim Arbeitsbericht auf dem iPhone und geht gleich in den Ausgang. Fehlt beim Abschließen noch eine dieser Unterschriften, öffnet die App sie zuerst.

## Abrechnung

Im Einsatz erfasst der Techniker unter „Abrechnung“ Ergebnis, Arbeitszeit (vorbelegt aus „Vor Ort“ und „Abschließen“), Kilometer (Vorschlag aus dem letzten abgerechneten Einsatz am selben Objekt) und freie Positionen. `BillingForm` prüft wie das CRM; Positionen und Summe rechnet die App mit den Preisen des Einsatzes, auch ohne Netz. Gespeichert wird in den Ausgang, in derselben Reihe wie die Statusmeldungen, damit eine vorher erfasste Abrechnung vor dem Abschluss ankommt.

Beim Senden liest die App zuerst die Abrechnung im CRM (`GET /api/visits/{visitId}/billing`). Steht dort etwas anderes als beim Erfassen, hat das Büro inzwischen geändert: Die App überschreibt nichts, sondern zeigt beide Fassungen, und der Techniker entscheidet. Sonst schickt sie die Abrechnung mit der aktuellen Version des Einsatzes (`PUT`); danach gilt, was das CRM berechnet. Gibt es schon eine Rechnung, lehnt die App ab, statt zu senden.

## Funk

Im Reiter „Funk“ schaltet der Techniker den Funk ein und aus, wählt unter „Sprechen in“ die Zentrale, eines seiner Teams oder eine Person und spricht mit gehaltener Taste ([ADR 0027](../../docs/adr/0027-funk-mit-livekit-und-push-to-talk.md), [ADR 0029](../../docs/adr/0029-funk-team-und-einzelkanaele.md)). Beim Einschalten fragt die App nach dem Mikrofon und tritt dem Kanal bei Apples Push-to-Talk bei; den Push-Token meldet sie mit `POST /api/radio/channels/central/listeners` und bekommt dafür einen Schlüssel nur für den Funk ([ADR 0028](../../docs/adr/0028-funkschluessel-gesperrte-iphones.md)).

- `Radio/PushToTalkChannel.swift` legt den Manager von Push-to-Talk gleich beim Start der App an, auch wenn das System sie im Hintergrund startet. Das System zeigt den Kanal auf dem Sperrbildschirm, weckt die App mit einem Push und aktiviert die Audio-Sitzung.
- `Radio/LiveKitMedia.swift` verbindet mit dem Medienserver. LiveKit fasst die Audio-Sitzung nicht selbst an und spielt oder nimmt nur auf, solange Push-to-Talk sie aktiviert hat.
- `Radio/RadioModel.swift` arbeitet die Ereignisse der Reihe nach ab: Wer spricht, weckt zuerst die anderen (`POST /api/radio/device/wake`), holt den Zugang (`POST /api/radio/device/token`) und schaltet das Mikrofon ein. Geweckte verbinden sich und hören zu, bis 2 Sekunden niemand mehr spricht.
- Push-to-Talk kennt nur einen Kanal je iPhone. Sein Name in der Anzeige des Systems ist der Kanal, in den die Sprechtaste gerade spricht: der gewählte oder, nach einem Funkspruch, zwei Minuten lang dessen Kanal. Einzelgespräche hört die App im eigenen Postfach (`inbox`) und antwortet an `direct-<Sprecher>`. Die Wahl liegt mit dem Schlüssel im Schlüsselbund und gilt nach einem Neustart weiter.
- Schlüssel, Kanal und Adresse liegen als eigener Eintrag im Schlüsselbund, nur auf diesem Gerät und schon nach dem ersten Entsperren lesbar (`Radio/RadioParts.swift`). So funkt die App bei gesperrtem iPhone, ohne an die Anmeldung zu kommen. Startet der Funk die App bei gesperrtem iPhone, holt sie die Anmeldung nach dem Entsperren nach.
- Ausschalten, Verlassen des Kanals in der Anzeige von Push-to-Talk und Abmelden melden das mit `POST /api/radio/device/leave` und löschen den Eintrag. Kennt das CRM den Schlüssel nicht mehr, etwa ohne Rolle Techniker, geht der Funk aus.
- Voraussetzungen: die Fähigkeiten „Push to Talk“ und „Push Notifications“ beim App Identifier, der APNs-Schlüssel im CRM ([Funk einrichten](../../infra/README.md#funk-einrichten)) und ein VPN, das sich bei Bedarf selbst verbindet. Im Simulator gibt es kein Push-to-Talk.

## Verbindung zum CRM

Die App erreicht das CRM nur über das VPN ([ADR 0004](../../docs/adr/0004-nur-vpn-oeffentlich.md)) und vertraut dem Stammzertifikat der internen Zertifizierungsstelle, das Mosyle verteilt ([`infra/README.md`](../../infra/README.md)).

Die Adresse kommt aus der App-Konfiguration in Mosyle:

```xml
<dict>
  <key>crmHost</key>
  <string>Hostname aus CRM_HOST in infra/.env</string>
</dict>
```

Fehlt sie, gibt der Benutzer den Hostnamen einmal in der App ein. „Verbindung prüfen“ ruft `GET /api/health` auf und sagt, ob das CRM antwortet, eine Störung meldet, das VPN fehlt oder das Stammzertifikat.

**Zum Testen ohne Mosyle:** Stammzertifikat als Profil auf dem iPhone installieren und unter Einstellungen → Allgemein → Info → Zertifikatsvertrauenseinstellungen voll vertrauen. Dazu ein VPN-Profil, das den ganzen Verkehr des iPhones durch den Tunnel schickt; das App-VPN greift nur bei Apps, die das MDM verwaltet.
