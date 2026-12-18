import type { components } from '@kanalcrm/contracts';
import { QueryClient, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Customer, CustomerInput } from '../customers';
import type { Job, JobInput, JobStatus, Urgency } from '../jobs';
import type {
  LegalTextInput,
  LegalTextKind,
  ReportCatalogInput,
  TeamInput,
  VisitBillingInput,
  VisitInput,
  VisitReportInput,
  VideoShareInput,
  VideoShareRecipient,
  VideoShareValidity,
} from '../visits';
import type { ExportSettings } from '../accountingExport';
import type { SmallBusinessLimit } from '../smallBusinessLimit';
import type { InsuranceClaimInput, InsurerInput } from '../insurers';
import type { DunningSettings } from '../dunning';
import type { ReviewRule } from '../invoices';
import { isPending, type MailKind } from '../mails';
import type { LegalEntity, LegalEntityInput } from '../legalEntities';
import type { PriceList, PriceListInput } from '../priceLists';
import type { Property, PropertyInput } from '../properties';
import type { Role } from '../roles';
import { useApi } from './ApiProvider';
import { ApiError, retryUnlessClientError, unwrap } from './errors';

export type Me = components['schemas']['Me'];
export type User = components['schemas']['User'];
export type UserList = components['schemas']['UserList'];

export const queryKeys = {
  me: ['me'] as const,
  users: ['users'] as const,
  customers: ['customers'] as const,
  customerList: (q: string, includeArchived: boolean) =>
    ['customers', 'list', { q, includeArchived }] as const,
  customer: (id: string) => ['customers', 'detail', id] as const,
  properties: ['properties'] as const,
  propertyList: (q: string, includeArchived: boolean, customerId?: string) =>
    ['properties', 'list', { q, includeArchived, customerId }] as const,
  property: (id: string) => ['properties', 'detail', id] as const,
  legalEntities: ['legal-entities'] as const,
  legalEntityList: (includeArchived: boolean) =>
    ['legal-entities', 'list', { includeArchived }] as const,
  legalEntity: (id: string) => ['legal-entities', 'detail', id] as const,
  priceLists: ['price-lists'] as const,
  priceListList: (includeArchived: boolean) =>
    ['price-lists', 'list', { includeArchived }] as const,
  priceList: (id: string) => ['price-lists', 'detail', id] as const,
  jobs: ['jobs'] as const,
  jobList: (filters: JobFilters) => ['jobs', 'list', filters] as const,
  job: (id: string) => ['jobs', 'detail', id] as const,
  jobHistory: (id: string) => ['jobs', 'history', id] as const,
  jobVisits: (id: string) => ['jobs', 'visits', id] as const,
  visitBilling: (id: string) => ['visits', 'billing', id] as const,
  visitReport: (id: string) => ['visits', 'report', id] as const,
  visitMedia: (id: string) => ['visits', 'media', id] as const,
  videoShares: (id: string) => ['visits', 'video-shares', id] as const,
  videoShareSettings: ['video-share-settings'] as const,
  radio: ['radio'] as const,
  mediaContent: (id: string) => ['media', 'content', id] as const,
  damageReports: (visitId: string) => ['visits', 'damage-reports', visitId] as const,
  documents: (visitId: string) => ['visits', 'documents', visitId] as const,
  reportCatalog: ['report-catalog'] as const,
  legalTexts: ['legal-texts'] as const,
  invoices: ['invoices'] as const,
  invoiceList: (jobId?: string, status?: string, open?: boolean) =>
    ['invoices', 'list', { jobId, status, open }] as const,
  payments: (invoiceId: string) => ['invoices', 'payments', invoiceId] as const,
  reviewRules: ['review-rules'] as const,
  mails: ['mails'] as const,
  mailTemplates: ['mail-templates'] as const,
  dunningDue: ['dunning', 'due'] as const,
  dunningNotices: (invoiceId: string) => ['dunning', 'notices', invoiceId] as const,
  dunningSettings: ['dunning', 'settings'] as const,
  accountingExports: ['accounting-exports'] as const,
  accountingExportPending: (month: string) => ['accounting-exports', 'pending', month] as const,
  exportSettings: ['export-settings'] as const,
  smallBusinessLimits: ['small-business-limits'] as const,
  insurers: ['insurers'] as const,
  insurer: (id: string) => ['insurers', 'detail', id] as const,
  collectivePending: (month: string) => ['collective-invoices', 'pending', month] as const,
  externalRevenues: (legalEntityId: string) =>
    ['legal-entities', 'external-revenues', legalEntityId] as const,
  mailList: (filter: { jobId?: string; invoiceId?: string }) => ['mails', 'list', filter] as const,
  invoice: (id: string) => ['invoices', 'detail', id] as const,
  technicians: ['technicians'] as const,
  teams: ['teams'] as const,
  schedule: (from: string, to: string) => ['visits', 'schedule', from, to] as const,
  unplannedJobs: ['jobs', 'list', 'unplanned'] as const,
};

/**
 * What an invoice is about, to refresh after a change: its own job and visit, or for a collective
 * invoice those of its sections.
 */
export interface InvoiceContext {
  id: string;
  jobId?: string;
  visitId?: string;
  sections?: readonly { jobId: string; visitId: string }[];
}

function contextOf(invoice: InvoiceContext) {
  const sections = invoice.sections ?? [];
  return {
    jobIds: [...new Set([invoice.jobId, ...sections.map((section) => section.jobId)])].filter(
      (id): id is string => id !== undefined,
    ),
    visitIds: [...new Set([invoice.visitId, ...sections.map((section) => section.visitId)])].filter(
      (id): id is string => id !== undefined,
    ),
  };
}

function refreshContext(
  queryClient: QueryClient,
  invoice: InvoiceContext,
  what: { jobs?: boolean; billing?: boolean } = {},
) {
  const { jobIds, visitIds } = contextOf(invoice);
  for (const jobId of jobIds) {
    void queryClient.invalidateQueries({ queryKey: queryKeys.jobHistory(jobId) });
    if (what.jobs) void queryClient.invalidateQueries({ queryKey: queryKeys.job(jobId) });
  }
  if (what.billing) {
    for (const visitId of visitIds) {
      void queryClient.invalidateQueries({ queryKey: queryKeys.visitBilling(visitId) });
    }
  }
}

