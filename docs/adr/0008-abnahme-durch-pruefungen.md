# 0008: Abnahme durch automatische Prüfungen, der Agent merged selbst

- **Status:** Angenommen; der Punkt zum Schutz von `main` ist ersetzt durch [0010](0010-oeffentliches-repo.md)
- **Datum:** 13.12.2026

## Kontext

Der Product Owner legt Ziele und Prioritäten fest, prüft aber keine Pull Requests. Der Coding Agent setzt alles um und soll fertige Ergebnisse liefern. Ohne menschliche Prüfung muss die Qualität anders gesichert werden.

## Entscheidung

- Jede Änderung läuft als Pull Request über einen eigenen Branch. Direkt auf `main` wird nie gepusht.
- Sind alle Prüfungen der CI grün, merged der Coding Agent den PR selbst (Squash) und löscht den Branch.
- Die Tests sind die Abnahme: Jedes Abnahmekriterium bekommt einen automatischen Test, wo das technisch möglich ist.
- Die PR-Beschreibung hält fest, was umgesetzt wurde, wie es geprüft wurde und welche Annahmen getroffen wurden. Der Product Owner kann jederzeit mitlesen.
- `main` soll so geschützt sein, dass nur PRs mit grüner CI hineinkommen. Für private Repos eines persönlichen GitHub-Kontos braucht das GitHub Pro; bis dahin gilt die Regel durch Vereinbarung.

## Folgen

- Änderungen landen ohne Wartezeit auf eine Freigabe.
- Die Qualität hängt an der Testabdeckung. Heikle Bereiche wie Rechnungen, Nummernkreise, Datenbankmigrationen und Rechte brauchen besonders gründliche Tests.
- Fehler, die kein Test abdeckt, fallen erst im Betrieb auf. Deshalb bleibt jede Version per Tag wiederherstellbar ([ADR 0009](0009-auslieferung.md)).
