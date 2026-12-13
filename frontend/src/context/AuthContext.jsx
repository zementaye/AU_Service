import { createContext, useContext, useEffect, useState, useCallback } from "react";
import { api, setAuthToken, setUnauthorizedHandler } from "../lib/api";

const AuthContext = createContext(null);

const STORAGE_KEY = "au_service_auth";
export const SESSION_EXPIRED_KEY = "au_session_expired";

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [token, setToken] = useState(null);
  const [ready, setReady] = useState(false);

  const logout = useCallback(() => {
    setUser(null);
    setToken(null);
    setAuthToken(null);
    localStorage.removeItem(STORAGE_KEY);
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      // Remember why, so the login page can say "your session ended".
      sessionStorage.setItem(SESSION_EXPIRED_KEY, "1");
      logout();
    });
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored) {
      try {
        const parsed = JSON.parse(stored);
        setAuthToken(parsed.token);
        setToken(parsed.token);
        setUser(parsed.user);
        // The stored user can be stale (role changed, account deactivated).
        // Re-read it from the server; a TOKEN_INVALID response logs us out.
        api
          .me()
          .then((fresh) => {
            setUser(fresh);
            localStorage.setItem(STORAGE_KEY, JSON.stringify({ token: parsed.token, user: fresh }));
          })
          .catch(() => {
            // network error: keep the cached user rather than signing out
          });
      } catch {
        localStorage.removeItem(STORAGE_KEY);
      }
    }
    setReady(true);
  }, [logout]);

  const login = useCallback(async (email, password) => {
    const { token: newToken, user: newUser } = await api.login(email, password);
    setAuthToken(newToken);
    setToken(newToken);
    setUser(newUser);
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ token: newToken, user: newUser }));
    return newUser;
  }, []);

  return (
    <AuthContext.Provider value={{ user, token, ready, login, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