export interface JobFilters {
  q?: string;
  status?: JobStatus[];
  urgency?: Urgency;
  customerId?: string;
  propertyId?: string;
}

export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: retryUnlessClientError },
      mutations: { retry: false },
    },
  });
}

/** The signed-in user with roles (GET /me). */
export function useMe() {
  const api = useApi();
  return useQuery({
    queryKey: queryKeys.me,
    queryFn: async ({ signal }) => unwrap(await api.GET('/me', { signal })),
  });
}

/** All users with roles (GET /users), only for admins. */
export function useUsers() {
  const api = useApi();
  return useQuery({
    queryKey: queryKeys.users,
    queryFn: async ({ signal }) => unwrap(await api.GET('/users', { signal })),
  });
}

/** Replaces the roles of one user (PUT /users/{userId}/roles). */
export function useSetUserRoles() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ userId, roles }: { userId: string; roles: Role[] }) =>
      unwrap(
        await api.PUT('/users/{userId}/roles', { params: { path: { userId } }, body: { roles } }),
      ),
    onSuccess: (user) => {
      queryClient.setQueryData<UserList>(queryKeys.users, (list) =>
        list ? { items: list.items.map((item) => (item.id === user.id ? user : item)) } : list,
      );
      // Own roles may have changed.
      void queryClient.invalidateQueries({ queryKey: queryKeys.me });
    },
  });
}

/** Customer search (GET /customers). */
export function useCustomers(q: string, includeArchived: boolean, enabled = true) {
  const api = useApi();
  return useQuery({
    enabled,
    queryKey: queryKeys.customerList(q, includeArchived),
    queryFn: async ({ signal }) =>
      unwrap(
        await api.GET('/customers', {
          params: { query: { q: q || undefined, includeArchived } },
          signal,
        }),
      ),
    placeholderData: (previous) => previous,
  });
}

/** One customer with contacts (GET /customers/{customerId}). */
export function useCustomer(customerId: string) {
  const api = useApi();
  return useQuery({
    enabled: customerId !== '',
    queryKey: queryKeys.customer(customerId),
    queryFn: async ({ signal }) =>
      unwrap(
        await api.GET('/customers/{customerId}', {
          params: { path: { customerId } },
          signal,
        }),
      ),
  });
}

function useCustomerSaved() {
  const queryClient = useQueryClient();
  return (customer: Customer) => {
    queryClient.setQueryData(queryKeys.customer(customer.id), customer);
    void queryClient.invalidateQueries({ queryKey: [...queryKeys.customers, 'list'] });
  };
}

/** Creates a customer (POST /customers). */
export function useCreateCustomer() {
  const api = useApi();
  const saved = useCustomerSaved();
  return useMutation({
    mutationFn: async (body: CustomerInput) => unwrap(await api.POST('/customers', { body })),
    onSuccess: saved,
  });
}

/** Saves a customer; fails with 409 if someone else saved in between (PUT /customers/{customerId}). */
export function useUpdateCustomer(customerId: string) {
  const api = useApi();
  const saved = useCustomerSaved();
  return useMutation({
    mutationFn: async (body: CustomerInput & { version: number }) =>
      unwrap(await api.PUT('/customers/{customerId}', { params: { path: { customerId } }, body })),
    onSuccess: saved,
  });
}

/** Archives or restores a customer. */
export function useArchiveCustomer(customerId: string) {
  const api = useApi();
  const saved = useCustomerSaved();
  return useMutation({
    mutationFn: async (archive: boolean) => {
      const options = { params: { path: { customerId } } };
      return unwrap(
        archive
          ? await api.POST('/customers/{customerId}/archive', options)
          : await api.POST('/customers/{customerId}/restore', options),
      );
    },
    onSuccess: saved,
  });
}

/** Property search (GET /properties), optionally only those of one customer. */
export function useProperties(
  q: string,
  includeArchived: boolean,
  customerId?: string,
  enabled = true,
) {
  const api = useApi();
  return useQuery({
    enabled,
    queryKey: queryKeys.propertyList(q, includeArchived, customerId),
    queryFn: async ({ signal }) =>
      unwrap(
        await api.GET('/properties', {
          params: { query: { q: q || undefined, includeArchived, customerId } },
          signal,
        }),
      ),
    placeholderData: (previous) => previous,
  });
}

/** One property with units (GET /properties/{propertyId}). */
export function useProperty(propertyId: string) {
  const api = useApi();
  return useQuery({
    enabled: propertyId !== '',
    queryKey: queryKeys.property(propertyId),
    queryFn: async ({ signal }) =>
      unwrap(
        await api.GET('/properties/{propertyId}', {
          params: { path: { propertyId } },
          signal,
        }),
      ),
  });
}

function usePropertySaved() {
  const queryClient = useQueryClient();
  return (property: Property) => {
    queryClient.setQueryData(queryKeys.property(property.id), property);
    void queryClient.invalidateQueries({ queryKey: [...queryKeys.properties, 'list'] });
  };
}

export function useCreateProperty() {
  const api = useApi();
  const saved = usePropertySaved();
  return useMutation({
    mutationFn: async (body: PropertyInput) => unwrap(await api.POST('/properties', { body })),
    onSuccess: saved,
  });
}

export function useUpdateProperty(propertyId: string) {
  const api = useApi();
  const saved = usePropertySaved();
  return useMutation({
    mutationFn: async (body: PropertyInput & { version: number }) =>
      unwrap(await api.PUT('/properties/{propertyId}', { params: { path: { propertyId } }, body })),
    onSuccess: saved,
  });
}

export function useArchiveProperty(propertyId: string) {
  const api = useApi();
  const saved = usePropertySaved();
  return useMutation({
    mutationFn: async (archive: boolean) => {
      const options = { params: { path: { propertyId } } };
      return unwrap(
        archive
          ? await api.POST('/properties/{propertyId}/archive', options)
          : await api.POST('/properties/{propertyId}/restore', options),
      );
    },
    onSuccess: saved,
  });
}

/** All legal entities, the default first (GET /legal-entities). */
export function useLegalEntities(includeArchived: boolean) {
  const api = useApi();
  return useQuery({
    queryKey: queryKeys.legalEntityList(includeArchived),
    queryFn: async ({ signal }) =>
      unwrap(await api.GET('/legal-entities', { params: { query: { includeArchived } }, signal })),
  });
}

