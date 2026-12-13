import type { components } from '@kanalcrm/contracts';
import { QueryClient, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Customer, CustomerInput } from '../customers';
import type { Role } from '../roles';
import { useApi } from './ApiProvider';
import { retryUnlessClientError, unwrap } from './errors';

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
};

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
export function useCustomers(q: string, includeArchived: boolean) {
  const api = useApi();
  return useQuery({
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
