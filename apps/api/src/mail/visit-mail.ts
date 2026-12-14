import { sql, type Transaction } from 'kysely';
import type { components } from '@kanalcrm/contracts';
import type { MailSettings } from '../config.js';
import type { Database } from '../db/schema.js';
import { unitName } from '../properties/routes.js';
import { present } from '../records.js';
import { placeText } from './invoice-mail.js';
import { queueMail, type Appointment } from './outbox.js';
import { templateFor } from './template-routes.js';
import { compose, greeting, type MailKind } from './templates.js';

type Mail = components['schemas']['Mail'];
type Seller = components['schemas']['InvoiceSeller'];

/**
 * Appointment mails wait this long before they are sent. A quick correction on the dispatch board
 * replaces the waiting mail instead of sending the customer a second one.
 */
export const APPOINTMENT_HOLD_MS = 2 * 60_000;

const MINUTE = 60_000;
const day = new Intl.DateTimeFormat('de-AT', {
  timeZone: 'Europe/Vienna',
  weekday: 'long',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
});
const date = new Intl.DateTimeFormat('de-AT', {
  timeZone: 'Europe/Vienna',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
});
const time = new Intl.DateTimeFormat('de-AT', {
  timeZone: 'Europe/Vienna',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

/** "Dienstag, 15.12.2026, 08:00 bis 09:00 Uhr", in Vienna; across midnight with both days. */
export function appointmentText(start: Date, end: Date): string {
  const from = `${day.format(start)}, ${time.format(start)}`;
  const until =
    day.format(end) === day.format(start)
      ? time.format(end)
      : `${day.format(end)}, ${time.format(end)}`;
  return `${from} bis ${until} Uhr`;
}

export type VisitChange =
  | { kind: 'planned' }
  | { kind: 'changed'; before: { start: Date; end: Date } }
  | { kind: 'cancelled' };

const sameTime = (a: { start: string; end: string }, b: { start: string; end: string }) =>
  a.start === b.start && a.end === b.end;

/**
 * Tells the client and the on-site contact about a planned, moved or cancelled appointment: one
 * mail per address, only for appointments that have not begun. A mail still waiting for the same
 * visit and address is replaced; what the recipient was told last decides what the new one says.
 */
export async function queueVisitMails(
  trx: Transaction<Database>,
  visitId: string,
  change: VisitChange,
  options: { actor: string; now: Date; mail: MailSettings },
): Promise<Mail[]> {
  if (!options.mail.sender) return [];
  const { now } = options;
  const row = await trx
    .selectFrom('visit as v')
    .innerJoin('job as j', 'j.id', 'v.job_id')
    .innerJoin('customer as c', 'c.id', 'j.client_id')
    .innerJoin('legal_entity as e', 'e.id', 'j.legal_entity_id')
    .innerJoin('property as p', 'p.id', 'j.property_id')
    .leftJoin('unit as u', 'u.id', 'j.unit_id')
    .select([
      'v.id',
      'v.planned_start',
      'v.duration_minutes',
      'j.id as job_id',
      'j.number as job_number',
      'j.site_contact_name',
      'j.site_contact_email',
      'c.email',
      'c.type',
      'c.salutation',
      'c.title',
      'c.first_name',
      'c.last_name',
      'e.name as entity_name',
      'e.street as entity_street',
      'e.postal_code as entity_postal_code',
      'e.city as entity_city',
      'e.country as entity_country',
      'e.phone as entity_phone',
      'e.email as entity_email',
      'e.website as entity_website',
      'e.vat_id as entity_vat_id',
      'e.company_register_number',
      'e.company_register_court',
      'p.street',
      'p.postal_code',
      'p.city',
      'p.country',
      'u.staircase',
      'u.door',
      'u.label as unit_label',
    ])
    .where('v.id', '=', visitId)
    .executeTakeFirstOrThrow();

  const current = {
    start: row.planned_start.toISOString(),
    end: new Date(row.planned_start.getTime() + row.duration_minutes * MINUTE).toISOString(),
  };
  const seller = present({
    name: row.entity_name,
    address: {
      street: row.entity_street,
      postalCode: row.entity_postal_code,
      city: row.entity_city,
      country: row.entity_country,
    },
    phone: row.entity_phone,
    email: row.entity_email,
    website: row.entity_website,
    vatId: row.entity_vat_id,
    companyRegisterNumber: row.company_register_number,
    companyRegisterCourt: row.company_register_court,
  }) as Seller;
  const unit = unitName({ staircase: row.staircase, door: row.door, label: row.unit_label });
  const place = placeText({
    address: {
      street: row.street,
      postalCode: row.postal_code,
      city: row.city,
      country: row.country,
    },
    ...(unit ? { unit } : {}),
  });

  // The client first: if both share an address, the client's greeting wins.
  const recipients = [
    { address: row.email, greeting: greeting(row) },
    {
      address: row.site_contact_email,
      greeting: row.site_contact_name ? `Guten Tag ${row.site_contact_name}` : 'Guten Tag',
    },
  ].filter(
    (recipient, index, all): recipient is { address: string; greeting: string } =>
      recipient.address !== null &&
      all.findIndex(
        (other) => other.address?.toLowerCase() === recipient.address?.toLowerCase(),
      ) === index,
  );

  const queued: Mail[] = [];
  for (const recipient of recipients) {
    const waiting = await trx
      .updateTable('outgoing_mail')
      .set({ status: 'superseded', updated_at: now })
      .where('visit_id', '=', row.id)
      .where('status', '=', 'queued')
      .where(sql<string>`lower(recipient)`, '=', recipient.address.toLowerCase())
      .returning(['kind', 'appointment'])
      .execute();
    const unsentConfirmation = waiting.some((mail) => mail.kind === 'visit_planned');
    const unsentChange = waiting.find((mail) => mail.kind === 'visit_changed')?.appointment as
      Appointment | undefined;
    // What the recipient knows: the time of the last mail that actually went out.
    const told =
      change.kind === 'changed'
        ? unsentChange?.previousStart && unsentChange.previousEnd
          ? { start: unsentChange.previousStart, end: unsentChange.previousEnd }
          : { start: change.before.start.toISOString(), end: change.before.end.toISOString() }
        : unsentChange?.previousStart && unsentChange.previousEnd
          ? { start: unsentChange.previousStart, end: unsentChange.previousEnd }
          : current;

    let kind: MailKind;
    let appointment: Appointment;
    if (change.kind === 'planned' || (change.kind === 'changed' && unsentConfirmation)) {
      // Not confirmed yet: the confirmation simply names the new time.
      kind = 'visit_planned';
      appointment = current;
    } else if (change.kind === 'changed') {
      if (sameTime(told, current)) continue;
      kind = 'visit_changed';
      appointment = { ...current, previousStart: told.start, previousEnd: told.end };
    } else {
      // Never confirmed, so there is nothing to call off.
      if (unsentConfirmation) continue;
      kind = 'visit_cancelled';
      appointment = told;
    }

    const start = new Date(appointment.start);
    if (start <= now) continue;
    const values: Record<string, string> = {
      anrede: recipient.greeting,
      termin: appointmentText(start, new Date(appointment.end)),
      datum: date.format(start),
      leistungsort: place,
      auftragsnummer: row.job_number,
      ...(appointment.previousStart && appointment.previousEnd
        ? {
            alter_termin: appointmentText(
              new Date(appointment.previousStart),
              new Date(appointment.previousEnd),
            ),
          }
        : {}),
    };
    const { subject, body } = compose(await templateFor(trx, kind), values, seller);
    queued.push(
      await queueMail(
        trx,
        {
          kind,
          recipient: recipient.address,
          subject,
          body,
          jobId: row.job_id,
          visitId: row.id,
          appointment,
          expiresAt: start,
          notBefore: new Date(now.getTime() + APPOINTMENT_HOLD_MS),
        },
        { entityType: 'visit', entityId: row.id },
        options.actor,
        now,
      ),
    );
  }
  return queued;
}