export function useLegalEntity(legalEntityId: string) {
  const api = useApi();
  return useQuery({
    queryKey: queryKeys.legalEntity(legalEntityId),
    queryFn: async ({ signal }) =>
      unwrap(
        await api.GET('/legal-entities/{legalEntityId}', {
          params: { path: { legalEntityId } },
          signal,
        }),
      ),
  });
}

function useLegalEntitySaved() {
  const queryClient = useQueryClient();
  return (entity: LegalEntity) => {
    queryClient.setQueryData(queryKeys.legalEntity(entity.id), entity);
    // Making one the default changes the others too.
    void queryClient.invalidateQueries({ queryKey: queryKeys.legalEntities });
  };
}

export function useCreateLegalEntity() {
  const api = useApi();
  const saved = useLegalEntitySaved();
  return useMutation({
    mutationFn: async (body: LegalEntityInput) =>
      unwrap(await api.POST('/legal-entities', { body })),
    onSuccess: saved,
  });
}

export function useUpdateLegalEntity(legalEntityId: string) {
  const api = useApi();
  const saved = useLegalEntitySaved();
  return useMutation({
    mutationFn: async (body: LegalEntityInput & { version: number }) =>
      unwrap(
        await api.PUT('/legal-entities/{legalEntityId}', {
          params: { path: { legalEntityId } },
          body,
        }),
      ),
    onSuccess: saved,
  });
}

export function useArchiveLegalEntity(legalEntityId: string) {
  const api = useApi();
  const saved = useLegalEntitySaved();
  return useMutation({
    mutationFn: async (archive: boolean) => {
      const options = { params: { path: { legalEntityId } } };
      return unwrap(
        archive
          ? await api.POST('/legal-entities/{legalEntityId}/archive', options)
          : await api.POST('/legal-entities/{legalEntityId}/restore', options),
      );
    },
    onSuccess: saved,
  });
}

/** Job search (GET /jobs). */
export function useJobs(filters: JobFilters) {
  const api = useApi();
  return useQuery({
    queryKey: queryKeys.jobList(filters),
    queryFn: async ({ signal }) =>
      unwrap(
        await api.GET('/jobs', {
          params: { query: { ...filters, q: filters.q || undefined } },
          signal,
        }),
      ),
    placeholderData: (previous) => previous,
  });
}

export function useJob(jobId: string) {
  const api = useApi();
  return useQuery({
    queryKey: queryKeys.job(jobId),
    queryFn: async ({ signal }) =>
      unwrap(await api.GET('/jobs/{jobId}', { params: { path: { jobId } }, signal })),
  });
}

export function useJobHistory(jobId: string) {
  const api = useApi();
  return useQuery({
    queryKey: queryKeys.jobHistory(jobId),
    queryFn: async ({ signal }) =>
      unwrap(await api.GET('/jobs/{jobId}/history', { params: { path: { jobId } }, signal })),
  });
}

function useJobSaved() {
  const queryClient = useQueryClient();
  return (job: Job) => {
    queryClient.setQueryData(queryKeys.job(job.id), job);
    void queryClient.invalidateQueries({ queryKey: [...queryKeys.jobs, 'list'] });
    void queryClient.invalidateQueries({ queryKey: queryKeys.jobHistory(job.id) });
  };
}

export function useCreateJob() {
  const api = useApi();
  const saved = useJobSaved();
  return useMutation({
    mutationFn: async (body: JobInput) => unwrap(await api.POST('/jobs', { body })),
    onSuccess: saved,
  });
}

export function useUpdateJob(jobId: string) {
  const api = useApi();
  const saved = useJobSaved();
  return useMutation({
    mutationFn: async (body: JobInput & { version: number }) =>
      unwrap(await api.PUT('/jobs/{jobId}', { params: { path: { jobId } }, body })),
    onSuccess: saved,
  });
}

export function useChangeJobStatus(jobId: string) {
  const api = useApi();
  const saved = useJobSaved();
  return useMutation({
    mutationFn: async (body: { status: Exclude<JobStatus, 'invoiced'>; reason?: string }) =>
      unwrap(await api.POST('/jobs/{jobId}/status', { params: { path: { jobId } }, body })),
    onSuccess: saved,
  });
}

export function useTechnicians() {
  const api = useApi();
  return useQuery({
    queryKey: queryKeys.technicians,
    queryFn: async ({ signal }) => unwrap(await api.GET('/technicians', { signal })),
  });
}

export function useTeams(enabled = true) {
  const api = useApi();
  return useQuery({
    enabled,
    queryKey: queryKeys.teams,
    queryFn: async ({ signal }) => unwrap(await api.GET('/teams', { signal })),
  });
}

function useTeamsChanged() {
  const queryClient = useQueryClient();
  return () => void queryClient.invalidateQueries({ queryKey: queryKeys.teams });
}

export function useSaveTeam(teamId?: string) {
  const api = useApi();
  const changed = useTeamsChanged();
  return useMutation({
    mutationFn: async (body: TeamInput & { version?: number }) =>
      teamId
        ? unwrap(
            await api.PUT('/teams/{teamId}', {
              params: { path: { teamId } },
              body: { ...body, version: body.version ?? 1 },
            }),
          )
        : unwrap(await api.POST('/teams', { body })),
    onSuccess: changed,
  });
}

export function useDeleteTeam(teamId: string) {
  const api = useApi();
  const changed = useTeamsChanged();
  return useMutation({
    mutationFn: async () => {
      const { response } = await api.DELETE('/teams/{teamId}', { params: { path: { teamId } } });
      if (!response.ok) throw new ApiError(response.status);
    },
    onSuccess: changed,
  });
}

export function useJobVisits(jobId: string) {
  const api = useApi();
  return useQuery({
    queryKey: queryKeys.jobVisits(jobId),
    queryFn: async ({ signal }) =>
      unwrap(await api.GET('/jobs/{jobId}/visits', { params: { path: { jobId } }, signal })),
  });
}

