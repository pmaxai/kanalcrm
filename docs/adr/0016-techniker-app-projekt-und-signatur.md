# 0016: Techniker-App: Projekt, Netzwerk-Code und Signatur

- **Status:** Angenommen; der Verweis auf den Vertrag ist ersetzt durch [0018](0018-app-vertraegt-neue-felder.md)
- **Datum:** 14.12.2026

## Kontext

[ADR 0002](0002-monorepo-typescript-swift.md) legt eine native Swift-App mit SwiftUI fest, deren Netzwerk-Code aus dem Vertrag in `packages/contracts` entsteht. [ADR 0009](0009-auslieferung.md) verlangt, dass die CI die App auf einem macOS-Runner baut, signiert und zu App Store Connect hochlädt. Offen sind das Projektformat, der Generator für den Netzwerk-Code und der Umgang mit Zertifikaten. Der Code entsteht durch AI-Agents ohne Mac, deshalb muss alles als lesbarer Text im Repo liegen und in der CI prüfbar sein. Der Zugang zu App Store Connect liegt als API-Schlüssel mit voller Berechtigung in den GitHub-Secrets `APPLE_TEAM_ID`, `ASC_ISSUER_ID`, `ASC_KEY_ID` und `ASC_PRIVATE_KEY`.

## Entscheidung

- **Projekt mit XcodeGen:** `apps/ios/project.yml` beschreibt Ziele, Einstellungen und `Info.plist`. Das Xcode-Projekt erzeugt `scripts/xcode.sh generate`; es wird nicht eingecheckt. Die CI installiert XcodeGen in einer festen Version mit geprüfter Prüfsumme.
- **Netzwerk-Code mit dem Swift OpenAPI Generator** von Apple, als Plugin im lokalen Paket `apps/ios/Packages/KanalAPI`. Dessen `openapi.yaml` ist ein Verweis auf den Vertrag. Erzeugt werden nur die Operationen, die die App aufruft; sie stehen in `openapi-generator-config.yaml`. Erzeugter Code liegt nicht im Repo.
- **Festgehaltene Paketversionen** in `apps/ios/Package.resolved`. Die CI baut nur mit diesen Versionen; `scripts/xcode.sh resolve` aktualisiert sie.
- **Nur iPhone ab iOS 26, Swift 6** mit vollständiger Prüfung der Nebenläufigkeit. Bundle-ID `com.antalyse.kanalcrm`.
- **Adresse des CRM** aus der App-Konfiguration des MDM (Schlüssel `crmHost`), sonst einmal auf dem Gerät eingegeben. Hostnamen stehen nie im Repo. Die App verbindet sich nur über HTTPS und vertraut dem Stammzertifikat, das das MDM verteilt.
- **Signatur über das Cloud-Zertifikat von Apple:** Die CI archiviert unsigniert und signiert beim Export mit dem API-Schlüssel (`-allowProvisioningUpdates`). Apple verwaltet Zertifikat und Profil. Es gibt keine Zertifikate, privaten Schlüssel oder Profile im Repo oder in den Secrets außer dem API-Schlüssel.
- **CI:** Der Job „Techniker-App“ baut die App bei jedem PR auf einem macOS-Runner, testet sie im Simulator und signiert sie zur Probe, wenn sich App, Vertrag oder CI geändert haben. Nach dem Merge auf `main` lädt der Job „App zu TestFlight“ sie in diesem Fall hoch, sobald alle anderen Prüfungen grün sind. Die Build-Nummer ist die Laufnummer der CI.
- **Tests mit Swift Testing** im Simulator, das Netz wird durch einen eigenen Transport ersetzt.
- **Runner `macos-26-intel`:** Die Arm-Runner von GitHub nahmen die Jobs wegen Kapazitätsengpässen mehrfach nicht an. Der Intel-Runner hat dasselbe Xcode und ist für öffentliche Repos ebenfalls kostenlos.

## Folgen

- Änderungen am Projekt sind kleine YAML-Diffs statt unlesbarer `project.pbxproj`-Änderungen.
- Passt die App nicht mehr zum Vertrag, scheitert ihr Build in der CI. Ein neuer Endpunkt braucht einen Eintrag im Filter, bevor die App ihn nutzt.
- `pnpm check` und `pnpm test` bauen und testen die App nur auf einem Mac; anderswo weisen sie auf den CI-Job hin. Ein Agent ohne Mac sieht Fehler der App erst in der CI.
- Der API-Schlüssel braucht die Rolle Admin, sonst verweigert Apple das Cloud-Zertifikat. Läuft er ab oder wird er entzogen, scheitert nur der Upload, nicht der Build.
- Ein Upload je Merge mit App-Änderung: TestFlight sammelt viele Builds, ältere laufen nach 90 Tagen ab.
- macOS 26 ist das letzte macOS für Intel. Bevor GitHub den Intel-Runner einstellt, wechselt die CI auf `macos-26` oder einen Nachfolger.
- Hat der Teamname in App Store Connect Umlaute, kann das Cloud-Zertifikat Uploads scheitern lassen. Dann braucht es ein eigenes Verteilungszertifikat in den Secrets und eine neue Entscheidung.
