import type { ColumnType, Generated } from 'kysely';

/** Append-only log of every change to jobs, invoices and documents (CLAUDE.md, rule 11). */
export interface AuditLogTable {
  /** bigint identity; pg returns int8 as string */
  id: Generated<string>;
  occurred_at: ColumnType<Date, Date | undefined, never>;
  /** Subject of the acting user in the login service */
  actor_subject: string;
  action: string;
  entity_type: string;
  entity_id: string;
  /** jsonb, inserted as JSON string */
  changes: ColumnType<unknown, string, never>;
}

/** A person who signed in at least once. Roles live in the CRM, accounts in the login service. */
export interface AppUserTable {
  id: Generated<string>;
  /** Subject in the login service, stable across renames */
  subject: string;
  username: string;
  name: string | null;
  email: string | null;
  /** Subset of ROLES, stored in their canonical order */
  roles: ColumnType<string[], string[] | undefined, string[]>;
  created_at: ColumnType<Date, Date | undefined, never>;
  last_sign_in_at: ColumnType<Date, Date | undefined, Date>;
}

/** Customer: private person, company, property manager or owners' association. */
export interface CustomerTable {
  id: Generated<string>;
  /** Customer number from customer_number_seq, starting at 10001 */
  number: number;
  type: string;
  salutation: string | null;
  title: string | null;
  first_name: string | null;
  last_name: string | null;
  company_name: string | null;
  street: string;
  postal_code: string;
  city: string;
  country: string;
  /** E.164 */
  phones: string[];
  email: string | null;
  vat_id: string | null;
  payment_term_days: number | null;
  collective_invoice: boolean;
  purchase_order_required: boolean;
  /** Special conditions: own price list or a discount, never both. */
  price_list_id: ColumnType<string | null, string | null | undefined, string | null>;
  discount_percent: ColumnType<number | null, number | null | undefined, number | null>;
  notes: string | null;
  /** Derived on every write: name to show and sort by */
  display_name: string;
  /** Derived on every write: lower-case text the search looks into */
  search_text: string;
  version: Generated<number>;
  archived_at: Date | null;
  created_at: ColumnType<Date, Date | undefined, never>;
  updated_at: ColumnType<Date, Date | undefined, Date>;
}

/** Contact person at a customer, e.g. a clerk of a property manager or a tenant. */
export interface ContactTable {
  id: Generated<string>;
  customer_id: string;
  position: number;
  name: string;
  job_title: string | null;
  /** E.164 */
  phones: string[];
  email: string | null;
}

/** Property (Objekt, Liegenschaft): where the work happens. */
export interface PropertyTable {
  id: Generated<string>;
  label: string | null;
  /** Object number of the property manager, e.g. for invoices */
  manager_reference: string | null;
  street: string;
  postal_code: string;
  city: string;
  country: string;
  access_notes: string | null;
  notes: string | null;
  manager_id: string | null;
  owner_id: string | null;
  /** Derived on every write: label, else the address */
  display_name: string;
  /** Derived on every write: lower-case text the search looks into, without manager and owner names */
  search_text: string;
  version: Generated<number>;
  archived_at: Date | null;
  created_at: ColumnType<Date, Date | undefined, never>;
  updated_at: ColumnType<Date, Date | undefined, Date>;
  /** WGS84, from the address register; null if not found or not looked up yet */
  latitude: ColumnType<number | null, number | null | undefined, number | null>;
  longitude: ColumnType<number | null, number | null | undefined, number | null>;
  /** found / not_found; null until the address register is loaded */
  location_status: ColumnType<string | null, string | null | undefined, string | null>;
  /** Dataset of the address register the address was looked up in, e.g. "20261001-1" */
  location_dataset: ColumnType<string | null, string | null | undefined, string | null>;
}

/** Unit (Einheit) of a property: Stiege, Top or a label like "Geschäftslokal". */
export interface UnitTable {
  id: Generated<string>;
  property_id: string;
  position: number;
  staircase: string | null;
  door: string | null;
  label: string | null;
  notes: string | null;
}

