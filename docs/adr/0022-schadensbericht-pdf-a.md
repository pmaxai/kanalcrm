# 0022: Schadensbericht als PDF/A aus der API, Fotos verkleinert, Anhänge unter der Grenze von Microsoft Graph

- **Status:** Angenommen
- **Datum:** 17.12.2026

## Kontext

Zu jedem Einsatz mit Bericht entsteht ein Schadensbericht, der mit der Rechnung an den Kunden geht und bei Versicherungsfällen an das Schadenpostfach des Versicherers (#99). Das Konzept verlangt ein archivtaugliches PDF (PDF/A) und sah dafür einen eigenen PDF-Dienst mit HTML-Vorlagen vor (z. B. Gotenberg). Rechnungen und Mahnungen entstehen aber schon in der API mit pdfkit, ohne eigenen Dienst.

Der Product Owner hat am 17.12.2026 entschieden: je Einsatz ein PDF, auch an der Sammelrechnung; ändern sich Bericht oder Fotos nach dem Versand, entsteht eine neue Fassung, die das Büro per Knopf schickt; an den Versicherer geht nur der Schadensbericht; im PDF bis zu 16 Fotos verkleinert, alle Fotos mit Zeit und Prüfsumme in einer Liste, die Originale bleiben im CRM.

Fotos vom iPhone haben 3 bis 6 MB. Microsoft Graph nimmt mit `sendMail` höchstens 4 MB je Anfrage, Anhänge gehen Base64-kodiert mit (ein Drittel mehr). Größere Anhänge gingen nur über einen Entwurf mit Upload-Sitzung; dafür bräuchte die App das Recht `Mail.ReadWrite` und könnte das Postfach lesen.

## Entscheidung

- **Kein PDF-Dienst:** Die API erzeugt den Schadensbericht mit pdfkit als PDF/A-3b, mit eingebetteter Schrift DejaVu Sans (Paket `dejavu-fonts-ttf`) und sRGB-Farbprofil. Ein Dienst weniger im Betrieb; die Vorlage ist Code und wird getestet.
- **Fassungen:** Eine Fassung hält den Inhalt fest, wie er beim Erstellen war (Auftrag, Parteien, Versicherungsfall, Bericht, Liste der Fotos). Die erste entsteht mit der Rechnung, jede weitere, wenn sich danach Bericht, Fotos oder Versicherungsfall ändern. Das PDF entsteht bei Bedarf immer gleich aus Fassung und Originalen; gespeichert wird es nicht.
- **Vorschauen:** Die API verkleinert jedes Foto beim Hochladen einmal (Paket `jimp`, reines JavaScript): längste Seite höchstens 1000 Pixel, JPEG, höchstens 110 KB. Die Vorschau liegt im Volume `media` unter `previews/`, getrennt vom unveränderten Original. Fehlt sie, entsteht sie aus dem Original, aber nur, wenn dessen Prüfsumme stimmt. 16 Fotos ergeben so höchstens rund 2 MB.
- **Anhänge unter der Grenze:** Der Worker hängt Rechnung und Schadensberichte an, solange alle Anhänge zusammen höchstens 2,5 MB haben. Passt ein Schadensbericht nicht mehr hinein, geht er in einer eigenen E-Mail an dieselbe Adresse. Die Rechte der App bleiben bei `Mail.Send`.
- **Zugriff:** Nur die API schreibt ins Volume `media`; der Worker liest es für die Anhänge.

## Folgen

- Der Schadensbericht kommt ohne zusätzlichen Dienst und ohne neue Rechte in Microsoft 365 aus.
- Eine Sammelrechnung mit vielen Einsätzen kann mehrere E-Mails ergeben: die Rechnung mit den ersten Berichten, die übrigen einzeln.
- Das Verkleinern kostet beim Hochladen gut eine Sekunde je Foto; Fotos, die vor dieser Änderung hochgeladen wurden, verkleinert die API beim ersten PDF.
- Rechnungen und Mahnungen sind noch kein PDF/A. Sollen sie es werden, geht das mit derselben Schrift in einem eigenen Issue.
- Die Zeile „PDF-Dienst“ im Konzept entfällt.
