import { createContext, useContext, useEffect, useState, useCallback } from 'react';

const TOKEN_STORAGE_KEY = 'krikbuzz_auth_token';

/**
 * Token storage strategy:
 * The required API contract returns `{ token, user }` and expects
 * `Authorization: Bearer <token>` headers. Storing the JWT in localStorage
 * enables session restoration across reloads on the same origin.
 *
 * Mitigations:
 * - Plaintext passwords are NEVER stored.
 * - React escapes rendered output by default (no dangerouslySetInnerHTML).
 * - Only the token string is persisted; trusted user data and role are fetched
 *   from GET /api/auth/me on load.
 * - Invalid/expired tokens are cleared immediately on HTTP 401.
 */
const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [token, setToken] = useState(() => {
    try {
      return window.localStorage.getItem(TOKEN_STORAGE_KEY);
    } catch {
      return null;
    }
  });
  const [user, setUser] = useState(null);
  const [isRestoring, setIsRestoring] = useState(Boolean(token));

  const persistToken = useCallback((nextToken) => {
    setToken(nextToken);
    try {
      if (nextToken) {
        window.localStorage.setItem(TOKEN_STORAGE_KEY, nextToken);
      } else {
        window.localStorage.removeItem(TOKEN_STORAGE_KEY);
      }
    } catch {
      // Ignore storage access errors (e.g., restricted private mode).
    }
  }, []);

  const logout = useCallback(() => {
    persistToken(null);
    setUser(null);
  }, [persistToken]);

  const apiFetch = useCallback(
    async (path, options = {}) => {
      const headers = new Headers(options.headers || {});
      if (options.body && !headers.has('Content-Type')) {
        headers.set('Content-Type', 'application/json');
      }
      if (!headers.has('Accept')) {
        headers.set('Accept', 'application/json');
      }
      if (token) {
        headers.set('Authorization', `Bearer ${token}`);
      }
      return fetch(path, { ...options, headers });
    },
    [token]
  );

  // Restore session from stored bearer token using the server-verified /api/auth/me endpoint.
  useEffect(() => {
    let active = true;

    async function restoreSession() {
      if (!token) {
        setUser(null);
        setIsRestoring(false);
        return;
      }

      setIsRestoring(true);
      try {
        const res = await fetch('/api/auth/me', {
          headers: {
            Accept: 'application/json',
            Authorization: `Bearer ${token}`,
          },
        });
        if (!res.ok) {
          throw new Error('Session expired');
        }
        const data = await res.json();
        if (active && data?.user) {
          setUser(data.user);
        }
      } catch {
        if (active) {
          persistToken(null);
          setUser(null);
        }
      } finally {
        if (active) {
          setIsRestoring(false);
        }
      }
    }

    restoreSession();
    return () => {
      active = false;
    };
  }, [token, persistToken]);

  const login = useCallback(
    async ({ email, password }) => {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Unable to sign in');
      }
      persistToken(data.token);
      setUser(data.user);
      return data.user;
    },
    [persistToken]
  );

  const signup = useCallback(
    async ({ name, email, password }) => {
      const res = await fetch('/api/auth/signup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ name, email, password }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Unable to create account');
      }
      persistToken(data.token);
      setUser(data.user);
      return data.user;
    },
    [persistToken]
  );

  return (
    <AuthContext.Provider
      value={{
        user,
        token,
        isAuthenticated: Boolean(user && token),
        isRestoring,
        login,
        signup,
        logout,
        apiFetch,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside an AuthProvider');
  }
  return ctx;
}
