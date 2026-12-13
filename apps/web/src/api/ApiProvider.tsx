import {
  createContext,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useAuth } from 'react-oidc-context';
import { startSignIn } from '../auth/session';
import { createApiClient, type ApiClient } from './client';

const ApiContext = createContext<ApiClient | null>(null);

/** Stellt einen API-Client bereit, der immer das aktuelle Zugriffstoken mitschickt. */
export function ApiProvider({ children }: { children: ReactNode }) {
  const auth = useAuth();
  // Der Client bleibt derselbe, auch wenn das Token im Hintergrund erneuert wird.
  const latestAuth = useRef(auth);
  useLayoutEffect(() => {
    latestAuth.current = auth;
  });
  const [client] = useState(() =>
    createApiClient({
      getAccessToken: () => latestAuth.current.user?.access_token,
      onUnauthorized: () => void startSignIn(latestAuth.current),
    }),
  );
  return <ApiContext value={client}>{children}</ApiContext>;
}

export function useApi(): ApiClient {
  const client = useContext(ApiContext);
  if (!client) throw new Error('useApi() braucht einen <ApiProvider> darüber.');
  return client;
}
