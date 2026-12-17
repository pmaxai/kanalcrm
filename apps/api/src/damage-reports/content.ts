import type { components } from '@kanalcrm/contracts';
import type { Kysely, Transaction } from 'kysely';
import type { Database } from '../db/schema.js';
import { party, sellerOf } from '../invoices/issue.js';
import { insuranceForInvoice } from '../insurers/routes.js';
import { loadMedia } from '../media/routes.js';
import { unitName } from '../properties/routes.js';
import { loadReport } from '../reports/routes.js';
import { loadProgress } from '../visits/progress-state.js';

type Db = Kysely<Database> | Transaction<Database>;
type Seller = components['schemas']['InvoiceSeller'];
type Party = components['schemas']['InvoiceParty'];
type Insurance = components['schemas']['InvoiceInsurance'];
export type AnnotationShape = components['schemas']['AnnotationShape'];

const PROBLEM_AREAS: Record<string, string> = {
  kitchen: 'Küche',
  bathroom: 'Bad',
  toilet: 'WC',
  garden: 'Garten',
  other: 'Sonstiges',
};
const SIDES: Record<string, string> = {
  inside: 'Innen',
  outside: 'Außen',
  both: 'Innen und außen',
};
const RESULTS: Record<string, string> = {
  resolved: 'Behoben',
  not_resolved: 'Nicht behoben',
  recommendation: 'Empfehlung für weitere Schritte',
};

export interface DamageReportPhoto {
  id: string;
  phase: 'before' | 'after';
  capturedAt: string;
  receivedAt: string;
  sha256: string;
  capturedBy: string;
  device: string;
  /** Markings over the photo; the PDF shows original and marked side by side */
  annotation?: AnnotationShape[];
}

/** A video of the sewer camera, listed with its facts; the original stays in the CRM. */
export interface DamageReportVideo {
  id: string;
  phase: 'before' | 'after';
  /** From the file, if it has one */
  recordedAt?: string;
  /** Taken over on the iPhone, when the checksum was made */
  capturedAt: string;
  receivedAt: string;
  durationSeconds?: number;
  sizeBytes: number;
  sha256: string;
  capturedBy: string;
  device: string;
}

/**
 * Everything a damage report prints, copied when the version is made (CLAUDE.md, rule 6). Texts
 * are kept as shown, so the PDF reads the same later, whatever changes in the CRM.
 */
export interface DamageReportContent {
  seller: Seller;
  jobNumber: string;
  /** When the job came in (UTC) */
  reportedAt: string;
  arrivedAt?: string;
  endedAt?: string;
  client: Party;
  billTo?: Party;
  property: { address: Party['address']; unit?: string; managerReference?: string };
  insurance?: Insurance;
  problemArea: string;
  description: string;
  technicians: string[];
  side: string;
  symptoms?: string;
  causes: string[];
  causeNote?: string;
  methods: string[];
  measures?: string;
  result: string;
  resultNote?: string;
  photos: DamageReportPhoto[];
  /** Only when there are videos, so reports without them read as before */
  videos?: DamageReportVideo[];
}

/** The content of a damage report today; `undefined` while the visit has no report. */
export async function damageReportContent(
  db: Db,
  visitId: string,
): Promise<DamageReportContent | undefined> {
  const report = await loadReport(db, visitId);
  if (!report.recorded || !report.side || !report.result) return undefined;
  const visit = await db
    .selectFrom('visit as v')
    .innerJoin('job as j', 'j.id', 'v.job_id')
    .select([
      'v.id',
      'v.work_started_at',
      'v.work_ended_at',
      'j.id as job_id',
      'j.number',
      'j.created_at',
      'j.problem_area',
      'j.description',
      'j.legal_entity_id',
      'j.client_id',
      'j.bill_to_id',
      'j.property_id',
      'j.unit_id',
    ])
    .where('v.id', '=', visitId)
    .executeTakeFirstOrThrow();
  const entity = await db
    .selectFrom('legal_entity')
    .selectAll()
    .where('id', '=', visit.legal_entity_id)
    .executeTakeFirstOrThrow();
  const customers = await db
    .selectFrom('customer')
    .selectAll()
    .where('id', 'in', [visit.client_id, visit.bill_to_id])
    .execute();
  const customer = (id: string) => customers.find((row) => row.id === id);
  const client = customer(visit.client_id);
  const billTo = customer(visit.bill_to_id);
  const property = await db
    .selectFrom('property')
    .selectAll()
    .where('id', '=', visit.property_id)
    .executeTakeFirstOrThrow();
  const unit = visit.unit_id
    ? await db.selectFrom('unit').selectAll().where('id', '=', visit.unit_id).executeTakeFirst()
    : undefined;
  const crew = await db
    .selectFrom('visit_crew as c')
    .innerJoin('app_user as u', 'u.id', 'c.user_id')
    .select(['u.name', 'u.username'])
    .where('c.visit_id', '=', visitId)
    .orderBy('c.is_lead_technician', 'desc')
    .orderBy('u.username')
    .execute();
  const progress = (await loadProgress(db, [visitId])).get(visitId);
  const media = ((await loadMedia(db, [visitId])).get(visitId) ?? []).filter(
    (item) => item.uploaded && item.receivedAt,
  );
  const photos = media.filter((item) => item.kind === 'photo');
  const videos = media.filter((item) => item.kind === 'video');

  const strip = <T extends object>(value: T) =>
    Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined)) as T;
  return strip({
    seller: sellerOf(entity),
    jobNumber: visit.number,
    reportedAt: visit.created_at.toISOString(),
    arrivedAt: progress?.onSite?.at ?? visit.work_started_at?.toISOString(),
    endedAt: progress?.completed?.at ?? visit.work_ended_at?.toISOString(),
    client: party(client!),
    billTo: billTo && billTo.id !== client?.id ? party(billTo) : undefined,
    property: strip({
      address: {
        street: property.street,
        postalCode: property.postal_code,
        city: property.city,
        country: property.country,
      },
      unit: unit ? unitName(unit) || undefined : undefined,
      managerReference: property.manager_reference ?? undefined,
    }),
    insurance: await insuranceForInvoice(db, visit.job_id),
    problemArea: PROBLEM_AREAS[visit.problem_area] ?? visit.problem_area,
    description: visit.description,
    technicians: crew.map((member) => member.name ?? member.username),
    side: SIDES[report.side] ?? report.side,
    symptoms: report.symptoms,
    causes: report.causes,
    causeNote: report.causeNote,
    methods: report.methods,
    measures: report.measures,
    result: RESULTS[report.result] ?? report.result,
    resultNote: report.resultNote,
    photos: photos.map((photo) => ({
      id: photo.id,
      phase: photo.phase,
      capturedAt: photo.capturedAt,
      receivedAt: photo.receivedAt as string,
      sha256: photo.sha256,
      capturedBy: photo.capturedBy.displayName,
      device: photo.device,
      ...(photo.annotation ? { annotation: photo.annotation.shapes } : {}),
    })),
    videos:
      videos.length > 0
        ? videos.map((video) =>
            strip({
              id: video.id,
              phase: video.phase,
              recordedAt: video.recordedAt,
              capturedAt: video.capturedAt,
              receivedAt: video.receivedAt as string,
              durationSeconds: video.durationSeconds,
              sizeBytes: video.sizeBytes,
              sha256: video.sha256,
              capturedBy: video.capturedBy.displayName,
              device: video.device,
            }),
          )
        : undefined,
  });
}
