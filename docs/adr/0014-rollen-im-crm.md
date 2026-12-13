# 0014: Rollen im CRM, Rechte im Vertrag

- **Status:** Angenommen
- **Datum:** 13.12.2026

## Kontext

Das Konzept legt fünf Rollen fest (Admin, Dispatcher, Techniker, Buchhaltung, Geschäftsführung) und hält fest, dass die Berechtigungen im CRM liegen. Keycloak ([ADR 0011](0011-basisdienste.md)) kümmert sich um Konten, Passwörter und Zwei-Faktor. Rechte prüft immer der Server (CLAUDE.md, fachliche Regel 10). Weil kein Mensch den Code prüft ([ADR 0008](0008-abnahme-durch-pruefungen.md)), darf eine vergessene Rechteprüfung nicht unbemerkt bleiben.

## Entscheidung

- **Rollen liegen in der Datenbank des CRM** (Tabelle `app_user`), nicht als Rollen in Keycloak. Wer sich zum ersten Mal anmeldet, wird ohne Rolle angelegt. Name und E-Mail übernimmt das CRM bei jeder Anmeldung aus dem Token.
- **Den ersten Admin** legt `CRM_INITIAL_ADMINS` in der Betriebskonfiguration fest, aber nur, solange es keinen Admin gibt. Danach vergibt der Admin Rollen im Admin-Portal. Der letzte Admin kann die Rolle Admin nicht abgeben.
- **Jede Route nennt ihre Rollen** (`config.roles`): `'any'` für jede Anmeldung oder eine Liste. Fehlt die Angabe, startet die API nicht. Ohne passende Rolle antwortet sie mit 403.
- **Der Vertrag nennt dieselben Rollen** in `x-roles` an jeder Operation. Ein Test gleicht Vertrag und Umsetzung ab. So sehen Weboberfläche und App, wer was darf, und eine Abweichung fällt sofort auf.
- **Die Rollen werden bei jeder Anfrage aus der Datenbank gelesen.** Eine Änderung wirkt sofort, nicht erst beim nächsten Token.
- **Weboberfläche und App blenden nur aus**, was die Rollen nicht erlauben. Gesperrt wird am Server.
- Jede Rollenänderung steht im Audit-Log.

## Folgen

- Rollen ändern geht ohne Zugang zur Keycloak-Verwaltung; Keycloak bleibt für Konten und Anmeldung zuständig.
- Jede Anfrage mit Rollenprüfung kostet eine kleine Datenbankabfrage.
- Feinere Rechte (z. B. Bereitschaft in der Nacht, eigene Einsätze) prüft der jeweilige Endpunkt zusätzlich zur Rolle.
