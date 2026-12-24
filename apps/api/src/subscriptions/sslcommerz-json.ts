import { Prisma } from '@prisma/client';

/**
 * sslcommerz-lts often returns Error-like objects (with `constructor`) on
 * network failures. Prisma Json columns reject those — sanitize first.
 */
export function sslCommerzJson(
  value: unknown,
): Prisma.InputJsonValue | typeof Prisma.JsonNull {
  if (value == null) return Prisma.JsonNull;
  try {
    return JSON.parse(
      JSON.stringify(value, (_key, entry) => {
        if (typeof entry === 'function' || typeof entry === 'symbol') {
          return undefined;
        }
        if (entry instanceof Error) {
          return {
            name: entry.name,
            message: entry.message,
            ...(typeof (entry as NodeJS.ErrnoException).code === 'string'
              ? { code: (entry as NodeJS.ErrnoException).code }
              : {}),
          };
        }
        return entry;
      }),
    ) as Prisma.InputJsonValue;
  } catch {
    return { message: String(value) };
  }
}

const SSLCOMMERZ_EMAIL_MAX = 50;
const SSLCOMMERZ_TEXT_MAX = 50;

/** SSLCommerz rejects customer emails longer than 50 characters with a generic server error. */
export function sslCommerzCustomerEmail(
  userId: string,
  email?: string | null,
): string {
  const trimmed = email?.trim() ?? '';
  if (trimmed.includes('@') && trimmed.length <= SSLCOMMERZ_EMAIL_MAX) {
    return trimmed;
  }
  const token =
    userId.replace(/[^a-zA-Z0-9]/g, '').slice(-16) || 'member';
  return `${token}@easymatchbd.com`;
}

export function sslCommerzText(
  value: string | null | undefined,
  fallback: string,
  max = SSLCOMMERZ_TEXT_MAX,
): string {
  const trimmed = value?.trim() || fallback;
  return trimmed.length <= max ? trimmed : trimmed.slice(0, max);
}

export function sslCommerzFailureMessage(error: unknown): string {
  if (error && typeof error === 'object') {
    const record = error as {
      message?: unknown;
      failedreason?: unknown;
      code?: unknown;
    };
    const reason =
      (typeof record.failedreason === 'string' && record.failedreason) ||
      (typeof record.message === 'string' && record.message) ||
      null;
    if (reason) {
      if (/ETIMEDOUT|ECONNREFUSED|ENOTFOUND|network/i.test(reason)) {
        return `Could not reach SSLCommerz (${reason}). Check network access to sandbox.sslcommerz.com or try again.`;
      }
      return reason;
    }
  }
  if (error instanceof Error && error.message) {
    return error.message;
  }
  return 'Could not start SSLCommerz checkout.';
}
