// Erzeugt den Vertrag für die Techniker-App (ADR 0018): wie openapi.yaml, nur ohne
// `additionalProperties: false`. Die App liest dann auch Antworten mit Feldern, die ein neuerer
// Server mitschickt; Server und Weboberfläche prüfen weiter streng.
import { readFileSync, writeFileSync } from 'node:fs';

const source = new URL('../openapi.yaml', import.meta.url);
const target = new URL(
  '../../../apps/ios/Packages/KanalAPI/Sources/KanalAPI/openapi.yaml',
  import.meta.url,
);

const header = [
  '# Erzeugt aus packages/contracts/openapi.yaml mit `pnpm contracts:generate`, nicht von Hand ändern.',
  '# Ohne `additionalProperties: false`, damit die App neue Felder in Antworten verträgt (ADR 0018).',
];
const lines = readFileSync(source, 'utf8')
  .split('\n')
  .filter((line) => line.trim() !== 'additionalProperties: false');
writeFileSync(target, [...header, ...lines].join('\n'));
