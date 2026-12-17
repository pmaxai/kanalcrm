# 0024: Unterschriebene Dokumente entstehen als PDF auf dem iPhone

- **Status:** Angenommen
- **Datum:** 17.12.2026

## Kontext

Der Kunde unterschreibt vor Ort den Arbeitsbericht mit Bericht, Zeiten und Positionen mit Preisen (#101, Entscheidung des Product Owners vom 17.12.2026). Das unterschriebene PDF soll sofort ansehbar sein, auch ohne Netz. Unterschriebene Dokumente sind unveränderlich; eine Korrektur ist eine neue Fassung (fachliche Regel 4). Ohne unterschriebenen Arbeitsbericht schließt kein Einsatz ab; unterschreibt der Kunde nicht, braucht es einen Grund.

Das CRM kann das PDF ohne Netz nicht erzeugen. Würde es das PDF später selbst noch einmal erzeugen, gäbe es zwei Fassungen: die, die der Kunde gesehen hat, und die im CRM.

## Entscheidung

- **Das PDF vom iPhone ist das Dokument.** Die App erzeugt den Arbeitsbericht mit `UIGraphicsPDFRenderer` im Format A4, mit beiden Unterschriften als Striche, Namen in Druckschrift und Zeitpunkten. Sie bildet die Prüfsumme (SHA-256) und legt das PDF unverändert in ihrer Ablage ab. So zeigt sie es sofort, auch ohne Netz.
- **Wie bei den Fotos:** Die App meldet das Dokument mit Prüfsumme, Unterschriften (Name, Zeitpunkt, sonst Grund) und Bruttosumme an (`POST /visits/{visitId}/documents`) und lädt das PDF hoch (`PUT /documents/{documentId}/content`). Das CRM prüft Größe und Prüfsumme, legt das PDF unverändert im Volume `media` unter `documents/` ab und setzt einen eigenen Zeitstempel. Die Fassung vergibt das CRM je Einsatz.
- **Vor dem Abschluss:** Im Ausgang der App stehen Abrechnung, Arbeitsbericht (Anmelden und Hochladen) und Abschluss in dieser Reihenfolge. Das CRM nimmt den Abschluss nur an, wenn ein hochgeladener Arbeitsbericht vorliegt. Was vor dem Abschluss unterschrieben wurde, kommt auch offline später noch an; danach Entstandenes lehnt es ab.
- **Korrektur:** Wartet der Abschluss, weil Bericht oder Abrechnung strittig sind, geht der zugehörige Arbeitsbericht nicht hinaus; beim nächsten Abschließen wird neu unterschrieben. Jede Unterschrift ist eine neue Fassung, ältere bleiben sichtbar und als ersetzt markiert.
- **Mit der Rechnung:** Die Rechnungsmail hängt den neuesten hochgeladenen Arbeitsbericht jedes Einsatzes an, unverändert und vorher gegen die Prüfsumme geprüft.
- **Kopf des Berichts:** Damit die App den Rechtsträger nennen kann, liefert `GET /my-visits` dessen Namen, Adresse, Telefon und E-Mail mit; Kunden- und Rechnungsdaten weiterhin nicht.

## Folgen

- Kunde, Techniker und Büro sehen dasselbe PDF; das CRM erzeugt es nicht nach.
- Das Aussehen des Arbeitsberichts liegt in der App; eine Änderung braucht einen neuen App-Build.
- Was im PDF steht, rechnet die App mit denselben Regeln wie das CRM (ADR 0019); verbindlich bleibt die Rechnung, das sagt der Arbeitsbericht auch.
- App-Versionen ohne Unterschrift können Einsätze nicht mehr abschließen; der Techniker braucht den neuen Build.
- Dieselbe Ablage nehmen später der Auftrag mit Preisinfo und die Abtretungserklärung (#109).
