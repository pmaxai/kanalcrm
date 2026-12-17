# 0023: Markierungen als Vektoren in einem eigenen Format statt PencilKit

- **Status:** Angenommen
- **Datum:** 17.12.2026

## Kontext

Techniker markieren auf Fotos, wo der Schaden ist: Pfeile, Kreise, Freihand und Text, mit Finger oder Apple Pencil, auch ohne Netz (#100). Das Original und seine Prüfsumme bleiben unverändert, die Markierungen sind eine eigene Ebene. Auftragskarte und Schadensbericht zeigen beide Fassungen. Das Konzept nennt dafür PencilKit.

PencilKit speichert Zeichnungen in einem Format von Apple (`PKDrawing`), das nur Apple-Geräte lesen und zeichnen können. API und Weboberfläche laufen aber unter Linux und im Browser und müssten die Markierungen trotzdem zeigen und ins PDF bringen. PencilKit kennt außerdem keine Pfeile, Kreise oder Texte als eigene Formen, nur Striche.

Der Product Owner hat am 17.12.2026 entschieden: Nur der Techniker markiert, in der App und bis zum Abschluss des Einsatzes; im Schadensbericht stehen Original und markierte Fassung nebeneinander.

## Entscheidung

- **Eigenes Format im Vertrag:** Eine Markierung ist `AnnotationShape` mit Art (`arrow`, `ellipse`, `freehand`, `text`), Farbe (`red`, `yellow`, `white`), Punkten und bei Text dem Text. Punkte sind Anteile des aufrecht angezeigten Fotos, (0, 0) links oben; so passen sie zu jeder Größe der Darstellung. Pfeil und Kreis haben zwei Punkte, Freihand bis zu 2000, Text einen; höchstens 100 Markierungen je Foto.
- **Gleiches Aussehen überall:** Strichstärke 0,8 %, Pfeilspitze 6 % mit 28° je Seite, Schrift 4,5 % der längeren Seite, fett; Rot #E53935, Gelb #FDD835, Weiß #FFFFFF. Die App zeichnet mit SwiftUI (`Canvas`), die Weboberfläche mit SVG, das PDF mit pdfkit als Vektoren über der Vorschau des Fotos.
- **Eine Ebene je Foto:** Die API speichert die aktuelle Ebene in `media_annotation`, getrennt von `media_asset`; jede Änderung steht mit altem und neuem Inhalt im Audit-Log. Das Original wird nicht angefasst.
- **Bis zum Abschluss, nach der Uhr am iPhone:** Die App schickt die Ebene mit dem Zeitpunkt der Änderung. Das CRM nimmt sie an, solange dieser Zeitpunkt vor dem Abschluss liegt, auch wenn sie offline erst später ankommt; ein älterer Stand als der gespeicherte ändert nichts. Eine Uhr mehr als zehn Minuten vor der des Servers lehnt es ab.
- **Aufrecht:** Die Koordinaten gelten für das Foto, wie es mit seiner EXIF-Ausrichtung angezeigt wird. iPhone, Browser und die Vorschauen der API (`jimp`) richten Fotos danach aus.

## Folgen

- API, Weboberfläche und PDF zeigen Markierungen ohne Apple-Software; der Vertrag prüft sie wie jede andere Eingabe.
- Das Aussehen ist an drei Stellen umgesetzt (App, Web, API) und muss bei Änderungen gemeinsam angepasst werden; die Werte stehen hier.
- Druckempfindlichkeit und Pinselarten von PencilKit gibt es nicht; für Schadensmarkierungen reichen gleichmäßige Striche.
- Markiert werden nur Fotos, deren Original auf dem iPhone liegt, also die eigenen.
