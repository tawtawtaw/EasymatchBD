const BD_MOBILE_REGEX = /^(?:\+?880|0)1[3-9]\d{8}$/;
/** E.164: + then 8–15 digits total after the plus (ITU-T E.164). */
const E164_REGEX = /^\+[1-9]\d{7,14}$/;

export function isValidBangladeshPhone(phone: string): boolean {
  const normalized = phone.replace(/[\s-]/g, '');
  return BD_MOBILE_REGEX.test(normalized);
}

/** Normalize to E.164 format: +8801XXXXXXXXX */
export function normalizeBangladeshPhone(phone: string): string {
  const digits = phone.replace(/\D/g, '');

  if (digits.startsWith('880') && digits.length === 13) {
    return `+${digits}`;
  }

  if (digits.startsWith('01') && digits.length === 11) {
    return `+88${digits}`;
  }

  if (digits.startsWith('1') && digits.length === 10) {
    return `+880${digits}`;
  }

  throw new Error('Invalid Bangladesh mobile number');
}

export function isBangladeshE164(phone: string): boolean {
  const normalized = phone.replace(/[\s-]/g, '');
  return (
    normalized.startsWith('+880') ||
    normalized.startsWith('880') ||
    isValidBangladeshPhone(normalized)
  );
}

/**
 * Foreign (non-Bangladesh) mobile in E.164. Rejects +880 and local BD formats.
 * Accepts numbers already starting with +, or bare digits (prefixed with +).
 */
export function normalizeForeignMobile(phone: string): string {
  const trimmed = phone.trim();
  if (!trimmed) {
    throw new Error('Enter a mobile number');
  }

  const hasPlus = trimmed.startsWith('+');
  const digits = trimmed.replace(/\D/g, '');
  if (!digits) {
    throw new Error('Enter a valid international mobile number');
  }

  const e164 = hasPlus || digits.length > 10 ? `+${digits}` : `+${digits}`;

  if (!E164_REGEX.test(e164)) {
    throw new Error(
      'Enter a valid international mobile number with country code (e.g. +1…, +44…)',
    );
  }

  if (isBangladeshE164(e164)) {
    throw new Error(
      'Bangladesh numbers must use Bangladesh mobile sign-in, not email',
    );
  }

  return e164;
}

export function isValidForeignMobile(phone: string): boolean {
  try {
    normalizeForeignMobile(phone);
    return true;
  } catch {
    return false;
  }
}

/**
 * Contact mobile for email/abroad members: foreign E.164, or Bangladesh +880
 * when they return home. Login remains email either way.
 */
export function normalizeMemberContactMobile(phone: string): {
  phone: string;
  kind: 'bangladesh' | 'foreign';
} {
  const trimmed = phone.trim();
  if (!trimmed) {
    throw new Error('Enter a mobile number');
  }

  const compact = trimmed.replace(/[\s-]/g, '');
  if (isValidBangladeshPhone(compact) || isBangladeshE164(compact)) {
    return {
      phone: normalizeBangladeshPhone(compact),
      kind: 'bangladesh',
    };
  }

  return {
    phone: normalizeForeignMobile(trimmed),
    kind: 'foreign',
  };
}
