# 0009: Auslieferung als fertige Container-Images und App-Builds

- **Status:** Angenommen
- **Datum:** 13.12.2026

## Kontext

Der Product Owner will nach einer Änderung nur das Hosting neu starten müssen. Die Server laufen ohne öffentliche Adresse ([ADR 0004](0004-nur-vpn-oeffentlich.md)), die CI auf GitHub kann sie also nicht direkt erreichen. Die App läuft auf Geräten, die Mosyle verwaltet; das App-VPN gilt laut Apple nur für Apps, die das MDM verwaltet.

## Entscheidung

**Server**

- Jeder Merge auf `main` baut in der CI die Container-Images (API, Worker, Weboberfläche und eigene Hilfsdienste) und legt sie in der privaten GitHub Container Registry (`ghcr.io`) ab.
- Jedes Image trägt den Commit als Tag. Der Tag `latest` zeigt auf den letzten grünen Stand von `main`.
- Die App-VM lädt die Images selbst, über das Gateway nach außen, mit einem Token, das nur lesen darf. Ein Neustart des Hostings (`docker compose pull` und `docker compose up -d`) bringt die neue Version.
- Datenbankmigrationen laufen beim Start der API automatisch und bleiben mit der vorherigen Version verträglich, damit ein Neustart genügt und ein Zurückrollen auf den vorherigen Tag möglich ist.
- Alte Images werden regelmäßig aufgeräumt, die letzten Versionen bleiben erhalten.

**App**

- Die CI baut und signiert die App auf einem macOS-Runner und lädt sie zu App Store Connect hoch.
- Testversionen gehen über TestFlight an das Team.
- Im Betrieb kommt die App als private App über Apple Business Manager, und Mosyle installiert sie als verwaltete App. Nur so greift das App-VPN.

**Geheimnisse**

- Signaturzertifikate, der API-Schlüssel für App Store Connect und Registry-Zugänge liegen in den GitHub-Secrets, nie im Repo.

## Folgen

- Der Product Owner startet nur das Hosting neu oder installiert die neue App-Version über TestFlight bzw. Mosyle.
- Voraussetzungen, die das Team schaffen muss: Mitgliedschaft im Apple Developer Program, Zugang zu App Store Connect und Apple Business Manager, ein API-Schlüssel für die CI, ein Lesezugang der App-VM zur Registry.
- GitHub Free bietet für private Pakete wenig Speicher und begrenzte Rechenzeit für die CI. macOS-Runner sind deutlich teurer als Linux-Runner. Reicht das nicht, kommen ein bezahlter Plan oder ein eigener Mac als Runner in Frage.
- Die Images liegen bei GitHub (US-Anbieter). Sie enthalten nur Code, keine Kundendaten.
