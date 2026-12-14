# Weboberfläche

Arbeitsplatz für Dispatcher, Buchhaltung und Geschäftsführung sowie das Admin-Portal: React mit Vite, Anmeldung über Keycloak ([ADR 0013](../../docs/adr/0013-weboberflaeche-react-vite.md)). Läuft im Stack hinter dem Reverse Proxy unter `/`, nur über das VPN erreichbar. Texte sind Deutsch (Österreich), siehe [ADR 0006](../../docs/adr/0006-sprache.md).

**Geplante Bereiche:** Anrufannahme, Aufträge, Disposition, Prüfkorb, Kunden und Objekte, Bereitschaftsplan, Admin-Portal.

## Stand

- Ohne Anmeldung geht es zum Login-Dienst (Client `crm-web`, Authorization Code mit PKCE). Danach landet man wieder auf der aufgerufenen Seite.
- Die Kopfzeile zeigt, wer laut `GET /api/me` angemeldet ist, und bietet „Abmelden“.
- Startseite unter `/`, für alle anderen Pfade ein Hinweis mit Weg zur Startseite.
- Startseite mit dem Jahresumsatz gegen die Kleinunternehmergrenze für Buchhaltung, Geschäftsführung und Admin; ab 55.000 € steht für sie auf jeder Seite eine Warnung. Den Umsatz außerhalb des CRM trägt der Admin auf der Karte des Rechtsträgers ein.
- Bereiche je nach Rolle: „Aufträge“ (Liste, Karte mit Status, Einsätzen samt Abrechnung, E-Mails und Verlauf, Formular), „Prüfkorb“ (Entwürfe freigeben oder verwerfen), „Mahnungen“ (fällige Erinnerungen und Mahnungen per Knopf, gesperrte Rechnungen, Liste für Inkasso oder Anwalt; die Mahnsperre setzt die Buchhaltung an der Rechnung), „Versicherer“ (Stammdaten, Dispatcher und Buchhaltung pflegen sie; der Versicherungsfall steht auf der Auftragskarte), „Sammelrechnungen“ (Monat wählen, je Kunde und Objekt die offenen Einsätze sehen und die Sammelrechnung ausstellen), „Export“ (Monat wählen, Export an den Steuerberater erstellen, ZIP herunterladen, bisherige Exporte), „Rechnungen“ (Liste mit Filter „Nur offene“ und Rechnungskarte mit PDF zum Herunterladen, Zahlungen, Stand des E-Mail-Versands mit „Per E-Mail senden“ und Storno für die Buchhaltung; ausgestellt wird auf der Auftragskarte an der Abrechnung), „Disposition“ (Tag mit einer Spalte pro Techniker im 15-Minuten-Raster, Woche mit einer Zeile pro Techniker, Aufträge ohne Einsatz daneben; verschieben per Ziehen oder über „Verschieben“ ohne Maus), „Kunden“ und „Objekte“ (Liste mit Suche, Karte, Formular, bei Kunden mit Sonderkondition; Verwalter und Eigentümer über die Kundensuche) und im Admin-Portal „Rechtsträger“, „Preislisten“, „Prüfregeln“, „E-Mail-Vorlagen“, „Mahnwesen“, „Export-Konten“, „Teams“ und „Benutzer“.
- Beträge sind ganze Cent; `src/money.ts` zeigt sie als „1.234,50 €“ und liest Eingaben wie „185,00“ nur, wenn sie eindeutig sind.
- Einsätze werden in Wiener Zeit geplant und angezeigt (`src/viennaTime.ts`, auch über die Zeitumstellung); gespeichert wird in UTC.

## Aufbau

| Datei                      | Inhalt                                                                    |
| -------------------------- | ------------------------------------------------------------------------- |
| `src/main.tsx`             | Start der App                                                             |
| `src/Root.tsx`             | Anmeldung, Router und API-Zugriff, von außen nach innen                   |
| `src/App.tsx`              | Rahmen mit Kopfzeile und Seiten                                           |
| `src/auth/settings.ts`     | Einstellungen für den Login-Dienst, Tokens nur im Arbeitsspeicher         |
| `src/auth/RequireAuth.tsx` | Anmeldepflicht, Weiterleitung und Fehlermeldung                           |
| `src/auth/session.ts`      | Rücksprung nach der Anmeldung, nur auf eigene Pfade                       |
| `src/api/`                 | Typisierter API-Client mit Token, `useMe`                                 |
| `src/pages/`               | Seiten                                                                    |
| `src/viennaTime.ts`        | Umrechnung zwischen UTC und Wiener Zeit, Raster und Anzeige von Einsätzen |
| `e2e/`                     | Browser-Test gegen den laufenden Stack                                    |
| `Caddyfile`, `Dockerfile`  | Image mit den gebauten Dateien und der Content-Security-Policy            |

## API aufrufen

```tsx
const api = useApi();
const { data, error } = await api.GET('/me');
```

Pfade, Parameter und Antworten kommen aus dem Vertrag (`@kanalcrm/contracts`). Das Zugriffstoken setzt der Client selbst; bei 401 startet er eine neue Anmeldung.

## Regeln

- Keine Inline-Skripte, keine `style`-Attribute, keine Schriften oder Skripte von fremden Adressen: Die Content-Security-Policy blockiert sie. Gestaltung kommt aus CSS-Dateien.
- Tokens nie selbst speichern, immer über `useAuth()` oder `useApi()`.
- Seitenwechsel mit `<Link>` aus `react-router`, nicht mit `<a href>`: Ein Neuladen kostet eine Weiterleitung zum Login-Dienst.

## Befehle

| Befehl                                  | Zweck                                                  |
| --------------------------------------- | ------------------------------------------------------ |
| `pnpm --filter @kanalcrm/web test`      | Tests mit jsdom                                        |
| `pnpm --filter @kanalcrm/web typecheck` | Typprüfung                                             |
| `pnpm --filter @kanalcrm/web build`     | Gebaute Dateien in `dist/`                             |
| `infra/tests/browser-test.sh`           | Browser-Test gegen den laufenden Stack (wie in der CI) |
