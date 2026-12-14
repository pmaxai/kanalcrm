# 0017: Anmeldung der Techniker-App

- **Status:** Angenommen
- **Datum:** 14.12.2026

## Kontext

Die App meldet sich wie die Weboberfläche per OpenID Connect mit PKCE am Login-Dienst an ([ADR 0005](0005-eigener-login-dienst.md), [ADR 0011](0011-basisdienste.md)). Techniker arbeiten aber tagelang mit dem iPhone, oft ohne Netz, und sollen sich nicht jedes Mal mit Passwort und Zwei-Faktor-Code anmelden. Eine Sitzung im Login-Dienst endet nach 30 Minuten ohne Nutzung. Gleichzeitig liegen auf dem Gerät Kundendaten, die bei Verlust oder Weitergabe des iPhones geschützt sein müssen.

## Entscheidung

- **Eigener öffentlicher Client `crm-app`** im Realm `kanalcrm`: Authorization Code mit PKCE (S256), Rücksprung nur nach `com.antalyse.kanalcrm:/oauth/callback`, keine Passwort-Übergabe. Seine Zugriffstokens tragen die Zielgruppe `crm-api`; die API prüft sie wie die der Weboberfläche.
- **Anmeldefenster des Systems** (`ASWebAuthenticationSession`) in einer flüchtigen Sitzung: Die App sieht das Passwort nie, teilt keine Cookies mit Safari, und iOS fragt nicht nach, ob die App sich anmelden darf. Jede Anmeldung verlangt Passwort und Zwei-Faktor-Code.
- **Dauerhafte Anmeldung mit Offline-Token** (Scope `offline_access`): Der Refresh-Token hängt nicht an der Sitzung im Browser. Er gilt, solange die App mindestens alle 30 Tage ein Token erneuert (Vorgabe von Keycloak für Offline-Sitzungen). Die App erneuert das Zugriffstoken eine Minute vor Ablauf und bei einer Antwort 401 einmal.
- **Ablage im Schlüsselbund:** Tokens und der letzte Stand von `GET /api/me` liegen als ein Eintrag mit `WhenUnlockedThisDeviceOnly`: nur auf diesem Gerät, nicht in Backups, nur bei entsperrtem Gerät lesbar. Nach einer Neuinstallation verwirft die App einen alten Eintrag.
- **Sperre mit Face ID oder Gerätecode** beim Start und nach mehr als fünf Minuten im Hintergrund. Im App-Umschalter und während der Abfrage verdeckt ein Sichtschutz den Inhalt.
- **Abmelden** beendet die Offline-Sitzung im Login-Dienst (Logout-Endpunkt mit dem Refresh-Token) und löscht Schlüsselbund, Dateien und Zwischenspeicher der App. Die Adresse des CRM bleibt. Ohne Netz wird nur lokal gelöscht.
- **Wechselt die Adresse des CRM**, verwirft die App die Anmeldung, weil sie zum alten Server gehört.
- **Code für OpenID Connect von Hand:** Discovery, Token-Tausch, Erneuerung und Abmelden sind rund 200 Zeilen mit Tests. Das Protokoll gehört zum Login-Dienst, nicht zum Vertrag des CRM, deshalb gilt hier nicht die Regel „Netzwerk-Code aus `packages/contracts`“. AppAuth wäre die Alternative: Objective-C mit Rückruf-Schnittstelle, und das Abmelden ohne Browser müssten wir trotzdem selbst schreiben.

## Folgen

- Ein Techniker meldet sich nur nach dem Abmelden, nach 30 Tagen ohne App oder wenn der Admin seine Sitzungen in Keycloak beendet neu an. Dazwischen genügt Face ID.
- Ein verlorenes Gerät löscht das MDM. Zusätzlich kann der Admin in Keycloak unter „Sessions“ die Offline-Sitzung des Benutzers beenden; die App merkt das bei der nächsten Erneuerung und meldet ab.
- Ohne Gerätecode lässt sich die App nicht entsperren. Betreute Geräte bekommen den Code ohnehin über Mosyle.
- Der Realm wird nur beim ersten Start von Keycloak eingelesen. Eine Installation von vor dieser Entscheidung braucht den Client `crm-app` aus `infra/images/keycloak/realm-kanalcrm.json`, importiert in der Admin-Konsole.
- Der Stack-Test spielt die Anmeldung der App gegen das echte Keycloak durch: PKCE, Offline-Token, Erneuerung und Abmelden.
