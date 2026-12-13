const API_BASE_URL = import.meta.env.VITE_API_BASE_URL ||
  (import.meta.env.PROD ? '/api' : 'http://localhost:8000/api');

export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public code?: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

let tokenGetter: (() => Promise<string | null>) | null = null;

export function setApiAuthTokenGetter(getter: (() => Promise<string | null>) | null) {
  tokenGetter = getter;
}

export interface ApiRequestOptions extends RequestInit {
  silent?: boolean;
}

export async function apiRequest<T>(
  path: string,
  options: ApiRequestOptions = {},
): Promise<T> {
  const response = await apiFetch(path, options);
  return response.status === 204 ? undefined as T : await response.json().catch(() => null) as T;
}

export async function apiFetch(path: string, options: ApiRequestOptions = {}): Promise<Response> {
  const { silent, ...fetchOptions } = options;
  const headers = new Headers(fetchOptions.headers);
  const isFormData = typeof FormData !== 'undefined' && fetchOptions.body instanceof FormData;
  if (fetchOptions.body && !isFormData && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  // Attach Clerk JWT Bearer token if available
  if (tokenGetter && !headers.has('Authorization')) {
    try {
      const token = await tokenGetter();
      if (token) {
        headers.set('Authorization', `Bearer ${token}`);
      }
    } catch {
      // Ignore token fetch errors and proceed with cookies/guest
    }
  }

  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      ...fetchOptions,
      headers,
      credentials: 'include',
    });
  } catch (error) {
    if (fetchOptions.signal?.aborted) throw error;
    // Only dispatch network error banner event for non-silent, active user requests
    // Routine background checks (e.g. /auth/me opportunistic probing) will not trigger the global alarm
    if (typeof window !== 'undefined' && !silent && path !== '/auth/me') {
      const errorDetail = { path, timestamp: Date.now() };
      window.dispatchEvent(new CustomEvent('Codewise:network-error', { detail: errorDetail }));
    }
    throw new ApiError(
      'Cannot connect to Codewise server. Check your connection and ensure the backend is running.',
      0,
      'NETWORK_ERROR',
    );
  }

  // Clear network error indicator when server responds
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('Codewise:network-recovered'));
  }

  if (!response.ok) {
    const body = await response.json().catch(() => null) as {
      error?: string | { message?: string; code?: string };
      text?: string;
    } | null;
    const errorObj = typeof body?.error === 'object' && body.error !== null ? body.error : undefined;
    const errorMsg = typeof body?.error === 'string' ? body.error : errorObj?.message;

    // Trigger session expired event ONLY on genuine session expiration for active authenticated sessions.
    // Routine probes (/auth/me, /editorial, /health) and background silent requests must never trigger the alarm.
    const isProbeOrPublic =
      path === '/auth/me' ||
      path.includes('/login') ||
      path.includes('/register') ||
      path.includes('/editorial') ||
      path.includes('/health') ||
      silent;

    if (response.status === 401 && !isProbeOrPublic && errorObj?.code === 'SESSION_EXPIRED') {
      if (typeof window !== 'undefined') {
        const expiredDetail = {
          path,
          code: 'SESSION_EXPIRED',
          message: errorObj?.message || 'Your session has expired. Please sign in again to continue.',
        };
        window.dispatchEvent(new CustomEvent('Codewise:session-expired', { detail: expiredDetail }));
      }
    }

    throw new ApiError(
      errorMsg ?? body?.text ?? 'Something went wrong. Please try again.',
      response.status,
      errorObj?.code,
    );
  }

  return response;
}
