import type { ShareBucket } from '../../src/video-shares/bucket.js';
import type { FastifyInstance } from 'fastify';
import { expect } from 'vitest';
import { buildApp } from '../../src/app.js';
import { createMigratedDatabase, type TestDatabase } from './database.js';
import { addStaff, requestAs } from './people.js';
import type { TestSigner } from './tokens.js';

/** Invented data only; the IBAN is the common example IBAN, not a real account. */
export const address = {
  street: 'Testgasse 12',
  postalCode: '2485',
  city: 'Testdorf',
  country: 'AT',
};
export const entity = {
  name: 'Beispiel Kanalservice GmbH',
  legalForm: 'limited_company',
  address: { street: 'Testgasse 1', postalCode: '2485', city: 'Testdorf', country: 'AT' },
  phone: '0664 1234567',
  email: 'office@example.test',
  vatId: 'ATU12345678',
  companyRegisterNumber: 'FN 123456a',
  companyRegisterCourt: 'Landesgericht Testdorf',
  defaultPaymentTermDays: 14,
  isDefault: true,
  vatPeriods: [{ validFrom: '2026-01-01', status: 'small_business' }],
  bankAccounts: [{ validFrom: '2026-01-01', iban: 'AT61 1904 3002 3457 3201', bic: 'BKAUCAAUXXX' }],
};
const website = {
  validFrom: '2026-01-01',
  flatRateCents: 18500,
  includedMinutes: 30,
  includedKilometers: 20,
  noSuccessCents: 7500,
  extraQuarterHourCents: 3450,
  perKilometerCents: 280,
  surchargePercent: 70,
  nightStart: '18:00',
  nightEnd: '07:00',
};
export const mia = {
  type: 'private',
  salutation: 'ms',
  title: 'Mag.',
  firstName: 'Mia',
  lastName: 'Mieterin',
  billingAddress: address,
  phones: [],
  email: 'mia@example.test',
  collectiveInvoice: false,
  purchaseOrderRequired: false,
  contacts: [],
};
export const firma = {
  type: 'company',
  companyName: 'Beispiel Bau GmbH',
  billingAddress: { street: 'Baustraße 3', postalCode: '1010', city: 'Wien', country: 'AT' },
  phones: [],
  email: 'buchhaltung@example.test',
  collectiveInvoice: false,
  purchaseOrderRequired: false,
  contacts: [],
};

export interface VisitOptions {
  /** "YYYY-MM-DD", a weekday */
  day?: string;
  propertyId?: string;
  unitId?: string;
  /** Who ordered, if not the bill-to customer */
  clientId?: string;
  purchaseOrderNumber?: string;
}

export interface Invoicing {
  database: TestDatabase;
  app: FastifyInstance;
  as: ReturnType<typeof requestAs>;
  /** Moves the clock of the API */
  setNow: (now: Date) => void;
  now: () => Date;
  customer: (input: object) => Promise<string>;
  /** The property of every job unless a test names another */
  propertyId: string;
  /**
   * A visit with recorded billing of 310,90 €, ready for its invoice: by default on Montag,
   * 14.12.2026, for Mia at the default property; on another weekday it costs the same.
   */
  billedVisit: (
    customerId?: string,
    options?: VisitOptions,
  ) => Promise<{ jobId: string; visitId: string }>;
  /** Issues an invoice of 310,90 € (Montag, 14.12.2026) for a customer, by default Mia */
  issuedInvoice: (customerId?: string) => Promise<{
    id: string;
    jobId: string;
    number: string;
    dueDate: string;
    grossTotalCents: number;
  }>;
  close: () => Promise<void>;
}

/** A database with staff, legal entity, price list and one customer, and an API with a clock. */
export async function startInvoicing(
  signer: TestSigner,
  options: { now?: Date; mailSender?: string; mediaDir?: string; shareBucket?: ShareBucket } = {},
): Promise<Invoicing> {
  let now = options.now ?? new Date('2026-12-14T10:00:00Z');
  const database = await createMigratedDatabase();
  await addStaff(database.db);
  const technician = (
    await database.db
      .selectFrom('app_user')
      .select('id')
      .where('username', '=', 'techniker')
      .executeTakeFirstOrThrow()
  ).id;
  const app = buildApp({
    db: database.db,
    verifyToken: signer.verifier,
    clock: () => now,
    mail: { sender: options.mailSender },
    mediaDir: options.mediaDir,
    shareBucket: options.shareBucket,
  });
  const as = requestAs(app, signer);
  expect((await as('admin', 'POST', '/legal-entities', entity)).statusCode).toBe(201);
  await as('admin', 'POST', '/price-lists', {
    name: 'Website',
    isDefault: true,
    periods: [website],
  });
  const customer = async (input: object) =>
    ((await as('dispatcher', 'POST', '/customers', input)).json() as { id: string }).id;
  const miaId = await customer(mia);
  const propertyId = (
    (await as('dispatcher', 'POST', '/properties', { address, units: [] })).json() as { id: string }
  ).id;

  async function billedVisit(customerId = miaId, options: VisitOptions = {}) {
    const day = options.day ?? '2026-12-14';
    const job = await as('dispatcher', 'POST', '/jobs', {
      clientId: options.clientId ?? customerId,
      billToId: customerId,
      propertyId: options.propertyId ?? propertyId,
      ...(options.unitId ? { unitId: options.unitId } : {}),
      ...(options.purchaseOrderNumber ? { purchaseOrderNumber: options.purchaseOrderNumber } : {}),
      problemArea: 'kitchen',
      description: 'Abfluss verstopft',
      urgency: 'normal',
      channel: 'phone',
    });
    expect(job.statusCode).toBe(201);
    const jobId = (job.json() as { id: string }).id;
    const visit = (
      await as('dispatcher', 'POST', `/jobs/${jobId}/visits`, {
        plannedStart: `${day}T07:00:00Z`,
        durationMinutes: 60,
        crewIds: [technician],
        leadTechnicianId: technician,
      })
    ).json() as { id: string };
    const recorded = await as('dispatcher', 'PUT', `/visits/${visit.id}/billing`, {
      workStartedAt: `${day}T07:05:00Z`,
      workEndedAt: `${day}T08:10:00Z`,
      outcome: 'success',
      distanceKm: 28,
      customItems: [],
      version: 1,
    });
    expect(recorded.statusCode).toBe(200);
    return { jobId, visitId: visit.id };
  }

  async function issuedInvoice(customerId = miaId) {
    const { jobId, visitId } = await billedVisit(customerId);
    const invoice = await as('accounting', 'POST', `/visits/${visitId}/invoice`);
    expect(invoice.statusCode).toBe(201);
    return {
      jobId,
      ...(invoice.json() as {
        id: string;
        number: string;
        dueDate: string;
        grossTotalCents: number;
      }),
    };
  }

  return {
    database,
    app,
    as,
    setNow: (value) => {
      now = value;
    },
    now: () => now,
    customer,
    propertyId,
    billedVisit,
    issuedInvoice,
    close: async () => {
      await app.close();
      await database.drop();
    },
  };
}