/** Planning changes the visits, often the job status, the history and other visits' conflicts. */
function useVisitsChanged(jobId: string) {
  const queryClient = useQueryClient();
  return () => {
    void queryClient.invalidateQueries({ queryKey: ['jobs', 'visits'] });
    void queryClient.invalidateQueries({ queryKey: queryKeys.job(jobId) });
    void queryClient.invalidateQueries({ queryKey: queryKeys.jobHistory(jobId) });
    void queryClient.invalidateQueries({ queryKey: [...queryKeys.jobs, 'list'] });
    void queryClient.invalidateQueries({ queryKey: ['visits'] });
    void queryClient.invalidateQueries({ queryKey: queryKeys.mails });
  };
}

export function usePlanVisit(jobId: string) {
  const api = useApi();
  const changed = useVisitsChanged(jobId);
  return useMutation({
    mutationFn: async (body: VisitInput) =>
      unwrap(await api.POST('/jobs/{jobId}/visits', { params: { path: { jobId } }, body })),
    onSuccess: changed,
  });
}

export function useUpdateVisit(jobId: string) {
  const api = useApi();
  const changed = useVisitsChanged(jobId);
  return useMutation({
    mutationFn: async ({ visitId, ...body }: VisitInput & { version: number; visitId: string }) =>
      unwrap(await api.PUT('/visits/{visitId}', { params: { path: { visitId } }, body })),
    onSuccess: changed,
  });
}

export function useCancelVisit(jobId: string) {
  const api = useApi();
  const changed = useVisitsChanged(jobId);
  return useMutation({
    mutationFn: async ({ visitId, reason }: { visitId: string; reason?: string }) =>
      unwrap(
        await api.POST('/visits/{visitId}/cancel', {
          params: { path: { visitId } },
          body: reason ? { reason } : {},
        }),
      ),
    onSuccess: changed,
  });
}

/** Dispositionsplan (GET /visits): geplante Einsätze im Zeitraum mit Auftrag. */
export function useSchedule(from: string, to: string) {
  const api = useApi();
  return useQuery({
    queryKey: queryKeys.schedule(from, to),
    queryFn: async ({ signal }) =>
      unwrap(await api.GET('/visits', { params: { query: { from, to } }, signal })),
    placeholderData: (previous) => previous,
  });
}

/** Offene und geplante Aufträge ohne geplanten Einsatz, neueste zuerst. */
export function useUnplannedJobs() {
  const api = useApi();
  return useQuery({
    queryKey: queryKeys.unplannedJobs,
    queryFn: async ({ signal }) =>
      unwrap(
        await api.GET('/jobs', {
          params: { query: { status: ['open', 'scheduled'], unplanned: true, limit: 100 } },
          signal,
        }),
      ),
  });
}

/** Im Plan betrifft jede Änderung beliebige Aufträge: alles zu Aufträgen und Einsätzen neu laden. */
function useScheduleChanged() {
  const queryClient = useQueryClient();
  return () => {
    void queryClient.invalidateQueries({ queryKey: ['visits'] });
    void queryClient.invalidateQueries({ queryKey: queryKeys.jobs });
    void queryClient.invalidateQueries({ queryKey: queryKeys.mails });
  };
}

export function useMoveVisit() {
  const api = useApi();
  const changed = useScheduleChanged();
  return useMutation({
    mutationFn: async ({ visitId, ...body }: VisitInput & { version: number; visitId: string }) =>
      unwrap(await api.PUT('/visits/{visitId}', { params: { path: { visitId } }, body })),
    onSettled: changed,
  });
}

export function usePlanJob() {
  const api = useApi();
  const changed = useScheduleChanged();
  return useMutation({
    mutationFn: async ({ jobId, ...body }: VisitInput & { jobId: string }) =>
      unwrap(await api.POST('/jobs/{jobId}/visits', { params: { path: { jobId } }, body })),
    onSettled: changed,
  });
}

/** All price lists, the default first (GET /price-lists). */
export function usePriceLists(includeArchived: boolean) {
  const api = useApi();
  return useQuery({
    queryKey: queryKeys.priceListList(includeArchived),
    queryFn: async ({ signal }) =>
      unwrap(await api.GET('/price-lists', { params: { query: { includeArchived } }, signal })),
  });
}

export function usePriceList(priceListId: string) {
  const api = useApi();
  return useQuery({
    queryKey: queryKeys.priceList(priceListId),
    queryFn: async ({ signal }) =>
      unwrap(
        await api.GET('/price-lists/{priceListId}', { params: { path: { priceListId } }, signal }),
      ),
  });
}

function usePriceListSaved() {
  const queryClient = useQueryClient();
  return (list: PriceList) => {
    queryClient.setQueryData(queryKeys.priceList(list.id), list);
    // Making one the default changes the others too.
    void queryClient.invalidateQueries({ queryKey: queryKeys.priceLists });
  };
}

export function useCreatePriceList() {
  const api = useApi();
  const saved = usePriceListSaved();
  return useMutation({
    mutationFn: async (body: PriceListInput) => unwrap(await api.POST('/price-lists', { body })),
    onSuccess: saved,
  });
}

export function useUpdatePriceList(priceListId: string) {
  const api = useApi();
  const saved = usePriceListSaved();
  return useMutation({
    mutationFn: async (body: PriceListInput & { version: number }) =>
      unwrap(
        await api.PUT('/price-lists/{priceListId}', { params: { path: { priceListId } }, body }),
      ),
    onSuccess: saved,
  });
}

export function useArchivePriceList(priceListId: string) {
  const api = useApi();
  const saved = usePriceListSaved();
  return useMutation({
    mutationFn: async (archive: boolean) => {
      const options = { params: { path: { priceListId } } };
      return unwrap(
        archive
          ? await api.POST('/price-lists/{priceListId}/archive', options)
          : await api.POST('/price-lists/{priceListId}/restore', options),
      );
    },
    onSuccess: saved,
  });
}

/** Abrechnung eines Einsatzes (GET /visits/{visitId}/billing). */
export function useVisitBilling(visitId: string) {
  const api = useApi();
  return useQuery({
    queryKey: queryKeys.visitBilling(visitId),
    queryFn: async ({ signal }) =>
      unwrap(await api.GET('/visits/{visitId}/billing', { params: { path: { visitId } }, signal })),
  });
}

