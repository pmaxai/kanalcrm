# 0028: Schlüssel für den Funk auf gesperrten iPhones

- **Status:** Angenommen
- **Datum:** 18.12.2026

## Kontext

Der Funk soll auch bei gesperrtem iPhone funktionieren: Push-to-Talk weckt die App, und der Techniker antwortet auf dem Sperrbildschirm (ADR 0027). Dafür braucht die App im Hintergrund einen Zugang zum Medienserver und muss beim Sprechen die anderen wecken.

Die Anmeldung der App liegt aber im Schlüsselbund mit „nur bei entsperrtem Gerät lesbar“ (ADR 0017). Bei gesperrtem iPhone kommt die App nicht an ihr Token und kann die API nicht aufrufen. Die Anmeldung dafür lockerer abzulegen, würde den Zugriff auf alle Daten des CRM auch bei gesperrtem Gerät erlauben.

## Entscheidung

- **Eigener Schlüssel nur für den Funk.** Schaltet der Techniker den Funk ein (`POST /radio/channels/central/listeners`, angemeldet), gibt das CRM einen zufälligen Schlüssel für dieses Gerät aus (32 Byte, base64url). Gespeichert wird nur seine SHA-256-Prüfsumme beim Eintrag des Geräts.
- **Drei Aufrufe ohne Anmeldung.** Mit dem Schlüssel holt die App einen Zugang zum Kanal (`POST /radio/device/token`), weckt die anderen (`POST /radio/device/wake`) und schaltet den Funk aus (`POST /radio/device/leave`). Sonst öffnet er nichts. Die Aufrufe gelten für die Person, die den Funk eingeschaltet hat, und nur, solange sie die Rolle Techniker hat; sonst antwortet das CRM 404.
- **Schlüssel im Schlüsselbund, nach dem ersten Entsperren lesbar.** Die App legt Schlüssel, Kanal und Adresse des CRM als eigenen Eintrag mit `AfterFirstUnlockThisDeviceOnly` ab: nur auf diesem Gerät, nicht in Backups. Die Anmeldung bleibt, wie sie ist.
- **Gültig, bis der Funk aus ist.** Ausschalten in der App, Verlassen des Kanals in der Anzeige von Push-to-Talk und Abmelden löschen den Eintrag im CRM und auf dem iPhone. Meldet sich das Gerät mit einem neuen Push-Token, gibt es einen neuen Schlüssel, und der alte wird gelöscht.

## Folgen

- Wer ein iPhone mit eingeschaltetem Funk entsperrt in der Hand hatte, kann bis zum Ausschalten im Kanal Zentrale hören und sprechen, aber keine Daten des CRM lesen. Entzieht der Admin die Rolle Techniker, gilt der Schlüssel sofort nicht mehr.
- Die drei Aufrufe sind ohne Anmeldung erreichbar, wie die Ticket-Aufrufe für Videos (ADR 0025), aber weiter nur über das VPN. Ohne den Schlüssel ergeben sie nur 404.
- Ein neuer Push-Token bei gesperrtem iPhone wird erst beim nächsten Öffnen der App gemeldet, denn dafür braucht es die Anmeldung.
- Startet der Funk die App bei gesperrtem iPhone, ist die Anmeldung noch nicht lesbar; die App holt sie nach dem Entsperren nach, statt den Benutzer abzumelden.
