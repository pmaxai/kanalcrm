# 0006: Englisch im Code, Deutsch in Oberfläche und Doku

- **Status:** Angenommen
- **Datum:** 13.12.2026

## Kontext

Das Team und die Kunden sprechen Deutsch, die Fachbegriffe sind österreichisch (Polizze, Top, Stiege). Bibliotheken, Frameworks und die Werkzeuge der AI-Agents sind auf englischen Code ausgelegt. Gemischte Bezeichner wie `getAuftragByKunde` erschweren das Lesen.

## Entscheidung

- Code, Bezeichner, Datenbank, API-Pfade und Commit-Messages sind Englisch.
- Jeder Fachbegriff hat genau einen englischen Namen, festgelegt in [docs/glossar.md](../glossar.md).
- Oberfläche, PDFs und E-Mails sind Deutsch (Österreich).
- Doku, Architekturentscheidungen, Issues und PR-Beschreibungen sind Deutsch.

## Folgen

- Einheitliche Namen im ganzen Code, auch wenn verschiedene Agents daran arbeiten.
- Das Glossar muss mitwachsen: Neue Begriffe kommen im selben PR dazu.
