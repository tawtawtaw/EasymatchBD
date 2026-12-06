import type { Request } from 'express';

const COUNTRY_HEADERS = [
  'cf-ipcountry',
  'cloudfront-viewer-country',
  'x-vercel-ip-country',
  'x-country-code',
  'x-appengine-country',
] as const;

/**
 * Best-effort country from CDN / edge headers (Cloudflare, CloudFront, Vercel).
 * Returns ISO 3166-1 alpha-2 upper case, or null when unknown.
 */
export function requestCountryCode(req: Request): string | null {
  for (const header of COUNTRY_HEADERS) {
    const raw = req.headers[header];
    const value = Array.isArray(raw) ? raw[0] : raw;
    if (typeof value !== 'string') continue;
    const code = value.trim().toUpperCase();
    if (/^[A-Z]{2}$/.test(code) && code !== 'XX' && code !== 'T1') {
      return code;
    }
  }
  return null;
}

export function isBangladeshRequest(req: Request): boolean {
  return requestCountryCode(req) === 'BD';
}

/**
 * New email registration must look non-BD.
 * Unknown country fails closed unless `allowUnknownCountry` is true (local/ngrok).
 */
export function isEmailRegistrationCountryAllowed(
  req: Request | undefined,
  options?: { allowUnknownCountry?: boolean },
): boolean {
  if (!req) return Boolean(options?.allowUnknownCountry);
  const country = requestCountryCode(req);
  if (country === 'BD') return false;
  if (!country) return Boolean(options?.allowUnknownCountry);
  return true;
}
