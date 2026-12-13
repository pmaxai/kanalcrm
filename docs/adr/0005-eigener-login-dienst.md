# 0005: Eigener Login-Dienst mit OpenID Connect

- **Status:** Angenommen
- **Datum:** 13.12.2026

## Kontext

Büro, Techniker und später externe Rollen melden sich am CRM an. Nicht jeder Mitarbeiter bekommt ein Microsoft-365-Konto, daher scheidet Entra ID als zentrale Anmeldung aus.

## Entscheidung

- Ein eigener Login-Dienst läuft im privaten Netz und spricht OpenID Connect.
- Zwei-Faktor-Anmeldung ist für alle Konten Pflicht.
- Weboberfläche und App melden sich per OpenID Connect mit PKCE an. Die API prüft die Tokens selbst.
- Der Login-Dienst kennt nur die Identität. Rollen, Teams und Rechte verwaltet das CRM in seiner eigenen Datenbank.
- Ob Keycloak oder Zitadel, entscheiden wir mit dem PR, der den Login-Dienst einrichtet.

## Folgen

- Unabhängig von Microsoft-Lizenzen und von jedem US-Anbieter.
- Ein Dienst mehr, den wir betreiben, sichern und aktualisieren.
- Weil Rechte im CRM liegen, lässt sich der Login-Dienst später austauschen.