/** Erfassen erhöht die Version des Einsatzes und schreibt in den Verlauf des Auftrags. */
export function useRecordBilling(jobId: string, visitId: string) {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (body: VisitBillingInput) =>
      unwrap(await api.PUT('/visits/{visitId}/billing', { params: { path: { visitId } }, body })),
    onSuccess: (billing) => {
      queryClient.setQueryData(queryKeys.visitBilling(visitId), billing);
      void queryClient.invalidateQueries({ queryKey: queryKeys.jobVisits(jobId) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.jobHistory(jobId) });
      void queryClient.invalidateQueries({ queryKey: ['visits', 'schedule'] });
    },
  });
}

export function useVisitReport(visitId: string) {
  const api = useApi();
  return useQuery({
    queryKey: queryKeys.visitReport(visitId),
    queryFn: async ({ signal }) =>
      unwrap(await api.GET('/visits/{visitId}/report', { params: { path: { visitId } }, signal })),
  });
}

/** Erfassen schreibt in den Verlauf des Auftrags. */
export function useRecordReport(jobId: string, visitId: string) {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (body: VisitReportInput) =>
      unwrap(await api.PUT('/visits/{visitId}/report', { params: { path: { visitId } }, body })),
    onSuccess: (report) => {
      queryClient.setQueryData(queryKeys.visitReport(visitId), report);
      void queryClient.invalidateQueries({ queryKey: queryKeys.jobHistory(jobId) });
    },
  });
}

export function useVisitMedia(visitId: string) {
  const api = useApi();
  return useQuery({
    queryKey: queryKeys.visitMedia(visitId),
    queryFn: async ({ signal }) =>
      unwrap(await api.GET('/visits/{visitId}/media', { params: { path: { visitId } }, signal })),
  });
}

/** Das Original mit Anmeldung laden; angezeigt wird es als blob:-Adresse. Originale ändern sich nie. */
export function useMediaContent(mediaId: string, enabled: boolean) {
  const api = useApi();
  return useQuery({
    queryKey: queryKeys.mediaContent(mediaId),
    enabled,
    staleTime: Infinity,
    queryFn: async ({ signal }) =>
      unwrap(
        await api.GET('/media/{mediaId}/content', {
          params: { path: { mediaId } },
          parseAs: 'blob',
          signal,
        }),
      ) as Blob,
  });
}

/** Funk: eingerichtet, Adresse des Medienservers, wer den Funk eingeschaltet hat. */
export function useRadio(enabled: boolean) {
  const api = useApi();
  return useQuery({
    queryKey: queryKeys.radio,
    queryFn: async ({ signal }) => unwrap(await api.GET('/radio', { signal })),
    enabled,
    // Wer den Funk ein- oder ausschaltet, soll die Disposition bald sehen.
    refetchInterval: 30_000,
  });
}

/**
 * Kurzlebiger Zugang zu einem Funkkanal (ADR 0029): `central`, `team-<id>`, `direct-<userId>`
 * (ins Postfach dieser Person sprechen) oder `inbox` (das eigene Postfach hören).
 */
export function useRadioToken() {
  const api = useApi();
  return useMutation({
    mutationFn: async (channelId: string) =>
      unwrap(
        await api.POST('/radio/channels/{channelId}/token', {
          params: { path: { channelId } },
        }),
      ),
  });
}

/** Wer zu sprechen beginnt, weckt die iPhones mit eingeschaltetem Funk, die den Kanal hören. */
export function useWakeRadio() {
  const api = useApi();
  return useMutation({
    mutationFn: async (channelId: string) =>
      unwrap(
        await api.POST('/radio/channels/{channelId}/wake', {
          params: { path: { channelId } },
        }),
      ),
  });
}

/** Freigabelinks eines Einsatzes, der neueste zuerst. */
export function useVideoShares(visitId: string) {
  const api = useApi();
  return useQuery({
    queryKey: queryKeys.videoShares(visitId),
    queryFn: async ({ signal }) =>
      unwrap(
        await api.GET('/visits/{visitId}/video-shares', { params: { path: { visitId } }, signal }),
      ),
  });
}

export function useCreateVideoShare(visitId: string) {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (body: VideoShareInput) =>
      unwrap(
        await api.POST('/visits/{visitId}/video-shares', { params: { path: { visitId } }, body }),
      ),
    onSuccess: () =>
      void queryClient.invalidateQueries({ queryKey: queryKeys.videoShares(visitId) }),
  });
}

export function useMailVideoShare(visitId: string) {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      shareId,
      recipient,
    }: {
      shareId: string;
      recipient: VideoShareRecipient;
    }) =>
      unwrap(
        await api.POST('/video-shares/{shareId}/mails', {
          params: { path: { shareId } },
          body: recipient,
        }),
      ),
    onSuccess: () =>
      void queryClient.invalidateQueries({ queryKey: queryKeys.videoShares(visitId) }),
  });
}

export function useRevokeVideoShare(visitId: string) {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (shareId: string) =>
      unwrap(await api.POST('/video-shares/{shareId}/revoke', { params: { path: { shareId } } })),
    onSuccess: () =>
      void queryClient.invalidateQueries({ queryKey: queryKeys.videoShares(visitId) }),
  });
}

/** Vorausgewählte Gültigkeit und ob der Objektspeicher eingerichtet ist. */
export function useVideoShareSettings() {
  const api = useApi();
  return useQuery({
    queryKey: queryKeys.videoShareSettings,
    queryFn: async ({ signal }) => unwrap(await api.GET('/video-share-settings', { signal })),
  });
}

export function useUpdateVideoShareSettings() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (body: { defaultValidity: VideoShareValidity }) =>
      unwrap(await api.PUT('/video-share-settings', { body })),
    onSuccess: (settings) => queryClient.setQueryData(queryKeys.videoShareSettings, settings),
  });
}

/** Ein Ticket, um ein Video im Browser abzuspielen und herunterzuladen; gilt 4 Stunden. */
export function useMediaViewTicket() {
  const api = useApi();
  return useMutation({
    mutationFn: async (mediaId: string) =>
      unwrap(
        await api.POST('/media/{mediaId}/tickets', {
          params: { path: { mediaId } },
          body: { purpose: 'view' },
        }),
      ),
  });
}

export function useRemoveMedia(visitId: string) {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ mediaId, reason }: { mediaId: string; reason: string }) => {
      const result = await api.POST('/media/{mediaId}/remove', {
        params: { path: { mediaId } },
        body: { reason },
      });
      if (!result.response.ok) unwrap(result);
    },
    onSuccess: () =>
      void queryClient.invalidateQueries({ queryKey: queryKeys.visitMedia(visitId) }),
  });
}

