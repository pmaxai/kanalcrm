import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { components } from '@kanalcrm/contracts';
import { calculate, percentOf } from '../src/billing/calculate.js';

type PriceListPeriod = components['schemas']['PriceListPeriod'];
type CustomLineItem = components['schemas']['CustomLineItem'];

/** One worked example that the CRM and the technician app must both reproduce exactly. */
interface Example {
  name: string;
  period: PriceListPeriod;
  discountPercent?: number;
  vatPercent: number;
  facts: {
    workStartedAt: string;
    workEndedAt: string;
    outcome: 'success' | 'no_success';
    distanceKm: number;
    customItems: CustomLineItem[];
  };
  expected: {
    workMinutes: number;
    lineItems: unknown[];
    netTotalCents: number;
    surcharge?: unknown;
    vatCents: number;
    grossTotalCents: number;
  };
}

const file = new URL('../../../packages/contracts/examples/billing-examples.json', import.meta.url);
const { examples } = JSON.parse(readFileSync(file, 'utf8')) as { examples: Example[] };

describe('Rechenbeispiele (gemeinsam mit der Techniker-App)', () => {
  it('hat Beispiele', () => {
    expect(examples.length).toBeGreaterThan(10);
  });

  it.each(examples.map((example) => [example.name, example] as const))('%s', (_name, example) => {
    const result = calculate(
      example.period,
      {
        ...example.facts,
        workStartedAt: new Date(example.facts.workStartedAt),
        workEndedAt: new Date(example.facts.workEndedAt),
      },
      example.discountPercent,
    );
    const vatCents = percentOf(result.netTotalCents, example.vatPercent);
    const { vatCents: expectedVat, grossTotalCents, ...expected } = example.expected;
    expect(result).toEqual(expected);
    expect(vatCents).toBe(expectedVat);
    expect(result.netTotalCents + vatCents).toBe(grossTotalCents);
  });
});
