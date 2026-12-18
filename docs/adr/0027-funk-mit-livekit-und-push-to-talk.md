# 0027: Funk mit LiveKit im privaten Netz und Apples Push-to-Talk

- **Status:** Angenommen; Wecken und Zugang vom gesperrten iPhone sind ergänzt durch [0028](0028-funkschluessel-gesperrte-iphones.md)
- **Datum:** 18.12.2026

## Kontext

Der Funk über die App soll die Funkgeräte ablösen (Konzept, „Funk über die App“). Der Product Owner hat am 18.12.2026 entschieden: zuerst nur der Kanal „Zentrale“ mit allen Technikern und der Disposition (#115, #116), Team- und Einzelkanäle danach (#117). Funksprüche werden nicht aufgezeichnet. Techniker schalten den Funk selbst ein und aus. Ein Notruf mit Vorrang kommt später (#118).

Ein iPhone empfängt Funk nur zuverlässig, wenn das System die App weckt; eine dauerhafte Verbindung im Hintergrund lässt iOS nicht zu. Das CRM ist nur über das VPN erreichbar (ADR 0004), Sprache braucht aber eine direkte Verbindung mit wenig Verzögerung.

## Entscheidung

- **Medienserver LiveKit im privaten Netz.** Ein LiveKit-Server läuft als eigener Dienst im Stack (Profil `funk`). Den Verbindungsaufbau macht der Client über WebSocket am Reverse Proxy unter `/funk`. Die Sprache geht per WebRTC direkt an die Ports 7882/UDP und 7881/TCP der App-VM, an ihre private Adresse und nur über das VPN. Öffentlich erreichbar bleibt nur der VPN-Port (ADR 0004).
- **Zugänge von der API.** Die API gibt Disposition und Technikern einen Zugang für 10 Minuten aus. Er erlaubt hören und mit dem Mikrofon sprechen, sonst nichts. Das Format ist das von LiveKit: ein mit dem gemeinsamen Geheimnis signiertes JWT, gebaut mit `jose`, das die API schon nutzt. Andere Rollen bekommen keinen Zugang.
- **Wecken über Apples Push-to-Talk.** Die App nutzt Apples PushToTalk-Framework. Schaltet der Techniker den Funk ein, meldet sie den Push-Token des Geräts an. Wer die Sprechtaste drückt, ruft `POST /radio/channels/central/wake` auf. Die API schickt dann allen anderen Geräten einen Push vom Typ `pushtotalk` über APNs, direkt per HTTP/2 mit einem ES256-Schlüssel des Apple-Developer-Kontos. Die Nachricht enthält nur den Namen des Sprechers (Fachliche Regel 12). Geweckt verbindet sich die App mit dem Medienserver und spielt den Funkspruch ab.
- **Disposition im Browser.** Eine Funk-Leiste über jeder Seite verbindet sich mit `livekit-client`. Gesprochen wird mit gedrückter Taste oder Leertaste, beim Sprechen weckt sie die iPhones.
- **Keine Aufzeichnung, kein Verlauf.** Der Medienserver zeichnet nichts auf. Das CRM speichert keine Funksprüche und auch nicht, wer wann gefunkt hat. Es kennt nur, welche Geräte den Funk gerade eingeschaltet haben. Logs enthalten Zahlen, keine Namen. Damit ist der Funk keine Kontrollmaßnahme über Protokolle.
- **Schlüssel nur auf dem Server.** Geheimnis des Medienservers und APNs-Schlüssel stehen nur in `infra/.env`. Ohne Medienserver gibt es keinen Funk; ohne APNs-Schlüssel funkt der Browser, iPhones werden aber nicht geweckt.

## Folgen

- Neue Ports auf der App-VM: Die Sicherheitsgruppe muss 7881/TCP und 7882/UDP aus dem VPN-Netz durchlassen, sonst verbindet sich niemand.
- Ein Funkspruch beginnt erst, wenn die Geweckten verbunden sind. Wie lange das mit App-VPN dauert, zeigt der Test mit zwei Geräten (Konzept, VPN-Test). Die ersten Worte eines Funkspruchs können bei Geweckten fehlen, solange der Sprecher nicht kurz wartet.
- Für Push-to-Talk braucht das Apple-Developer-Konto die Fähigkeit „Push to Talk“, und der Kontoinhaber muss die aktuelle Programmvereinbarung angenommen haben.
- Neue Abhängigkeiten: der Server `livekit/livekit-server` (Apache 2.0) als Image, `livekit-client` im Browser und das LiveKit-SDK für Swift in der App (#116).
- Team- und Einzelkanäle sind weitere Räume desselben Medienservers mit eigenen Zugängen (#117).
