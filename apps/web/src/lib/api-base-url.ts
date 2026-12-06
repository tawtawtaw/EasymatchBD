import { EASYMATCH_API_URL } from "@easymatch/shared";

function normalizeBaseUrl(url: string): string {
  return url.replace(/\/$/, "");
}

/**
 * Browser calls should use same-origin `/api/v1` (Next rewrites to the real API).
 * That avoids cross-origin CORS/preflight flakiness on mobile/cellular networks,
 * where login can succeed then a later admin fetch fails with "Failed to fetch".
 *
 * Server-side / SSR still uses `NEXT_PUBLIC_API_URL` (or the local default).
 * Optional override: `window.__EASYMATCH_API_BASE_URL__`.
 */
export function getApiBaseUrl(): string {
  if (typeof window !== "undefined") {
    const injected = (
      window as Window & { __EASYMATCH_API_BASE_URL__?: string }
    ).__EASYMATCH_API_BASE_URL__?.trim();
    if (injected) {
      return normalizeBaseUrl(injected);
    }
    return "/api/v1";
  }

  const configured = process.env.NEXT_PUBLIC_API_URL?.trim();
  if (configured) {
    return normalizeBaseUrl(configured);
  }

  return EASYMATCH_API_URL;
}
