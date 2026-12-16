# 0020: Koordinaten der Objekte aus dem Adressregister des BEV

- **Status:** Angenommen
- **Datum:** 16.12.2026

## Kontext

Der Routendienst (#79) braucht für jedes Objekt Koordinaten. Die Objekte haben nur Straße mit Hausnummer, Postleitzahl und Ort. Ein fremder Geokodierer (etwa Google) bekäme jede Kundenadresse, was das Konzept ausschließt. Nominatim mit OpenStreetMap im eigenen Stack bräuchte mehrere GB Speicher und einen langen Import.

Das BEV gibt das Österreichische Adressregister als „Adresse Relationale Tabellen – Stichtagsdaten“ unentgeltlich unter CC BY 4.0 ab: alle amtlichen Adressen mit Zugangskoordinate, zweimal im Jahr (Stichtage 1. April und 1. Oktober), als CSV in MGI/Gauß-Krüger (EPSG 31254 bis 31256). Der Product Owner hat sich am 16.12.2026 dafür entschieden.

## Entscheidung

- Das Image `address-register` lädt beim Bauen in der CI den Stichtag aus `RELEASE` vom BEV und enthält `ADRESSE.csv` und `STRASSE.csv`. Im Stack legt es die Dateien in ein Volume; zur Laufzeit geht keine Verbindung nach außen.
- Der Worker lädt einen neuen Stichtag neben den alten in `address_point` (Postleitzahl, Straßenschlüssel, Hausnummer, Buchstabe, WGS84) und schaltet dann um, sodass nie ein halber Bestand gilt. Die Umrechnung macht `proj4` mit derselben Helmert-Transformation wie PROJ.
- Das CRM sucht die Adresse eines Objekts nach Postleitzahl, Straße und Hausnummer. Ein gemeinsamer Straßenschlüssel macht Schreibweisen wie „Str.“, „ß/ss“, Umlaute, „Sankt/St.“, Punkte und Bindestriche gleich. Gibt es die Hausnummer nicht, bleibt das Objekt ohne Koordinaten, statt eine ungefähre Lage zu raten.
- Beim Anlegen und Ändern sucht die API sofort, der Worker nach jedem neuen Stichtag alle Objekte noch einmal.
- Wo das CRM Koordinaten zeigt, steht die verlangte Quellenangabe „© Österreichisches Adressregister, Stichtagsdaten vom TT.MM.JJJJ“.

## Folgen

- Kundenadressen verlassen das CRM nicht. Die Daten belegen in PostgreSQL rund 2,5 Millionen Zeilen.
- Ungewöhnlich geschriebene Adressen findet das CRM nicht; das Büro sieht das am Objekt und korrigiert die Adresse. Ohne Koordinaten gibt es keine berechneten Kilometer, die Eingabe von Hand bleibt.
- Für einen neuen Stichtag ändert ein PR `RELEASE` im Dockerfile. Der Worker lädt ihn nach dem Neustart des Stacks und sucht alle Objekte neu.
- Ändert sich der Straßenschlüssel, erhöht ein PR `IMPORT_VERSION`; der Worker lädt denselben Stichtag dann noch einmal.
