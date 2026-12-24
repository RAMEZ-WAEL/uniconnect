import { type QueryClient, useQuery, useQueryClient } from '@tanstack/react-query';
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo } from 'react';
import { ApiError, api, setUnauthorizedHandler } from '../api/client';
import type { Me } from '../api/types';

interface AuthState {
  user: Me | null;
  loading: boolean;
  /** Set when the server could not say who is signed in. */
  error: unknown;
  retry: () => void;
  can: (permission: string) => boolean;
  login: (email: string, password: string) => Promise<Me>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthState | null>(null);
export const ME_KEY = ['auth', 'me'] as const;

/**
 * Forget everything cached for the previous user, but keep the session query itself:
 * removing it would detach the mounted observer from the data set right after.
 */
function dropCachedData(queryClient: QueryClient) {
  queryClient.removeQueries({ predicate: (query) => query.queryKey[0] !== ME_KEY[0] });
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const me = useQuery({
    queryKey: ME_KEY,
    queryFn: async () => {
      try {
        return await api<Me>('/auth/me');
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) return null;
        throw error;
      }
    },
    staleTime: 60_000,
    retry: false,
  });

  useEffect(() => {
    setUnauthorizedHandler(() => {
      queryClient.setQueryData(ME_KEY, null);
    });
  }, [queryClient]);

  const login = useCallback(
    async (email: string, password: string) => {
      const user = await api<Me>('/auth/login', { method: 'POST', body: { email, password } });
      dropCachedData(queryClient);
      queryClient.setQueryData(ME_KEY, user);
      return user;
    },
    [queryClient],
  );

  const logout = useCallback(async () => {
    // If this fails the session is still open on the server, and saying otherwise would be wrong.
    await api('/auth/logout', { method: 'POST' });
    dropCachedData(queryClient);
    queryClient.setQueryData(ME_KEY, null);
  }, [queryClient]);

  const value = useMemo<AuthState>(() => {
    const user = me.data ?? null;
    return {
      user,
      loading: me.isPending || (me.isFetching && me.isLoadingError),
      error: me.isLoadingError ? me.error : null,
      retry: () => void me.refetch(),
      can: (permission) => !!user?.permissions.includes(permission),
      login,
      logout,
    };
  }, [me, login, logout]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}
