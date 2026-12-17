# 0026: Freigabelinks auf Videos über den Objektspeicher von Exoscale

- **Status:** Angenommen
- **Datum:** 17.12.2026

## Kontext

Kunde und Versicherung sollen die Videos der Kanalkamera eines Einsatzes ansehen und herunterladen können (#112). Als Mailanhang sind sie zu groß, und das CRM ist nur über das VPN erreichbar; öffentlich ist nur der VPN-Port des Gateways. Ein Link für Externe braucht also etwas, das aus dem Internet erreichbar ist.

Zur Wahl standen eine eigene Freigabeseite über das Gateway, Freigaben in Microsoft 365 (SharePoint) und der Objektspeicher von Exoscale in Wien. Der Product Owner hat sich am 17.12.2026 für den Objektspeicher entschieden. Abrufe des Links werden dabei nicht protokolliert; das nimmt er in Kauf. Die Gültigkeit ist wählbar: 7 Tage, 14 Tage, 30 Tage, 6 Monate oder 1 Jahr.

## Entscheidung

- **Kopien im Objektspeicher, nicht das CRM im Internet.** Für einen Link kopiert der Worker die ausgewählten Videos unverändert in einen Bucket des Objektspeichers (Exoscale SOS, Zone `at-vie-1`), dazu eine einfache HTML-Seite ohne Skripte und ohne fremde Quellen. Das CRM selbst bleibt nur über das VPN erreichbar.
- **Nicht erratbare Adresse.** Seite und Videos liegen unter `s/<token>`, mit 32 Zufallsbytes als Token. Nur diese Objekte sind öffentlich lesbar, der Bucket ist nicht auflistbar. Wer die Adresse kennt, sieht die Seite, sonst nichts. Signierte Adressen kommen nicht in Frage, weil sie höchstens 7 Tage gelten.
- **Nur, was der Empfänger braucht.** Die Seite zeigt Rechtsträger, Auftragsnummer, Tag des Einsatzes, je Video vorher/nachher, Aufnahmezeit, Länge, Größe, Prüfsumme und den letzten gültigen Tag. Namen und Adressen von Kunden stehen nicht darauf.
- **Ablauf und Widerruf löschen.** Ein Link gilt bis zum Ende seines letzten Tages in Wien. Danach, oder sobald jemand ihn widerruft, löscht der Worker Seite und Videos, die Seite zuerst. Die Kopie ist die einzige Stelle, an der ein Link wirkt.
- **Mails warten auf die Kopie.** Eine Mail mit Link geht erst hinaus, wenn alle Videos und die Seite im Objektspeicher liegen. Nach fünf gescheiterten Versuchen gilt der Link als fehlgeschlagen, seine Mails gehen nicht hinaus.
- **Schlüssel nur im Worker.** Die API kennt nur die Adresse des Buckets, um Links zu bilden. Zugangsschlüssel des Objektspeichers bekommt nur der Worker, mit einer Rolle, die nur Objekte in diesem Bucket schreiben, freigeben und löschen darf. Er spricht den Speicher über die S3-Schnittstelle mit dem offiziellen AWS SDK an.
- **Audit.** Erzeugen, Verschicken, Widerrufen, Bereitstellen, Ablauf und Löschen stehen im Audit-Log.

## Folgen

- Videos von Kunden liegen für die Zeit eines Links außerhalb des CRM, bei Exoscale in Wien, die schon Auftragsverarbeiter für das CRM sind.
- Wer einen Link weitergibt, gibt die Videos weiter; Widerruf beendet das sofort für alle.
- Abrufe sind nicht nachvollziehbar.
- Das Hosting legt Bucket, Rolle und Schlüssel bei Exoscale an und erlaubt dem Gateway den Weg zum Objektspeicher. Ohne diese Einrichtung gibt es keine Links; alles andere läuft weiter.
- Das CRM wird nicht aus dem Internet erreichbar; die Regel aus CLAUDE.md („Niemals … aus dem Internet erreichbar machen“) bleibt unberührt.
