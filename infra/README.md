# Infrastruktur

Hier entstehen die Docker-Compose-Dateien für die App-VM, die Konfiguration des VPN-Gateways und Skripte für Sicherung und Wiederherstellung. Noch leer.

**Regeln:**

- Keine Geheimnisse, keine echten Hostnamen, IP-Adressen oder Zertifikate im Repo. Werte kommen aus Dateien auf dem Server, die nicht eingecheckt werden. Vorlagen heißen `*.example`.
- Kein Dienst bekommt einen öffentlich erreichbaren Port außer dem VPN-Gateway, siehe [ADR 0004](../docs/adr/0004-nur-vpn-oeffentlich.md).
- Test- und Produktionsumgebung sind getrennt, siehe [ADR 0003](../docs/adr/0003-betrieb-exoscale-docker-compose.md).
