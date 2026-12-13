# 0013: Weboberfläche mit React, Vite und Anmeldung im Browser

- **Status:** Angenommen
- **Datum:** 13.12.2026

## Kontext

[ADR 0002](0002-monorepo-typescript-swift.md) legt TypeScript und React für die Weboberfläche fest, lässt Build-Werkzeug, Anmeldung und Auslieferung aber offen. Die Anmeldung läuft über Keycloak ([ADR 0011](0011-basisdienste.md)) mit dem öffentlichen Client `crm-web` (Authorization Code mit PKCE). Login-Dienst, Weboberfläche und API liegen unter derselben Adresse hinter dem Reverse Proxy, erreichbar nur über das VPN ([ADR 0004](0004-nur-vpn-oeffentlich.md)).

## Entscheidung

- **React mit Vite** als Single-Page-App, ohne Server-Rendering. Vite baut schnell und braucht kaum Konfiguration. Ein Framework wie Next.js bräuchte einen eigenen Node-Server und bringt für ein internes Werkzeug keinen Vorteil.
- **React Router** für Seitenwechsel ohne Neuladen.
- **Anmeldung im Browser mit `oidc-client-ts`** und `react-oidc-context`: Authorization Code mit PKCE (S256) gegen `crm-web`. Die Bibliotheken folgen dem Standard OpenID Connect und sind nicht an Keycloak gebunden.
- **Tokens nur im Arbeitsspeicher**, nie in `localStorage` oder `sessionStorage`. Der Refresh-Token erneuert das Zugriffstoken eine Minute vor Ablauf. Nach dem Neuladen oder in einem neuen Tab holt eine kurze Weiterleitung neue Tokens; solange die Sitzung im Login-Dienst läuft, ohne erneute Eingabe. Nur während dieser Weiterleitung liegen PKCE-Prüfwert und Rücksprung im `sessionStorage` des Tabs.
- **Eine Adresse für alles:** Die Weboberfläche leitet Login-Dienst und API aus ihrer eigenen Adresse ab (`/auth`, `/api`). Es gibt keine Konfiguration zur Laufzeit, kein CORS und keine Cookies einer fremden Seite.
- **API-Zugriff typisiert** mit `openapi-fetch` und den Typen aus `@kanalcrm/contracts`. Jede Anfrage trägt das aktuelle Zugriffstoken; antwortet die API mit 401, startet eine neue Anmeldung und merkt sich die Seite.
- **Auslieferung** als eigenes Image `kanalcrm-web`: Caddy liefert die gebauten Dateien ohne Root-Rechte und mit schreibgeschütztem Dateisystem aus. Der Reverse Proxy leitet alles außer `/auth` und `/api` dorthin.
- **Content-Security-Policy** setzt der Web-Container: nur eigene Skripte, Styles und Verbindungen, keine Rahmen, keine fremden Quellen. Inline-Skripte und Inline-Styles sind damit ausgeschlossen.
- **Tests:** Vitest mit jsdom und Testing Library für Komponenten und Anmeldelogik. Dazu ein Browser-Test mit Playwright in der CI gegen den ganzen Stack mit echtem Keycloak.

## Folgen

- Ein gestohlenes Token lässt sich nicht aus dem Browser-Speicher lesen. Der Preis ist die kurze Weiterleitung beim Neuladen.
- Ungespeicherte Eingaben gehen verloren, wenn eine Neuanmeldung nötig wird, etwa nach dem Ende der Sitzung im Login-Dienst. Formulare mit viel Eingabe brauchen später einen eigenen Schutz.
- Die Weboberfläche braucht keine Umgebungsvariablen und läuft unter jedem Hostnamen, den der Reverse Proxy bedient.
- Neue Abhängigkeiten ohne Inline-Skripte oder fremde Quellen wählen, sonst blockiert sie die Content-Security-Policy. Der Browser-Test meldet solche Verstöße.
