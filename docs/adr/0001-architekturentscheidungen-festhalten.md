# 0001: Architekturentscheidungen im Repo festhalten

- **Status:** Angenommen
- **Datum:** 13.12.2026

## Kontext

Der Code entsteht überwiegend durch AI-Agents, die jede Aufgabe ohne Erinnerung an frühere Gespräche beginnen. Entscheidungen, die nur im Chat oder im Kopf stehen, gehen dabei verloren oder werden stillschweigend umgeworfen.

## Entscheidung

Jede grundlegende technische Entscheidung steht als kurze Datei in `docs/adr/`. Agents lesen sie vor jeder Aufgabe. Eine Entscheidung wird nicht umgeschrieben, sondern durch eine neue ersetzt.

## Folgen

- Agents und Menschen finden die Begründung einer Entscheidung im Repo.
- Ein PR, der einer Entscheidung widerspricht, muss eine neue Entscheidung mitbringen und fällt dadurch in der Prüfung auf.
- Das Schreiben kostet bei jeder Grundsatzfrage ein paar Minuten.