/** Unterschriebene Dokumente eines Einsatzes, z. B. der Arbeitsbericht, neueste Fassung zuerst. */
export function useVisitDocuments(visitId: string, enabled: boolean) {
  const api = useApi();
  return useQuery({
    queryKey: queryKeys.documents(visitId),
    enabled,
    queryFn: async ({ signal }) =>
      unwrap(
        await api.GET('/visits/{visitId}/documents', {
          params: { path: { visitId } },
          signal,
        }),
      ),
  });
}

/** Fassungen des Schadensberichts; neue entstehen mit der Rechnung und nach Änderungen. */
export function useDamageReports(visitId: string, enabled: boolean) {
  const api = useApi();
  return useQuery({
    queryKey: queryKeys.damageReports(visitId),
    enabled,
    queryFn: async ({ signal }) =>
      unwrap(
        await api.GET('/visits/{visitId}/damage-reports', {
          params: { path: { visitId } },
          signal,
        }),
      ),
  });
}

/** Eine Fassung per E-Mail an den Rechnungsempfänger oder die Versicherung. */
export function useSendDamageReport(jobId: string) {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      damageReportId,
      recipient,
    }: {
      damageReportId: string;
      recipient: 'customer' | 'insurer';
    }) =>
      unwrap(
        await api.POST('/damage-reports/{damageReportId}/mails', {
          params: { path: { damageReportId } },
          body: { recipient },
        }),
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.mails });
      void queryClient.invalidateQueries({ queryKey: queryKeys.jobHistory(jobId) });
    },
  });
}

export function useReportCatalog() {
  const api = useApi();
  return useQuery({
    queryKey: queryKeys.reportCatalog,
    queryFn: async ({ signal }) => unwrap(await api.GET('/report-catalog', { signal })),
  });
}

export function useSaveReportCatalog() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (body: ReportCatalogInput) =>
      unwrap(await api.PUT('/report-catalog', { body })),
    onSuccess: (saved) => queryClient.setQueryData(queryKeys.reportCatalog, saved),
  });
}

/** Texte für Auftrag mit Preisinfo und Abtretungserklärung, alle Fassungen. */
export function useLegalTexts() {
  const api = useApi();
  return useQuery({
    queryKey: queryKeys.legalTexts,
    queryFn: async ({ signal }) => unwrap(await api.GET('/legal-texts', { signal })),
  });
}

export function useCreateLegalText() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ kind, body }: { kind: LegalTextKind; body: LegalTextInput }) =>
      unwrap(await api.POST('/legal-texts/{kind}', { params: { path: { kind } }, body })),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: queryKeys.legalTexts }),
  });
}

export function useReleaseLegalText() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ kind, version }: { kind: LegalTextKind; version: number }) =>
      unwrap(
        await api.POST('/legal-texts/{kind}/{version}/release', {
          params: { path: { kind, version } },
        }),
      ),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: queryKeys.legalTexts }),
  });
}

/** Rechnungen, neueste zuerst; optional nur die eines Auftrags. */
export function useInvoices(
  jobId?: string,
  status?: 'in_review' | 'issued' | 'cancelled',
  open = false,
) {
  const api = useApi();
  return useQuery({
    queryKey: queryKeys.invoiceList(jobId, status, open),
    queryFn: async ({ signal }) =>
      unwrap(
        await api.GET('/invoices', {
          params: {
            query: {
              ...(jobId ? { jobId } : {}),
              ...(status ? { status } : {}),
              ...(open ? { open: true } : {}),
            },
          },
          signal,
        }),
      ),
  });
}

/** Zahlungen einer Rechnung, die älteste zuerst. */
export function usePayments(invoiceId: string) {
  const api = useApi();
  return useQuery({
    queryKey: queryKeys.payments(invoiceId),
    queryFn: async ({ signal }) =>
      unwrap(
        await api.GET('/invoices/{invoiceId}/payments', {
          params: { path: { invoiceId } },
          signal,
        }),
      ),
  });
}

/** Zahlung erfassen oder entfernen: ändert offene Beträge, Listen und Verlauf. */
export function usePaymentChange(invoice: InvoiceContext) {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (
      change:
        { record: { paidOn: string; amountCents: number; note?: string } } | { remove: string },
    ) => {
      if ('remove' in change) {
        const result = await api.DELETE('/payments/{paymentId}', {
          params: { path: { paymentId: change.remove } },
        });
        if (!result.response.ok) unwrap(result);
        return;
      }
      unwrap(
        await api.POST('/invoices/{invoiceId}/payments', {
          params: { path: { invoiceId: invoice.id } },
          body: change.record,
        }),
      );
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.invoices });
      refreshContext(queryClient, invoice);
      void queryClient.invalidateQueries({ queryKey: queryKeys.dunningDue });
    },
  });
}

export function useInvoice(invoiceId: string) {
  const api = useApi();
  return useQuery({
    queryKey: queryKeys.invoice(invoiceId),
    queryFn: async ({ signal }) =>
      unwrap(await api.GET('/invoices/{invoiceId}', { params: { path: { invoiceId } }, signal })),
  });
}

/** Rechnung aus der Abrechnung: ändert Abrechnung, Rechnungen, Auftragsstatus und Verlauf. */
export function useCreateInvoice(jobId: string, visitId: string) {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (options: { single?: boolean } = {}) =>
      unwrap(
        await api.POST('/visits/{visitId}/invoice', {
          params: { path: { visitId } },
          ...(options.single ? { body: { single: true } } : {}),
        }),
      ),
    onSuccess: (invoice) => {
      queryClient.setQueryData(queryKeys.invoice(invoice.id), invoice);
      void queryClient.invalidateQueries({ queryKey: queryKeys.visitBilling(visitId) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.mails });
      void queryClient.invalidateQueries({ queryKey: queryKeys.invoices });
      void queryClient.invalidateQueries({ queryKey: queryKeys.smallBusinessLimits });
      void queryClient.invalidateQueries({ queryKey: queryKeys.job(jobId) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.jobHistory(jobId) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.jobs });
    },
  });
}

