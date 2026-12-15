# 0019: Die Techniker-App rechnet Preise ohne Netz

- **Status:** Angenommen
- **Datum:** 15.12.2026

## Kontext

Techniker arbeiten oft im Keller oder im Schacht, ohne Netz und damit ohne VPN zum CRM. Kunden fragen vor Ort, was der Einsatz kostet. Der Product Owner hat am 15.12.2026 entschieden: „Preise ändern sich nicht so oft und der Techniker sollte die Preise auch ohne Netz dem Kunden nennen können.“

Bisher bekam die App keine Preisdaten (Entscheidung „Einsätze in der App“ vom selben Tag), und nur das CRM rechnet (`apps/api/src/billing/calculate.ts`). Die Regeln sind überschaubar, aber genau: angefangene Viertelstunden, Kilometer über den enthaltenen, Zuschlag nach dem Arbeitsbeginn in Wien mit österreichischem Feiertagskalender, Abschlag zuletzt, kaufmännische Rundung auf ganze Cent, Umsatzsteuer nach dem Status des Rechtsträgers.

## Entscheidung

- `GET /my-visits` liefert je Einsatz `prices`: Preisliste und Preisstand, wie die Abrechnung sie nehmen würde (nach dem ersten Erfassen die festgehaltenen), den Abschlag des Rechnungsempfängers und die Umsatzsteuer nach dem Status des Rechtsträgers am geplanten Tag. Die App legt sie mit dem Einsatz auf dem Gerät ab.
- Die App rechnet mit denselben Regeln wie das CRM (`apps/ios/KanalCRM/Billing/PriceCalculator.swift`). Verbindlich bleibt die Rechnung des CRM; was die App rechnet, ist Auskunft für den Kunden.
- Damit beide Rechnungen nicht auseinanderlaufen, gibt es gemeinsame Rechenbeispiele in `packages/contracts/examples/billing-examples.json`. Die Tests des CRM und der App laufen gegen dieselbe Datei und verlangen dieselben Positionen, Texte und Beträge. Wer eine Regel ändert, ändert zuerst die Beispiele; dann schlagen beide Seiten fehl, bis beide angepasst sind.

## Folgen

- Preise, Abschläge und der Umsatzsteuer-Status liegen auf den iPhones, geschützt wie die Einsätze (Dateischutz, Löschen beim Abmelden). Kundennamen und Rechnungen bleiben weiter im CRM.
- Eine Regel gibt es zweimal, in TypeScript und in Swift. Die Rechenbeispiele sind die Abnahme; neue Fälle kommen in die Datei, nicht nur in die Tests einer Seite.
- Ändert das Büro Preise, sieht die App sie beim nächsten Laden. Bis dahin rechnet sie mit dem letzten Stand; das CRM rechnet beim Senden der Abrechnung neu.
- Neue Regeln in der Preislogik brauchen eine neue App-Version, bevor sie im CRM gelten, sonst nennt die App ohne Netz falsche Beträge.
