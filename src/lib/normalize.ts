export function normalizeStudentNumber(raw: string | null | undefined): string {
  return (raw ?? '').trim().toUpperCase();
}

export function normalizeNameKey(raw: string): string {
  return raw.trim().toLowerCase().replace(/\s+/g, ' ');
}

export function normalizeRsvp(raw: string | null | undefined): {
  value: 'Yes' | 'No' | 'No reply' | 'Other';
  original: string;
} {
  const original = (raw ?? '').trim();
  if (!original) {
    return { value: 'No reply', original: '' };
  }
  const lower = original.toLowerCase();
  if (
    lower === 'yes' ||
    lower === 'y' ||
    lower === 'yes, i confirm my attendance.' ||
    lower === 'yes, i confirm my attendance' ||
    lower.startsWith('yes,') ||
    lower.startsWith('yes ')
  ) {
    return { value: 'Yes', original };
  }
  if (lower === 'no' || lower === 'n' || lower.startsWith('no')) {
    return { value: 'No', original };
  }
  return { value: 'Other', original };
}

export function normalizeFoodCategory(raw: string | null | undefined): string {
  const val = (raw ?? '').trim();
  if (!val) return 'Unspecified';
  const lower = val.toLowerCase();
  if (lower === 'veg' || lower === 'vegetarian' || lower === 'veggie') {
    return 'Vegetarian';
  }
  if (
    lower === 'non-veg' ||
    lower === 'non veg' ||
    lower === 'nonveg' ||
    lower === 'non-vegetarian' ||
    lower === 'non vegetarian' ||
    lower === 'chicken' ||
    lower === 'meat'
  ) {
    return 'Non-Vegetarian';
  }
  if (lower === 'vegan') return 'Vegan';
  if (lower === 'halal') return 'Halal';
  return 'Other';
}

export function normalizeGenderCategory(raw: string | null | undefined): string {
  const val = (raw ?? '').trim();
  if (!val) return 'Unspecified';
  const lower = val.toLowerCase();
  if (lower === 'male' || lower === 'm' || lower === 'man') return 'Male';
  if (lower === 'female' || lower === 'f' || lower === 'woman') return 'Female';
  if (lower === 'non-binary' || lower === 'nonbinary' || lower === 'non binary') {
    return 'Non-binary';
  }
  if (lower.includes('prefer not')) return 'Prefer not to say';
  return 'Other';
}

export function isTruthyAttendance(raw: string | null | undefined): boolean {
  const lower = (raw ?? '').trim().toLowerCase();
  return (
    lower === 'yes' ||
    lower === 'y' ||
    lower === 'present' ||
    lower === 'true' ||
    lower === '1' ||
    lower === 'checked in'
  );
}

/**
 * Formula injection neutralisation: prefix cells starting with =, +, -, or @ with a single quote.
 */
export function neutralizeExportCell(value: unknown): string {
  const str = String(value ?? '');
  if (!str) return '';
  if (/^[\t\r\n]*[=+\-@]/.test(str)) {
    return `'${str}`;
  }
  return str;
}
