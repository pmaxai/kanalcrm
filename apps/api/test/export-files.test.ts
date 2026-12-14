import { describe, expect, it } from 'vitest';
import { amount, csv } from '../src/export/files.js';

describe('Dateien für den Steuerberater', () => {
  it('schreibt Beträge mit Dezimalkomma, ohne Tausenderpunkt und mit Minus', () => {
    expect(amount(0)).toBe('0,00');
    expect(amount(5)).toBe('0,05');
    expect(amount(-5)).toBe('-0,05');
    expect(amount(123456)).toBe('1234,56');
    expect(amount(-37308)).toBe('-373,08');
  });

  it('setzt Felder mit Strichpunkt, Anführungszeichen oder Zeilenumbruch in Anführungszeichen', () => {
    expect(
      csv(
        ['a', 'b'],
        [
          ['x;y', 'sagt "Hallo"'],
          ['Zeile\nzwei', null],
        ],
      ),
    ).toBe('\uFEFFa;b\r\n"x;y";"sagt ""Hallo"""\r\n"Zeile\nzwei";\r\n');
  });
});