/** Storno: neue Stornorechnung; ändert Rechnung, Abrechnung, Auftragsstatus und Verlauf. */
export function useCancelInvoice(invoice: InvoiceContext) {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (reason: string) =>
      unwrap(
        await api.POST('/invoices/{invoiceId}/cancel', {
          params: { path: { invoiceId: invoice.id } },
          body: { reason },
        }),
      ),
    onSuccess: (cancellation) => {
      queryClient.setQueryData(queryKeys.invoice(cancellation.id), cancellation);
      void queryClient.invalidateQueries({ queryKey: queryKeys.invoices });
      void queryClient.invalidateQueries({ queryKey: queryKeys.smallBusinessLimits });
      void queryClient.invalidateQueries({ queryKey: queryKeys.mails });
      refreshContext(queryClient, invoice, { jobs: true, billing: true });
      void queryClient.invalidateQueries({ queryKey: queryKeys.jobs });
    },
  });
}

/** Freigeben oder verwerfen aus dem Prüfkorb. */
export function useReviewDecision(invoice: InvoiceContext) {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (decision: 'release' | 'discard') => {
      const options = { params: { path: { invoiceId: invoice.id } } };
      return unwrap(
        decision === 'release'
          ? await api.POST('/invoices/{invoiceId}/release', options)
          : await api.POST('/invoices/{invoiceId}/discard', options),
      );
    },
    onSuccess: (result) => {
      queryClient.setQueryData(queryKeys.invoice(result.id), result);
      void queryClient.invalidateQueries({ queryKey: queryKeys.invoices });
      void queryClient.invalidateQueries({ queryKey: queryKeys.smallBusinessLimits });
      void queryClient.invalidateQueries({ queryKey: queryKeys.mails });
      refreshContext(queryClient, invoice, { jobs: true, billing: true });
      void queryClient.invalidateQueries({ queryKey: queryKeys.jobs });
    },
  });
}

/** E-Mails eines Auftrags oder einer Rechnung; fragt nach, solange eine noch unterwegs ist. */
export function useMails(filter: { jobId?: string; invoiceId?: string }) {
  const api = useApi();
  return useQuery({
    queryKey: queryKeys.mailList(filter),
    queryFn: async ({ signal }) =>
      unwrap(await api.GET('/mails', { params: { query: filter }, signal })),
    refetchInterval: (query) => (query.state.data?.items.some(isPending) ? 5000 : false),
  });
}

/** Rechnung noch einmal per E-Mail, an eine angegebene Adresse. */
export function useSendInvoiceMail(invoice: InvoiceContext) {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (to: string) =>
      unwrap(
        await api.POST('/invoices/{invoiceId}/mails', {
          params: { path: { invoiceId: invoice.id } },
          body: { to },
        }),
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.mails });
      refreshContext(queryClient, invoice);
    },
  });
}

export function useMailTemplates() {
  const api = useApi();
  return useQuery({
    queryKey: queryKeys.mailTemplates,
    queryFn: async ({ signal }) => unwrap(await api.GET('/mail-templates', { signal })),
  });
}

/** Mailtext speichern oder auf den Standard zurücksetzen (ohne Text). */
export function useSaveMailTemplate(kind: MailKind) {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (text: { subject: string; body: string } | 'reset') => {
      const options = { params: { path: { kind } } };
      return unwrap(
        text === 'reset'
          ? await api.DELETE('/mail-templates/{kind}', options)
          : await api.PUT('/mail-templates/{kind}', { ...options, body: text }),
      );
    },
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: queryKeys.mailTemplates }),
  });
}

/** Rechnungen, bei denen heute eine Mahnstufe fällig ist. */
export function useDueDunning() {
  const api = useApi();
  return useQuery({
    queryKey: queryKeys.dunningDue,
    queryFn: async ({ signal }) => unwrap(await api.GET('/dunning/due', { signal })),
  });
}

export function useDunningNotices(invoiceId: string) {
  const api = useApi();
  return useQuery({
    queryKey: queryKeys.dunningNotices(invoiceId),
    queryFn: async ({ signal }) =>
      unwrap(
        await api.GET('/invoices/{invoiceId}/dunning-notices', {
          params: { path: { invoiceId } },
          signal,
        }),
      ),
  });
}

/** Nächste Mahnstufe einer Rechnung erstellen. */
export function useCreateDunningNotice() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (invoice: { invoiceId: string; jobId?: string }) =>
      unwrap(
        await api.POST('/invoices/{invoiceId}/dunning-notices', {
          params: { path: { invoiceId: invoice.invoiceId } },
        }),
      ),
    onSuccess: (notice) => {
      void queryClient.invalidateQueries({ queryKey: ['dunning'] });
      if (notice.jobId) {
        void queryClient.invalidateQueries({ queryKey: queryKeys.jobHistory(notice.jobId) });
      }
      void queryClient.invalidateQueries({ queryKey: queryKeys.mails });
    },
  });
}

/** Mahnsperre setzen (mit Grund und Enddatum) oder aufheben (ohne). */
export function useDunningHold(invoice: InvoiceContext) {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (hold: { reason: string; until: string } | 'lift') => {
      const options = { params: { path: { invoiceId: invoice.id } } };
      if (hold === 'lift') {
        const { response } = await api.DELETE('/invoices/{invoiceId}/dunning-hold', options);
        if (!response.ok) throw new ApiError(response.status);
        return;
      }
      unwrap(await api.PUT('/invoices/{invoiceId}/dunning-hold', { ...options, body: hold }));
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.invoice(invoice.id) });
      void queryClient.invalidateQueries({ queryKey: ['dunning'] });
      refreshContext(queryClient, invoice);
    },
  });
}

export function useDunningSettings() {
  const api = useApi();
  return useQuery({
    queryKey: queryKeys.dunningSettings,
    queryFn: async ({ signal }) => unwrap(await api.GET('/dunning-settings', { signal })),
  });
}

export function useSaveDunningSettings() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (body: DunningSettings) =>
      unwrap(await api.PUT('/dunning-settings', { body })),
    onSuccess: (saved) => {
      queryClient.setQueryData(queryKeys.dunningSettings, saved);
      void queryClient.invalidateQueries({ queryKey: queryKeys.dunningDue });
    },
  });
}

export function useReviewRules() {
  const api = useApi();
  return useQuery({
    queryKey: queryKeys.reviewRules,
    queryFn: async ({ signal }) => unwrap(await api.GET('/review-rules', { signal })),
  });
}

