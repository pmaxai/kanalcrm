# 0010: Öffentliches Repo ohne Branch-Schutz

- **Status:** Angenommen
- **Datum:** 13.12.2026

## Kontext

In privaten Repos kostet die CI Rechenzeit, und macOS-Runner für die App-Builds zählen zehnfach. Branch-Schutz gibt es für private Repos eines persönlichen Kontos nur mit einem bezahlten Plan. Der Product Owner will weder zusätzliche Kosten noch zusätzliche Einstellungen am Repo.

## Entscheidung

- Das Repo `pmaxai/kanalcrm` ist öffentlich. Der Code bleibt proprietär: Ohne Lizenz darf ihn niemand verwenden.
- Es gibt keinen Branch-Schutz und kein automatisches Löschen gemergter Branches.
- Der Coding Agent merged nur, wenn alle Prüfungen der CI auf dem letzten Commit grün sind, und pusht nie direkt auf `main`. Das gilt durch Vereinbarung in `CLAUDE.md`, nicht durch eine technische Sperre.
- Repo, Issues, Pull Requests, Commits und Branch-Namen sind öffentlich. Dort stehen keine echten Kundendaten, keine internen Hostnamen oder IP-Adressen und keine Geheimnisse.

## Folgen

- Die Standard-Runner der CI kosten nichts, auch für App-Builds auf macOS.
- GitHub blockiert bei öffentlichen Repos Pushes mit erkannten Zugangsdaten standardmäßig. Gitleaks prüft zusätzlich in der CI.
- Konzept, Architektur und Anbieterwahl sind öffentlich lesbar. Der Betrieb bleibt sicher, weil er nicht auf der Geheimhaltung der Architektur beruht.
- Ein Merge bei roter CI oder ein direkter Push auf `main` wird nicht technisch verhindert. Passiert das, behebt der Agent es sofort mit einem Korrektur-PR.
- Gemergte Branches bleiben stehen und werden bei Bedarf von Hand aufgeräumt.
- Ersetzt in [ADR 0008](0008-abnahme-durch-pruefungen.md) den Punkt zum Schutz von `main`.
