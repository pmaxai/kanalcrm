# 0025: Videos im Hintergrund hochladen und im Browser abspielen, mit Tickets

- **Status:** Angenommen
- **Datum:** 17.12.2026

## Kontext

Die Techniker übernehmen Videos der Kanalkamera aus der Fotomediathek des iPhones in den Einsatz (#102). Ein Video ist meist kleiner als 1 GB, selten bis 2 GB (Product Owner, 17.12.2026). Das Konzept verlangt, dass der Upload im Hintergrund läuft, standardmäßig nur im WLAN. Das Büro soll die Videos auf der Auftragskarte abspielen und herunterladen.

Drei Dinge passen dazu nicht zum bisherigen Weg der Fotos:

- Die API liest ein Foto ganz in den Speicher (bis 30 MB). Ein Video von 2 GB geht so nicht.
- Hochladen im Hintergrund übernimmt bei iOS das System (`URLSession` im Hintergrund), auch wenn die App geschlossen ist und lange auf WLAN wartet. Das Zugriffstoken gilt aber nur Minuten und lässt sich dort nicht erneuern.
- Der Browser spielt ein Video mit `<video>` ab und lädt dabei Teile nach. Dabei kann er kein Zugriffstoken mitschicken; das Video ganz zu laden, bevor es spielt, ist bei 1 GB zu langsam.

## Entscheidung

- **Tickets statt Zugriffstoken für eine Aufnahme.** `POST /media/{mediaId}/tickets` gibt mit gültigem Zugriffstoken ein Ticket aus: 32 Zufallsbytes, nur für diese Aufnahme und einen Zweck. `upload` bekommen nur Techniker der Besetzung, solange das Original fehlt, gültig 7 Tage. `view` bekommt, wer die Aufnahme sehen darf, gültig 4 Stunden. Die Datenbank speichert nur die SHA-256 des Tickets.
- **`/media-tickets/{ticket}/content` ohne Zugriffstoken.** `PUT` nimmt das Original mit einem Upload-Ticket an, `GET` gibt es mit einem View-Ticket zurück, auch in Teilbereichen (`Range`) und mit `download=true` als Anhang. Ein unbekanntes oder abgelaufenes Ticket ergibt 404. Das CRM bleibt nur über das VPN erreichbar.
- **Prüfen beim Empfang.** Die API schreibt das Original beim Empfang in eine temporäre Datei und bildet dabei die Prüfsumme. Nur wenn Größe und SHA-256 zur Anmeldung passen, kommt die Datei an ihren Platz, schreibgeschützt. Mehr Bytes als angemeldet brechen sofort ab (413).
- **Hochladen durch das System.** Die App übergibt die Datei mit dem Ticket an eine `URLSession` im Hintergrund. Ohne Erlaubnis für Mobilfunk sperrt sie Mobilfunk und teure Netze (Hotspot) für die Anfrage. Das System weckt die App nach dem Upload; die App legt das Ergebnis in einer Datei ab und arbeitet es beim nächsten Öffnen ab. Ist ein Ticket abgelaufen, holt sie ein neues. Meldet das CRM eine falsche Prüfsumme, versucht sie es noch zweimal.
- **Dateischutz.** Die Kopien der Videos in der App sind bis zum ersten Entsperren nach dem Neustart geschützt (`completeUntilFirstUserAuthentication`), sonst könnte das System sie bei gesperrtem iPhone nicht lesen. Fotos und alle anderen Daten bleiben vollständig geschützt. Nach dem Upload löscht die App die Kopie; das Original bleibt in der Mediathek.
- **Keine Umwandlung.** Das CRM speichert und liefert das Original, wie es ist (MP4 oder MOV). Ein Standbild oder eine kleinere Fassung gibt es nicht.
- **Tickets nie im Log.** Pfade mit Ticket stehen im Log nur als `/media-tickets/[entfernt]`.

## Folgen

- Wer ein Ticket kennt, kann die eine Aufnahme ansehen oder genau die angemeldeten Bytes hochladen, bis es abläuft. Weil Tickets kurz gelten, nur über das VPN wirken und beim Upload die Prüfsumme feststeht, ist das vertretbar.
- Ein Upload-Ticket gilt weiter, wenn der Techniker in der Zwischenzeit aus der Besetzung genommen wird; es lädt aber nur das schon angemeldete Video hoch.
- Ein abgebrochener Upload beginnt von vorn. Bei Videos unter 1 GB im WLAN ist das tragbar; Fortsetzen nach Abbruch wäre ein eigener Schritt.
- Ob der Browser ein Video abspielen kann, hängt vom Format ab. MP4 mit H.264 spielen alle Browser; sonst bleibt das Herunterladen.
- Der Freigabelink für Kunde und Versicherung (#112) kann auf denselben Tickets aufbauen, braucht aber eine eigene Entscheidung, weil er das CRM aus dem Internet erreichbar macht.
