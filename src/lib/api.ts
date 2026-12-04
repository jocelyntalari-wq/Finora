
import { supabase } from './supabase';

const TOKEN_KEY = 'finora_auth_token';

export function getToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setToken(token: string | null): void {
  if (token) {
    localStorage.setItem(TOKEN_KEY, token);
  } else {
    localStorage.removeItem(TOKEN_KEY);
  }
}

async function apiFetch(
  path: string,
  options: RequestInit = {}
): Promise<Response> {
  const { data } = await supabase.auth.getSession();

  const sessionToken = data.session?.access_token;
  const token = sessionToken || getToken();

  const headers = new Headers(options.headers);

  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  if (
    !(options.body instanceof FormData) &&
    !headers.has('Content-Type')
  ) {
    headers.set('Content-Type', 'application/json');
  }

  return fetch(`/api${path}`, {
    ...options,
    headers,
  });
}

export async function downloadDocument(id: string, fileName: string): Promise<void> {
  const response = await apiFetch(`/documents/${encodeURIComponent(id)}/download`);
  if (!response.ok) {
    throw new Error(response.status === 404 ? 'Document not found.' : 'Document download failed.');
  }
  const url = URL.createObjectURL(await response.blob());
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function apiRequest<T = unknown>(path: string, options: RequestInit = {}): Promise<T> {
  const res = await apiFetch(path, options);
  const contentType =
    res.headers.get('content-type') || '';

  const result = contentType.includes('application/json')
    ? await res.json()
    : await res.text();

  if (!res.ok) {
    const message =
      typeof result === 'object' &&
        result &&
        'error' in result
        ? String(result.error)
        : 'Request failed. Please try again.';

    throw new Error(`${res.status}: ${message}`);
  }

  return result as T;
}
