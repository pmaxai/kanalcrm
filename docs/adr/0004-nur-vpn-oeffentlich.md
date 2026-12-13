# 0004: Nur der VPN-Zugang ist aus dem Internet erreichbar

- **Status:** Angenommen
- **Datum:** 13.12.2026

## Kontext

Backend und Datenbank sollen nicht im Internet hängen. Das Büro und die iPhones und iPads der Techniker brauchen trotzdem einen sicheren Zugang, auch unterwegs.

## Entscheidung

- Das VPN-Gateway (strongSwan) ist der einzige Dienst mit einem öffentlich erreichbaren Port.
- iPhones und iPads nutzen das eingebaute iOS-VPN (IKEv2) als App-VPN: Nur der Verkehr der CRM-App geht durch den Tunnel.
- Die Geräte sind über Apple Business Manager als betreute Geräte eingerichtet. Das MDM (Mosyle Business) verteilt App, VPN-Profil und ein Zertifikat pro Gerät.
- Das Büro hält eine dauerhafte IPsec-Verbindung zum Gateway. Laptops außerhalb des Büros nutzen IKEv2 mit Gerätezertifikat.
- Es gibt keine eingehenden Webhooks. Mails (Microsoft 365), Apple-Push, SIP und Sicherungen sind nur ausgehende Verbindungen.
- Hinter dem VPN prüft die API trotzdem bei jedem Aufruf Login und Rechte.

## Folgen

- Kleinste Angriffsfläche: Ein Angreifer sieht nur den VPN-Port.
- Ein VPN-Zertifikat allein öffnet nichts, weil jeder Aufruf zusätzlich ein Login mit Zwei-Faktor-Anmeldung braucht.
- Vor dem Rollout wird mit zwei Geräten getestet, ob das App-VPN mit Mosyle zuverlässig läuft. Klappt das nicht, schickt ein Always-on-VPN den ganzen Geräteverkehr durch den Tunnel.
- Jeder künftige öffentliche Zugang (z. B. ein Portal für Hausverwaltungen) braucht eine eigene Entscheidung und eine abgeschottete Empfangsstelle ohne direkten Datenbankzugriff.
