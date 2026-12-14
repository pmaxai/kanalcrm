import { describe, expect, it } from 'vitest';
import { formatDate, formatEuro, formatIban } from '../src/format.js';
import { epcPayload, qrPng } from '../src/invoices/epc-qr.js';

describe('Bezahl-QR-Code nach EPC', () => {
  it('enthält IBAN, Betrag und Rechnungsnummer in der Reihenfolge des Standards', () => {
    expect(
      epcPayload({
        name: 'Beispiel Kanalservice e.U.',
        iban: 'AT61 1904 3002 3457 3201',
        bic: 'BKAUCAAUXXX',
        amountCents: 31090,
        text: 'Rechnung 2026-0001',
      }),
    ).toBe(
      [
        'BCD',
        '002',
        '1',
        'SCT',
        'BKAUCAAUXXX',
        'Beispiel Kanalservice e.U.',
        'AT611904300234573201',
        'EUR310.90',
        '',
        '',
        'Rechnung 2026-0001',
      ].join('\n'),
    );
  });

  it('lässt die BIC leer, wenn sie fehlt, und kürzt zu lange Angaben', () => {
    const payload = epcPayload({
      name: 'N'.repeat(80),
      iban: 'AT611904300234573201',
      amountCents: 5,
      text: 'T'.repeat(200),
    });
    const lines = payload?.split('\n') ?? [];
    expect(lines[4]).toBe('');
    expect(lines[5]).toHaveLength(70);
    expect(lines[7]).toBe('EUR0.05');
    expect(lines[10]).toHaveLength(140);
  });

  it('gibt ohne zahlbaren Betrag keinen Code', () => {
    const base = { name: 'X', iban: 'AT611904300234573201', text: 'R' };
    expect(epcPayload({ ...base, amountCents: 0 })).toBeUndefined();
    expect(epcPayload({ ...base, amountCents: -100 })).toBeUndefined();
    expect(epcPayload({ ...base, amountCents: 100_000_000_000 })).toBeUndefined();
    expect(epcPayload({ ...base, amountCents: 99_999_999_999 })?.split('\n')[7]).toBe(
      'EUR999999999.99',
    );
  });

  it('erzeugt ein PNG', async () => {
    const png = await qrPng('BCD\n002\n1\nSCT');
    expect(png.subarray(1, 4).toString()).toBe('PNG');
  });
});

describe('Formate für Belege', () => {
  it('schreibt Datum, Betrag und IBAN österreichisch', () => {
    expect(formatDate('2026-12-14')).toBe('14.12.2026');
    expect(formatEuro(123450)).toBe('1.234,50 €');
    expect(formatEuro(-3109)).toBe('-31,09 €');
    expect(formatEuro(5)).toBe('0,05 €');
    expect(formatIban('AT611904300234573201')).toBe('AT61 1904 3002 3457 3201');
  });
});
