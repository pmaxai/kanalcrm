# 0021: Routendienst mit OSRM und OpenStreetMap-Daten

- **Status:** Angenommen
- **Datum:** 16.12.2026

## Kontext

Die Abrechnung braucht die Kilometer der einfachen Strecke vom Startpunkt (Firmensitz oder Außenstelle) zum Objekt. Bisher trägt sie der Techniker ein, mit dem Wert vom letzten Einsatz am selben Objekt als Vorschlag. Das Konzept sieht einen Routendienst im privaten Netz mit OpenStreetMap-Daten vor (#79). Ein fremder Routenplaner (etwa Google) bekäme die Lage jedes Kunden. Die Koordinaten kommen seit [ADR 0020](0020-koordinaten-adressregister.md) aus dem Adressregister.

Der Product Owner hat am 16.12.2026 entschieden: kaufmännisch auf ganze Kilometer runden, die berechneten Kilometer gehen denen vom letzten Einsatz vor, der Startpunkt gilt je Einsatz.

## Entscheidung

- **OSRM** ([Open Source Routing Machine](https://project-osrm.org)) im eigenen Image `routing`, mit dem Profil für Autos und dem Verfahren MLD. Gerechnet wird die schnellste Route; ihre Länge sind die Kilometer.
- **Karte von Geofabrik:** Die CI lädt beim Bauen den Österreich-Auszug vom Stand `EXTRACT` (Datum im Dockerfile, mit Prüfsumme) und rechnet ihn vor. Zur Laufzeit geht keine Verbindung nach außen. Der Dienst hat keinen Port nach außen und bekommt nur Koordinaten, nie Adressen.
- **Rechnen im CRM:** Die API rechnet beim Planen und Ändern eines Einsatzes sofort (höchstens 1,5 Sekunden), der Worker danach jede Runde alles, was fehlt oder veraltet ist. Am Einsatz stehen die Kilometer und die Koordinaten, aus denen sie entstanden sind; liegen Startpunkt oder Objekt heute woanders, gilt der Wert als veraltet und wird neu gerechnet. Nach erfasster Abrechnung rechnet das CRM nicht mehr nach, dann gelten die erfassten Kilometer.
- **Runden:** ab 500 m auf den nächsten ganzen Kilometer.
- **Quellenangabe:** Wo berechnete Kilometer stehen, steht „© OpenStreetMap-Mitwirkende“, wie es die Lizenz der Daten (ODbL) verlangt.
- **Datenimages bauen nur bei Änderung:** Die CI baut `routing` und `address-register` nur neu, wenn sich ihr Verzeichnis geändert hat (Tag `tree-<Git-Baum>`); sonst bekommt das vorhandene Image nur die neuen Tags. Im Stack-Test rechnet der Routendienst nur einen Ausschnitt um Wien und Moosbrunn (`tests/compose.routing-test.yaml`), damit der Test schnell bleibt. Weil Geofabrik langsam liefert (rund eine Viertelstunde für Österreich), hält die CI den Auszug je Stand im Cache von GitHub Actions und legt ihn vor dem Bauen nach `map/`.

## Folgen

- Kilometer stimmen ohne Nachschlagen; der Techniker kann den Vorschlag ändern. Ohne Koordinaten oder Straßenverbindung sagt das CRM, warum es nichts vorschlägt; ist der Dienst nicht erreichbar, rechnet es später nach.
- Das Image enthält die vorgerechnete Karte und ist entsprechend groß (Größenordnung Gigabyte). `osrm-routed` liest sie mit `--mmap` aus den Dateien, statt sie ganz in den Arbeitsspeicher zu laden.
- Das vollständige Österreich-Image entsteht erst beim Veröffentlichen nach dem Merge auf `main`; der Stack-Test prüft dieselben Schritte mit dem Ausschnitt.
- Neuer Kartenstand: Ein PR ändert `EXTRACT`. Neue Straßen wirken nur auf Einsätze, deren Kilometer danach neu gerechnet werden.
