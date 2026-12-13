# 0002: Ein Repo mit TypeScript und nativer iOS-App

- **Status:** Angenommen
- **Datum:** 13.12.2026

## Kontext

Das CRM besteht aus API, Hintergrunddiensten, einer Weboberfläche fürs Büro und einer App für iPhone und iPad. Der Code wird überwiegend von AI-Agents gepflegt. Fehler sollen so früh wie möglich auffallen, und die Teile dürfen nicht auseinanderlaufen.

## Entscheidung

- Alles liegt in einem Repo: `apps/api`, `apps/web`, `apps/ios`, `packages/contracts`, `infra`, `docs`.
- API, Worker und Weboberfläche sind in TypeScript mit strenger Typprüfung geschrieben. Die Weboberfläche nutzt React.
- Die Techniker-App ist eine native Swift-App mit SwiftUI. PencilKit, Offline-Speicher, Hintergrund-Uploads und später Push-to-Talk funktionieren nativ am besten.
- Die Schnittstelle wird zuerst als OpenAPI-Vertrag in `packages/contracts` beschrieben. Daraus entstehen die TypeScript-Typen und der Swift-Code der App automatisch.
- Paketverwaltung mit pnpm-Workspaces, Node.js 22.

## Folgen

- Eine Sprache für Web und Backend: gemeinsame Typen und Prüfregeln, weniger doppelte Pflege.
- Änderungen an der Schnittstelle sind im Vertrag sichtbar und brechen bei Unstimmigkeiten die Prüfung in Web und App.
- Für die App braucht es Swift-Kenntnis und einen Mac mit Xcode für Builds.
- Die Wahl des API-Frameworks und des Build-Werkzeugs für die Weboberfläche folgt in eigenen Entscheidungen, sobald die erste App angelegt wird.
