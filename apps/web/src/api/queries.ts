import type { components } from '@kanalcrm/contracts';
import { QueryClient, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Role } from '../roles';
import { useApi } from './ApiProvider';
import { retryUnlessClientError, unwrap } from './errors';

export type Me = components['schemas']['Me'];
export type User = components['schemas']['User'];
export type UserList = components['schemas']['UserList'];

export const queryKeys = {
  me: ['me'] as const,
  users: ['users'] as const,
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