/** Legal entity (Rechtsträger): takes jobs and issues invoices. */
export interface LegalEntityTable {
  id: Generated<string>;
  name: string;
  legal_form: string;
  street: string;
  postal_code: string;
  city: string;
  country: string;
  /** E.164 */
  phone: string | null;
  email: string | null;
  website: string | null;
  vat_id: string | null;
  company_register_number: string | null;
  company_register_court: string | null;
  default_payment_term_days: number;
  is_default: boolean;
  version: Generated<number>;
  archived_at: Date | null;
  created_at: ColumnType<Date, Date | undefined, never>;
  updated_at: ColumnType<Date, Date | undefined, Date>;
  /** WGS84, from the address register; null if not found or not looked up yet */
  latitude: ColumnType<number | null, number | null | undefined, number | null>;
  longitude: ColumnType<number | null, number | null | undefined, number | null>;
  /** found / not_found; null until the address register is loaded */
  location_status: ColumnType<string | null, string | null | undefined, string | null>;
  /** Dataset of the address register the address was looked up in, e.g. "20261001-1" */
  location_dataset: ColumnType<string | null, string | null | undefined, string | null>;
}

/** Branch office of a legal entity; technicians may start from it instead of the seat. */
export interface LegalEntitySiteTable {
  id: Generated<string>;
  legal_entity_id: string;
  position: number;
  name: string;
  street: string;
  postal_code: string;
  city: string;
  country: string;
  /** WGS84, from the address register; null if not found or not looked up yet */
  latitude: ColumnType<number | null, number | null | undefined, number | null>;
  longitude: ColumnType<number | null, number | null | undefined, number | null>;
  /** found / not_found; null until the address register is loaded */
  location_status: ColumnType<string | null, string | null | undefined, string | null>;
  /** Dataset of the address register the address was looked up in, e.g. "20261001-1" */
  location_dataset: ColumnType<string | null, string | null | undefined, string | null>;
  archived_at: Date | null;
  created_at: ColumnType<Date, Date | undefined, never>;
}

/** VAT status from a day on, until the next period of the same legal entity. */
/** Revenue outside the CRM of a legal entity in a year; counts towards the small business limit. */
export interface ExternalRevenueTable {
  legal_entity_id: string;
  year: number;
  amount_cents: number;
  note: string | null;
  updated_by: string;
  updated_at: Generated<Date>;
}

export interface VatPeriodTable {
  legal_entity_id: string;
  /** "YYYY-MM-DD" */
  valid_from: string;
  status: string;
}

/** Bank account from a day on, until the next one of the same legal entity. */
export interface BankAccountTable {
  legal_entity_id: string;
  /** "YYYY-MM-DD" */
  valid_from: string;
  iban: string;
  bic: string | null;
  bank_name: string | null;
}

export interface PriceListTable {
  id: Generated<string>;
  name: string;
  is_default: boolean;
  version: Generated<number>;
  archived_at: Date | null;
  created_at: ColumnType<Date, Date | undefined, never>;
  updated_at: ColumnType<Date, Date | undefined, Date>;
}

/** Prices from a day on, until the next period of the same list. Amounts in cents. */
export interface PriceListPeriodTable {
  price_list_id: string;
  /** "YYYY-MM-DD" */
  valid_from: string;
  flat_rate_cents: number;
  included_minutes: number;
  included_kilometers: number;
  no_success_cents: number;
  extra_quarter_hour_cents: number;
  per_kilometer_cents: number;
  surcharge_percent: number;
  /** "HH:MM" in Vienna */
  night_start: string;
  night_end: string;
}

/** Invoice; immutable once it has a number (triggers in migration 0011). Amounts in cents. */
export interface InvoiceTable {
  id: Generated<string>;
  kind: string;
  status: string;
  legal_entity_id: string;
  number: string | null;
  issued_at: Date | null;
  /** "YYYY-MM-DD" in Vienna */
  issue_date: string | null;
  due_date: string | null;
  payment_term_days: number | null;
  job_id: string | null;
  visit_id: string | null;
  cancels_invoice_id: string | null;
  cancellation_reason: ColumnType<string | null, string | null | undefined, never>;
  /** Why the review queue held the invoice back: [{ rule, text }] */
  review_reasons: ColumnType<unknown, string | null | undefined, string | null>;
  job_number: string | null;
  purchase_order_number: string | null;
  service_date: string;
  seller: unknown;
  bank_account: unknown;
  recipient: unknown;
  client: unknown;
  service_location: unknown;
  vat: unknown;
  net_total_cents: number;
  vat_cents: number;
  gross_total_cents: number;
  /** Collective invoice (Sammelrechnung) of this month "YYYY-MM"; then job and visit are null */
  billing_month: ColumnType<string | null, string | null | undefined, never>;
  /** Insurance claim of the job as on the day of issue, for the customer to submit */
  insurance: ColumnType<unknown, string | null | undefined, never>;
  created_by: string;
  created_at: ColumnType<Date, Date | undefined, never>;
  updated_at: ColumnType<Date, Date | undefined, Date>;
}