export function useSaveReviewRules() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (items: ReviewRule[]) =>
      unwrap(await api.PUT('/review-rules', { body: { items } })),
    onSuccess: (rules) => queryClient.setQueryData(queryKeys.reviewRules, rules),
  });
}

export function useAccountingExports() {
  const api = useApi();
  return useQuery({
    queryKey: queryKeys.accountingExports,
    queryFn: async ({ signal }) => unwrap(await api.GET('/accounting-exports', { signal })),
  });
}

/** Was ein Export bis zum Ende des Monats enthielte. */
export function usePendingExport(month: string) {
  const api = useApi();
  return useQuery({
    queryKey: queryKeys.accountingExportPending(month),
    queryFn: async ({ signal }) =>
      unwrap(
        await api.GET('/accounting-exports/pending', { params: { query: { month } }, signal }),
      ),
  });
}

/** Export erstellen: übergibt alles bis zum Monatsende, auch Zahlungen werden damit fix. */
export function useCreateAccountingExport() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (month: string) =>
      unwrap(await api.POST('/accounting-exports', { body: { month } })),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.accountingExports });
      void queryClient.invalidateQueries({ queryKey: queryKeys.invoices });
    },
  });
}

export function useExportSettings() {
  const api = useApi();
  return useQuery({
    queryKey: queryKeys.exportSettings,
    queryFn: async ({ signal }) => unwrap(await api.GET('/export-settings', { signal })),
  });
}

export function useSaveExportSettings() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (body: ExportSettings) => unwrap(await api.PUT('/export-settings', { body })),
    onSuccess: (saved) => queryClient.setQueryData(queryKeys.exportSettings, saved),
  });
}

/** Jahresumsatz gegen die Kleinunternehmergrenze; nur für Buchhaltung, Geschäftsführung und Admin. */
export function useSmallBusinessLimits(enabled: boolean) {
  const api = useApi();
  return useQuery({
    queryKey: queryKeys.smallBusinessLimits,
    enabled,
    queryFn: async ({ signal }) =>
      unwrap(await api.GET('/small-business-limits', { signal })).items as SmallBusinessLimit[],
  });
}

export function useExternalRevenues(legalEntityId: string) {
  const api = useApi();
  return useQuery({
    queryKey: queryKeys.externalRevenues(legalEntityId),
    queryFn: async ({ signal }) =>
      unwrap(
        await api.GET('/legal-entities/{legalEntityId}/external-revenues', {
          params: { path: { legalEntityId } },
          signal,
        }),
      ),
  });
}

/** Umsatz außerhalb des CRM eines Jahres eintragen; ändert den Jahresumsatz. */
export function useSetExternalRevenue(legalEntityId: string) {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: { year: number; amountCents: number; note?: string }) =>
      unwrap(
        await api.PUT('/legal-entities/{legalEntityId}/external-revenues/{year}', {
          params: { path: { legalEntityId, year: input.year } },
          body: { amountCents: input.amountCents, ...(input.note ? { note: input.note } : {}) },
        }),
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.externalRevenues(legalEntityId) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.smallBusinessLimits });
    },
  });
}

/** Einsätze, die bis zum Monatsende auf ihre Sammelrechnung warten, je Kunde und Objekt. */
export function useCollectivePending(month: string) {
  const api = useApi();
  return useQuery({
    queryKey: queryKeys.collectivePending(month),
    queryFn: async ({ signal }) =>
      unwrap(
        await api.GET('/collective-invoices/pending', { params: { query: { month } }, signal }),
      ),
  });
}

/** Sammelrechnung einer Gruppe ausstellen; ändert Rechnungen, Einsätze, Aufträge und Verlauf. */
export function useCreateCollectiveInvoice() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (body: {
      month: string;
      legalEntityId: string;
      billToId: string;
      propertyId: string;
      vatStatus: 'small_business' | 'standard';
    }) => unwrap(await api.POST('/collective-invoices', { body })),
    onSuccess: (invoice) => {
      queryClient.setQueryData(queryKeys.invoice(invoice.id), invoice);
      void queryClient.invalidateQueries({ queryKey: ['collective-invoices'] });
      void queryClient.invalidateQueries({ queryKey: queryKeys.invoices });
      void queryClient.invalidateQueries({ queryKey: queryKeys.mails });
      void queryClient.invalidateQueries({ queryKey: queryKeys.smallBusinessLimits });
      void queryClient.invalidateQueries({ queryKey: queryKeys.jobs });
      refreshContext(queryClient, invoice, { jobs: true, billing: true });
    },
  });
}

export function useInsurers() {
  const api = useApi();
  return useQuery({
    queryKey: queryKeys.insurers,
    queryFn: async ({ signal }) => unwrap(await api.GET('/insurers', { signal })),
  });
}

export function useInsurer(insurerId: string) {
  const api = useApi();
  return useQuery({
    queryKey: queryKeys.insurer(insurerId),
    queryFn: async ({ signal }) =>
      unwrap(await api.GET('/insurers/{insurerId}', { params: { path: { insurerId } }, signal })),
  });
}

/** Neuer Versicherer, oder mit `insurerId` und `version` ein bestehender. */
export function useSaveInsurer(insurerId?: string) {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (body: InsurerInput & { version?: number }) =>
      insurerId
        ? unwrap(
            await api.PUT('/insurers/{insurerId}', {
              params: { path: { insurerId } },
              body: { ...body, version: body.version ?? 1 },
            }),
          )
        : unwrap(await api.POST('/insurers', { body })),
    onSuccess: (insurer) => {
      queryClient.setQueryData(queryKeys.insurer(insurer.id), insurer);
      void queryClient.invalidateQueries({ queryKey: queryKeys.insurers });
    },
  });
}

/** Versicherungsfall erfassen, ändern oder (mit `undefined`) entfernen; ändert Auftrag und Verlauf. */
export function useInsuranceClaim(jobId: string) {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (body: InsuranceClaimInput | undefined) => {
      const options = { params: { path: { jobId } } };
      if (body) return unwrap(await api.PUT('/jobs/{jobId}/insurance-claim', { ...options, body }));
      const result = await api.DELETE('/jobs/{jobId}/insurance-claim', options);
      if (!result.response.ok) unwrap(result);
      return undefined;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.job(jobId) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.jobHistory(jobId) });
    },
  });
}
