# 0015: Mailversand über Microsoft Graph aus einem Worker mit Warteschlange

- **Status:** Angenommen
- **Datum:** 14.12.2026

## Kontext

Das CRM soll Rechnungen und später Terminbestätigungen und Schadensberichte per E-Mail schicken. Das Konzept legt Microsoft 365 mit der Graph API fest, einen Worker mit Warteschlange in PostgreSQL und nur ausgehende Verbindungen ([ADR 0004](0004-nur-vpn-oeffentlich.md)). Der Product Owner hat entschieden: Absender ist das bestehende Büro-Postfach, Rechnungen gehen beim Ausstellen automatisch hinaus. Eine Rechnung darf nicht verloren gehen, wenn Microsoft 365 gerade nicht erreichbar ist, und auch nicht zweimal ausgestellt werden, weil der Versand scheitert.

## Entscheidung

- **Warteschlange in der Tabelle `outgoing_mail`.** Die E-Mail entsteht in derselben Transaktion wie die Änderung, die sie auslöst, z. B. das Ausstellen einer Rechnung. Empfänger, Betreff und Text werden dabei festgeschrieben. Anhänge entstehen beim Senden aus unveränderlichen Belegen ([ADR 0007](0007-belege-unveraenderlich.md)).
- **Ein eigener Container `worker`** aus dem Image der API (`node dist/worker.js`) holt fällige E-Mails mit `FOR UPDATE SKIP LOCKED` und einer Sperrfrist von fünf Minuten. Mehrere Worker nehmen nie dieselbe E-Mail. Bleibt ein Worker mitten im Senden stehen, übernimmt nach der Sperrfrist ein anderer; im seltenen Fall, dass Microsoft die E-Mail schon angenommen hatte, geht sie dann zweimal hinaus.
- **Versand über Microsoft Graph** (`POST /users/{Postfach}/sendMail`), angemeldet als App-Registrierung mit Client Credentials. Die Berechtigung `Mail.Send` wird nicht mandantenweit erteilt, sondern über Exchange Online „RBAC for Applications“ auf das Büro-Postfach beschränkt. Gesendete E-Mails liegen in „Gesendete Elemente“ des Postfachs.
- **Wiederholen statt verlieren:** Vorübergehende Fehler (Netz, 429, 5xx, Anmeldung, fehlender Zugriff) werden nach 1, 2, 4, 8, 16, 32 und 60 Minuten wiederholt, `Retry-After` gilt, wenn es länger ist. Nach acht Versuchen oder wenn Microsoft die E-Mail selbst ablehnt (400, 413, 422), ist sie fehlgeschlagen; das Büro sieht das an der Rechnung und kann neu senden.
- **Keine personenbezogenen Daten im Fehlertext und im Log:** Gespeichert und protokolliert werden nur HTTP-Status und Microsofts Fehlercode, nie Adressen, Namen oder Text.
- **Nur der Worker kennt die Zugangsdaten** (`MAIL_TENANT_ID`, `MAIL_CLIENT_ID`, `MAIL_CLIENT_SECRET`). Die API bekommt nur `MAIL_SENDER`, um zu wissen, ob der Versand eingerichtet ist. Ohne `MAIL_SENDER` entstehen keine E-Mails.
- **Kein neues Paket:** Anmeldung und Versand laufen über `fetch` von Node.

## Folgen

- Ausstellen hängt nicht davon ab, ob Microsoft 365 erreichbar ist; die Rechnung bekommt ihre Nummer in jedem Fall.
- Ein weiterer Container läuft auf der App-VM. Die CI prüft ihn im Server-Stack gegen eine Attrappe von Microsoft Graph (`infra/tests/graph-stub.mjs`).
- Der geheime Clientschlüssel läuft nach spätestens 24 Monaten ab und muss dann in Entra ID erneuert und in `.env` eingetragen werden. Ein Zertifikat statt des Schlüssels wäre sicherer und kann später dazukommen.
- Terminbestätigungen, Schadensberichte und Push-Nachrichten nutzen dieselbe Warteschlange und denselben Worker.