/** Insurer (Versicherer) as master data. */
export interface InsurerTable {
  id: Generated<string>;
  name: string;
  phone: string | null;
  email: string | null;
  /** Schadenpostfach */
  claims_email: string | null;
  street: string | null;
  postal_code: string | null;
  city: string | null;
  country: string | null;
  report_requirements: string | null;
  version: Generated<number>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

/** Insurance claim (Versicherungsfall) of a job. */
export interface InsuranceClaimTable {
  job_id: string;
  insurer_id: string;
  policy_number: string | null;
  claim_number: string | null;
  /** "YYYY-MM-DD" */
  damage_date: string | null;
  policyholder_id: string;
  direct_settlement: Generated<boolean>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

/** One visit of a collective invoice, with what its heading shows. */
export interface InvoiceSectionTable {
  invoice_id: string;
  position: number;
  visit_id: string;
  job_id: string;
  job_number: string;
  purchase_order_number: string | null;
  /** "YYYY-MM-DD" in Vienna */
  service_date: string;
  unit: string | null;
  client: unknown;
  net_cents: number;
}

export interface InvoiceLineTable {
  invoice_id: string;
  position: number;
  /** Position of the section in a collective invoice */
  section: ColumnType<number | null, number | null | undefined, never>;
  kind: string;
  description: string;
  quantity: number;
  unit_price_cents: number;
  amount_cents: number;
}

/** Review rules of the admin portal: on or off, and a threshold for the amount rule. */
export interface ReviewRuleTable {
  key: string;
  enabled: boolean;
  threshold_cents: number | null;
  updated_at: ColumnType<Date, Date | undefined, Date>;
}

/** Queue of the worker: mails to send over Microsoft 365, and what became of them. */
export interface OutgoingMailTable {
  id: Generated<string>;
  kind: string;
  status: ColumnType<string, string | undefined, string>;
  /** Copied when the mail is queued */
  recipient: string;
  subject: string;
  body: string;
  job_id: string | null;
  invoice_id: string | null;
  visit_id: ColumnType<string | null, string | null | undefined, never>;
  dunning_notice_id: ColumnType<string | null, string | null | undefined, never>;
  /** Appointment mails: not sent once the appointment has begun */
  expires_at: ColumnType<Date | null, Date | null | undefined, never>;
  /** Appointment mails: what the recipient is told, { start, end, previousStart?, previousEnd? } */
  appointment: ColumnType<unknown, string | null | undefined, never>;
  /** Order of creation; bigint identity, pg returns int8 as string */
  position: Generated<string>;
  attempts: ColumnType<number, number | undefined, number>;
  next_attempt_at: ColumnType<Date, Date | undefined, Date>;
  /** While a worker sends: until when no other worker takes the mail */
  locked_until: ColumnType<Date | null, Date | null | undefined, Date | null>;
  /** HTTP status and error code only, never addresses or text */
  last_error: ColumnType<string | null, string | null | undefined, string | null>;
  created_by: string;
  created_at: ColumnType<Date, Date | undefined, never>;
  updated_at: ColumnType<Date, Date | undefined, Date>;
  sent_at: ColumnType<Date | null, Date | null | undefined, Date | null>;
  /** Versions of damage reports whose PDF goes along */
  damage_report_ids: ColumnType<string[], string[] | undefined, string[]>;
  document_ids: ColumnType<string[], string[] | undefined, string[]>;
  /** Share link the mail carries; it waits until the link is ready */
  video_share_id: ColumnType<string | null, string | null | undefined, never>;
}

/** Share link for videos in the object storage (ADR 0026). */
export interface VideoShareTable {
  id: Generated<string>;
  visit_id: string;
  /** 32 random bytes, base64url: the part of the address nobody can guess */
  token: string;
  media_ids: string[];
  /** 'P7D' | 'P14D' | 'P30D' | 'P6M' | 'P1Y' */
  validity: string;
  /** End of the last day in Vienna */
  expires_at: Date;
  /** What the page shows, copied when the link is made */
  content: unknown;
  /** 'preparing' | 'ready' | 'failed' | 'revoked' | 'expired' */
  status: ColumnType<string, string | undefined, string>;
  attempts: ColumnType<number, number | undefined, number>;
  next_attempt_at: ColumnType<Date, Date | undefined, Date>;
  /** Kind of error only, never addresses */
  last_error: ColumnType<string | null, string | null | undefined, string | null>;
  created_by: string;
  created_at: Date;
  ready_at: ColumnType<Date | null, Date | null | undefined, Date | null>;
  revoked_at: ColumnType<Date | null, Date | null | undefined, Date | null>;
  revoked_by: ColumnType<string | null, string | null | undefined, string | null>;
  /** When the worker deleted the copies */
  removed_at: ColumnType<Date | null, Date | null | undefined, Date | null>;
}

/** A device with the radio switched on; only the current state, no history (ADR 0027). */
export interface RadioListenerTable {
  /** Push token for Apple's Push-to-Talk, hex */
  push_token: string;
  user_id: string;
  /** 'central' */
  channel_id: string;
  joined_at: Date;
  /** SHA-256 of the device key for a locked iPhone (ADR 0028) */
  key_sha256: ColumnType<string | null, string | null | undefined, string | null>;
}

/** Validity of share links chosen in advance; exactly one row. */
export interface VideoShareSettingsTable {
  id: ColumnType<boolean, boolean | undefined, never>;
  default_validity: string;
  updated_at: ColumnType<Date, Date | undefined, Date>;
}

/** A mail text the admin changed; kinds without a row use the standard text. */
export interface MailTemplateTable {
  kind: string;
  subject: string;
  body: string;
  updated_at: ColumnType<Date, Date | undefined, Date>;
}

/** Payment received for an invoice; amounts in cents. */
export interface PaymentTable {
  id: Generated<string>;
  invoice_id: string;
  /** "YYYY-MM-DD" */
  paid_on: string;
  amount_cents: number;
  note: string | null;
  created_by: string;
  created_at: ColumnType<Date, Date | undefined, never>;
}

/** Dunning settings of the admin portal; exactly one row. */
export interface DunningSettingsTable {
  id: ColumnType<boolean, boolean | undefined, never>;
  reminder_days: number;
  first_dunning_days: number;
  second_dunning_days: number;
  collection_days: number;
  interest_enabled: boolean;
  lump_sum_enabled: boolean;
  updated_at: ColumnType<Date, Date | undefined, Date>;
}

/** Basiszinssatz from a day on; 153 = 1,53 %. */
export interface BaseRateTable {
  /** "YYYY-MM-DD" */
  valid_from: string;
  basis_points: number;
}

/** Reminder or dunning letter; immutable (trigger in migration 0018). Amounts in cents. */
export interface DunningNoticeTable {
  id: Generated<string>;
  invoice_id: string;
  job_id: string | null;
  level: string;
  issued_at: Date;
  issue_date: string;
  deadline: string;
  invoice_number: string;
  invoice_date: string;
  invoice_due_date: string;
  invoice_gross_cents: number;
  job_number: string | null;
  paid_cents: number;
  open_cents: number;
  /** [{ from, until, days, principalCents, rateBasisPoints, cents }] */
  interest: ColumnType<unknown, string, never>;
  interest_cents: number;
  fee_cents: number;
  total_cents: number;
  consumer: boolean;
  seller: ColumnType<unknown, string, never>;
  recipient: ColumnType<unknown, string, never>;
  bank_account: ColumnType<unknown, string, never>;
  created_by: string;
  created_at: ColumnType<Date, Date | undefined, never>;
}

/** Mahnsperre of an invoice until a day, counted; lifted early or replaced, it stays here. */
export interface DunningHoldTable {
  id: Generated<string>;
  invoice_id: string;
  reason: string;
  /** "YYYY-MM-DD" */
  until: string;
  created_by: string;
  created_at: ColumnType<Date, Date | undefined, never>;
  lifted_by: ColumnType<string | null, string | null | undefined, string | null>;
  lifted_at: ColumnType<Date | null, Date | null | undefined, Date | null>;
}

/** Accounts and tax codes for the BMD booking file; exactly one row. */
export interface ExportSettingsTable {
  id: ColumnType<boolean, boolean | undefined, never>;
  customer_account: string;
  revenue_account: string;
  revenue_account_exempt: string;
  bank_account: string;
  tax_code: string;
  tax_code_exempt: string;
  updated_at: ColumnType<Date, Date | undefined, Date>;
}

/** One export for the tax adviser; its items say what went into it. */
export interface AccountingExportTable {
  id: Generated<string>;
  /** "YYYY-MM" */
  month: string;
  /** Export settings as they were, so a later download gives the same file */
  settings: ColumnType<unknown, string, never>;
  created_by: string;
  created_at: ColumnType<Date, Date | undefined, never>;
}

export interface AccountingExportItemTable {
  export_id: string;
  invoice_id: string | null;
  payment_id: string | null;
}

/** Invoice numbers per legal entity and year; `issued` locks the start number. */
export interface InvoiceNumberCounterTable {
  legal_entity_id: string;
  year: number;
  next_number: number;
  issued: ColumnType<boolean, boolean | undefined, boolean>;
}

/** Job (Auftrag): one customer concern from the call to the invoice. */
export interface JobTable {
  id: Generated<string>;
  /** "A-2026-0001" */
  number: string;
  status: string;
  cancellation_reason: string | null;
  legal_entity_id: string;
  client_id: string;
  bill_to_id: string;
  property_id: string;
  unit_id: string | null;
  site_contact_name: string | null;
  /** E.164 */
  site_contact_phone: string | null;
  site_contact_email: ColumnType<string | null, string | null | undefined, string | null>;
  problem_area: string;
  description: string;
  urgency: string;
  channel: string;
  purchase_order_number: string | null;
  notes: string | null;
  /** Subject of the user who created the job; null for jobs before this column existed */
  created_by: string | null;
  version: Generated<number>;
  created_at: ColumnType<Date, Date | undefined, never>;
  updated_at: ColumnType<Date, Date | undefined, Date>;
}

export interface JobNumberCounterTable {
  year: number;
  next_number: number;
}

/** Team: template for the crew of a visit. */
export interface TeamTable {
  id: Generated<string>;
  name: string;
  default_lead_technician_id: string | null;
  version: Generated<number>;
  created_at: ColumnType<Date, Date | undefined, never>;
  updated_at: ColumnType<Date, Date | undefined, Date>;
}

export interface TeamMemberTable {
  team_id: string;
  user_id: string;
}

/** Visit (Einsatz): one appointment on site for a job. */
export interface VisitTable {
  id: Generated<string>;
  job_id: string;
  status: string;
  planned_start: Date;
  duration_minutes: number;
  notes: string | null;
  cancellation_reason: string | null;
  /** Billing: time on site, outcome and one-way distance; null until recorded. */
  work_started_at: ColumnType<Date | null, Date | null | undefined, Date | null>;
  work_ended_at: ColumnType<Date | null, Date | null | undefined, Date | null>;
  outcome: ColumnType<string | null, string | null | undefined, string | null>;
  distance_km: ColumnType<number | null, number | null | undefined, number | null>;
  /** Price list the billing was first recorded with. */
  price_list_id: ColumnType<string | null, string | null | undefined, string | null>;
  /** Discount of the bill-to customer, kept from the first recording. */
  discount_percent: ColumnType<number | null, number | null | undefined, number | null>;
  /** Where the technicians start from: a branch office; null for the seat of the legal entity. */
  start_site_id: ColumnType<string | null, string | null | undefined, string | null>;
  /** Calculated one-way distance (ADR 0021): 'found' with kilometres, 'not_found' without a route. */
  route_status: ColumnType<string | null, string | null | undefined, string | null>;
  route_distance_km: ColumnType<number | null, number | null | undefined, number | null>;
  /** Coordinates the distance was calculated from; differ from today's when it is outdated. */
  route_from_latitude: ColumnType<number | null, number | null | undefined, number | null>;
  route_from_longitude: ColumnType<number | null, number | null | undefined, number | null>;
  route_to_latitude: ColumnType<number | null, number | null | undefined, number | null>;
  route_to_longitude: ColumnType<number | null, number | null | undefined, number | null>;
  route_calculated_at: ColumnType<Date | null, Date | null | undefined, Date | null>;
  version: Generated<number>;
  created_at: ColumnType<Date, Date | undefined, never>;
  updated_at: ColumnType<Date, Date | undefined, Date>;
}

/** Report of a visit (Bericht): chosen causes and methods are kept as text. */
export interface VisitReportTable {
  visit_id: string;
  /** 'inside' | 'outside' | 'both' */
  side: string;
  symptoms: string | null;
  causes: string[];
  cause_note: string | null;
  methods: string[];
  measures: string | null;
  /** 'resolved' | 'not_resolved' | 'recommendation' */
  result: string;
  result_note: string | null;
  version: number;
  created_at: ColumnType<Date, Date | undefined, never>;
  updated_at: ColumnType<Date, Date | undefined, Date>;
}

/** One version of the damage report of a visit; `content` holds everything it prints. */
export interface DamageReportTable {
  id: Generated<string>;
  visit_id: string;
  version: number;
  /** 'invoice' | 'changed' */
  reason: string;
  content: unknown;
  created_by: string;
  created_at: ColumnType<Date, Date, never>;
}

/** Photo or video of a visit: the original lies in the media directory under its id. */
export interface MediaAssetTable {
  id: string;
  visit_id: string;
  /** 'photo' | 'video' */
  kind: string;
  /** 'before' | 'after' */
  phase: string;
  sha256: string;
  content_type: string;
  size_bytes: number;
  /** Time on the phone when the checksum was made: photo taken, video taken over */
  captured_at: Date;
  captured_by: string;
  device: string;
  /** Server time when the original was stored with a matching checksum */
  received_at: ColumnType<Date | null, Date | null | undefined, Date | null>;
  removed_at: ColumnType<Date | null, Date | null | undefined, Date | null>;
  removed_by: ColumnType<string | null, string | null | undefined, string | null>;
  removal_reason: ColumnType<string | null, string | null | undefined, string | null>;
  /** 'app_camera' | 'sewer_camera' */
  source: ColumnType<string, string | undefined, never>;
  /** Recording time from the video file, if it has one */
  recorded_at: ColumnType<Date | null, Date | null | undefined, never>;
  duration_seconds: ColumnType<number | null, number | null | undefined, never>;
  created_at: ColumnType<Date, Date | undefined, never>;
}

/** Ticket for one medium instead of the access token (ADR 0025); only its SHA-256 is kept. */
export interface MediaTicketTable {
  token_sha256: string;
  media_id: string;
  /** 'upload' | 'view' */
  purpose: string;
  created_by: string;
  created_at: Date;
  expires_at: Date;
}

/** A version of the text for order or assignment (issue #109) */
export interface LegalTextTable {
  kind: string;
  version: number;
  title: string;
  body: string;
  confirmations: ColumnType<unknown, string, never>;
  created_at: ColumnType<Date, Date | undefined, never>;
  created_by: string;
  released_at: Date | null;
  released_by: string | null;
}

/** A signed document as the iPhone made it, unchanged (issue #101) */
export interface SignedDocumentTable {
  id: string;
  visit_id: string;
  kind: string;
  version: number;
  sha256: string;
  size_bytes: number;
  /** SignedDocumentSignatures from the contract */
  signatures: ColumnType<unknown, string, never>;
  gross_total_cents: number | null;
  /** For order and assignment: the released text version signed */
  legal_text_version: number | null;
  /** Confirmations ticked, as text */
  confirmations: ColumnType<unknown, string | undefined, never>;
  /** On the phone */
  created_at: ColumnType<Date, Date, never>;
  created_by: string;
  registered_at: ColumnType<Date, Date | undefined, never>;
  received_at: Date | null;
}

/** Markings over a photo, a layer of its own (issue #100) */
export interface MediaAnnotationTable {
  media_id: string;
  /** AnnotationShape[] from the contract; empty when the technician removed all */
  shapes: ColumnType<unknown, string, string>;
  /** Time on the phone of the change */
  edited_at: Date;
  edited_by: string;
  updated_at: ColumnType<Date, Date | undefined, Date>;
}

/** Choices and text snippets for reports, maintained by the admin; a single row. */
export interface ReportCatalogTable {
  id: ColumnType<boolean, boolean | undefined, never>;
  causes: string[];
  methods: string[];
  symptom_snippets: string[];
  measure_snippets: string[];
  result_snippets: string[];
  version: ColumnType<number, number | undefined, number>;
  updated_at: ColumnType<Date, Date | undefined, Date>;
}

/** Free line item of a visit, e.g. material; amounts in cents. */
export interface VisitCustomItemTable {
  visit_id: string;
  position: number;
  description: string;
  quantity: number;
  unit_price_cents: number;
}

/** Status report of a technician: one row per step, with the time on the device. */
export interface VisitProgressTable {
  visit_id: string;
  step: 'en_route' | 'on_site' | 'completed';
  occurred_at: Date;
  reported_by: string;
  received_at: ColumnType<Date, Date | undefined, never>;
}

/** Crew of a visit; exactly one member is the lead technician. */
export interface VisitCrewTable {
  visit_id: string;
  user_id: string;
  is_lead_technician: boolean;
}

export interface Database {
  audit_log: AuditLogTable;
  app_user: AppUserTable;
  customer: CustomerTable;
  contact: ContactTable;
  property: PropertyTable;
  unit: UnitTable;
  legal_entity: LegalEntityTable;
  vat_period: VatPeriodTable;
  external_revenue: ExternalRevenueTable;
  price_list: PriceListTable;
  price_list_period: PriceListPeriodTable;
  visit_custom_item: VisitCustomItemTable;
  visit_report: VisitReportTable;
  report_catalog: ReportCatalogTable;
  media_asset: MediaAssetTable;
  media_annotation: MediaAnnotationTable;
  media_ticket: MediaTicketTable;
  video_share: VideoShareTable;
  video_share_settings: VideoShareSettingsTable;
  radio_listener: RadioListenerTable;
  signed_document: SignedDocumentTable;
  legal_text: LegalTextTable;
  damage_report: DamageReportTable;
  visit_progress: VisitProgressTable;
  address_register: AddressRegisterTable;
  legal_entity_site: LegalEntitySiteTable;
  address_point: AddressPointTable;
  bank_account: BankAccountTable;
  invoice_number_counter: InvoiceNumberCounterTable;
  invoice: InvoiceTable;
  invoice_line: InvoiceLineTable;
  invoice_section: InvoiceSectionTable;
  insurer: InsurerTable;
  insurance_claim: InsuranceClaimTable;
  review_rule: ReviewRuleTable;
  outgoing_mail: OutgoingMailTable;
  mail_template: MailTemplateTable;
  payment: PaymentTable;
  dunning_settings: DunningSettingsTable;
  base_rate: BaseRateTable;
  dunning_notice: DunningNoticeTable;
  dunning_hold: DunningHoldTable;
  export_settings: ExportSettingsTable;
  accounting_export: AccountingExportTable;
  accounting_export_item: AccountingExportItemTable;
  job: JobTable;
  job_number_counter: JobNumberCounterTable;
  team: TeamTable;
  team_member: TeamMemberTable;
  visit: VisitTable;
  visit_crew: VisitCrewTable;
}

/** The loaded release of the BEV address register (one row). */
export interface AddressRegisterTable {
  id: ColumnType<boolean, boolean | undefined, never>;
  /** Rows in address_point that are current: release and import version, e.g. "20261001-1" */
  dataset: string;
  /** Stichtag of the release */
  reference_date: string;
  address_count: number;
  loaded_at: ColumnType<Date, Date | undefined, Date>;
}

/** One address of the BEV address register: access coordinate in WGS84. */
export interface AddressPointTable {
  dataset: string;
  postal_code: string;
  /** streetKey() of the street name */
  street_key: string;
  house_number: number;
  /** Lower-case letter of the house number, empty if none */
  house_letter: ColumnType<string, string | undefined, string>;
  latitude: number;
  longitude: number;
}
