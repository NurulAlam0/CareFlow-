const API_BASE = '/api/v1';
let accessToken: string | null = null;
let refreshPromise: Promise<string | null> | null = null;
// One shared "first restore of this page load" promise. Page components mount
// (and fire their effects) before AuthProvider finishes restoring the session,
// so the first tokenless request waits here instead of racing ahead with no
// Authorization header — which produced console 401s on every authenticated
// page load even though a valid refresh cookie existed.
let sessionBootstrap: Promise<string | null> | null = null;

export type ApiEnvelope<T> = { success: true; data: T; meta?: { requestId?: string } };
export type ApiErrorShape = { success: false; error: { code: string; message: string; fieldErrors?: Record<string, string[]> | null } };

export class ApiError extends Error {
  code: string;
  status: number;
  fieldErrors?: Record<string, string[]> | null;
  constructor(message: string, code: string, status: number, fieldErrors?: Record<string, string[]> | null) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
    this.fieldErrors = fieldErrors;
  }
}

export function setAccessToken(token: string | null) {
  accessToken = token;
}

export function getAccessToken() {
  return accessToken;
}

async function refreshToken(): Promise<string | null> {
  if (refreshPromise) return refreshPromise;
  refreshPromise = (async () => {
    try {
      const response = await fetch(`${API_BASE}/auth/refresh`, { method: 'POST', credentials: 'include' });
      if (!response.ok) return null;
      const payload = await response.json() as ApiEnvelope<{ accessToken: string }>;
      accessToken = payload.data.accessToken;
      return accessToken;
    } catch {
      return null;
    } finally {
      refreshPromise = null;
    }
  })();
  return refreshPromise;
}

export async function restoreSession() {
  return refreshToken();
}

export async function apiRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const run = async () => {
    const headers = new Headers(init.headers);
    if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
    if (accessToken) headers.set('Authorization', `Bearer ${accessToken}`);
    return fetch(`${API_BASE}${path}`, { ...init, headers, credentials: 'include' });
  };

  // Auth endpoints (login/register/logout/refresh/me) don't need a restored
  // session — never make them wait on the bootstrap refresh.
  if (!accessToken && !path.startsWith('/auth/')) {
    sessionBootstrap ??= refreshToken();
    await sessionBootstrap;
  }

  let response = await run();
  if (response.status === 401 && !path.startsWith('/auth/refresh') && !path.startsWith('/auth/login')) {
    const refreshed = await refreshToken();
    if (refreshed) response = await run();
    else accessToken = null;
  }

  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const error = payload as ApiErrorShape | null;
    throw new ApiError(error?.error?.message || 'Request failed. Please try again.', error?.error?.code || 'REQUEST_FAILED', response.status, error?.error?.fieldErrors);
  }
  return (payload as ApiEnvelope<T>).data;
}
