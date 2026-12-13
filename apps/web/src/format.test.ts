import { describe, expect, it } from 'vitest';
import { displayName, formatDateTime } from './format';
import { withRole } from './roles';

describe('Formatierung', () => {
  it('zeigt Zeitpunkte in Wiener Zeit, im Winter und im Sommer', () => {
    expect(formatDateTime('2026-12-13T19:15:00Z')).toBe('13.12.2026, 20:15');
    expect(formatDateTime('2026-07-01T22:30:00Z')).toBe('02.07.2026, 00:30');
  });

  it('nimmt den Namen, sonst den Benutzernamen', () => {
    expect(displayName({ name: 'Erika Musterfrau', username: 'erika' })).toBe('Erika Musterfrau');
    expect(displayName({ name: '  ', username: 'erika' })).toBe('erika');
    expect(displayName({ username: 'erika' })).toBe('erika');
  });
});

describe('Rollen', () => {
  it('bleiben beim Ändern in fester Reihenfolge und ohne Doppelte', () => {
    expect(withRole(['technician'], 'admin', true)).toEqual(['admin', 'technician']);
    expect(withRole(['admin', 'technician'], 'admin', true)).toEqual(['admin', 'technician']);
    expect(withRole(['admin', 'technician'], 'admin', false)).toEqual(['technician']);
  });
});
