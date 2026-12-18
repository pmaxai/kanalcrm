# 0029: Team- und Einzelkanäle im Funk

- **Status:** Angenommen
- **Datum:** 18.12.2026

## Kontext

Nach der Zentrale (ADR 0027) kommen Team- und Einzelkanäle (#117, #121). Der Product Owner hat am 18.12.2026 entschieden: Teamkanäle hängen an den Team-Vorlagen. Die Disposition kann Teamkanäle öffnen, Einzelgespräche bleiben unter den zwei Beteiligten. Einzelgespräche gibt es zwischen Technikern und zwischen Technikern und Disposition. Auf dem Sperrbildschirm antwortet die Sprechtaste dem, der zuletzt gesprochen hat.

Zwei Dinge geben die Technik vor: Ein iPhone kennt bei Push-to-Talk nur einen aktiven Kanal. Und der Browser der Disposition lässt sich nicht wecken, er hört nur, solange er verbunden ist.

## Entscheidung

- **Kanäle sind Räume des Medienservers.** `central` für alle; `team-<teamId>` für die Mitglieder der Team-Vorlage und die Disposition, hören und sprechen.
- **Einzelgespräche über Postfächer.** Jede Person hat einen Raum `inbox-<userId>`. Wer jemanden direkt anfunkt (`direct-<userId>`), bekommt einen Zugang nur zum Sprechen in dessen Postfach. Hören darf ein Postfach nur sein Inhaber (`inbox`). So hört niemand mit, auch die Disposition nicht. Die Funk-Leiste hält das Postfach der Disposition offen und hört Einzelgespräche ohne Push.
- **Rechte prüft die API** beim Zugang und beim Wecken, auch mit dem Schlüssel für den Funk (ADR 0028): Teamkanal nur für Mitglieder und Disposition, Einzelgespräch nur, wenn mindestens einer der beiden Techniker ist, nie mit sich selbst.
- **Ein Kanal je iPhone.** Das iPhone meldet seinen Push-Token weiter einmal an (`central`). Das CRM weckt es für jeden Kanal, den die Person hört: die Zentrale, ihre Teams und ihr Postfach. Der Push enthält nur den Kanal aus Sicht der geweckten Person, den Namen des Kanals und den Namen des Sprechers. Bei einem Einzelgespräch ist das `direct-<Sprecher>`, damit die Antwort an ihn geht. Die App ändert Namen und Ziel ihres einen Kanals bei Push-to-Talk (#121).
- **Verträglich mit älteren Apps (ADR 0018).** Kanäle stehen im Pfad als Text mit festem Muster statt als Aufzählung. `GET /radio` nennt Teams und Personen in neuen Feldern; `channels` enthält weiter nur die Zentrale.

## Folgen

- Die Disposition hört einen Teamkanal nur, solange sie ihn in der Leiste geöffnet hat.
- Sprechen zwei Personen gleichzeitig in dasselbe Postfach, hören sie einander nicht; der Inhaber hört beide.
- Neue Teams sind sofort Kanäle. Geänderte Mitglieder gelten beim nächsten Zugang; eine bestehende Verbindung bleibt, bis sie getrennt wird.
- Weiterhin kein Verlauf: Das CRM speichert nicht, wer wann mit wem gefunkt hat; Logs enthalten nur Zahlen.
