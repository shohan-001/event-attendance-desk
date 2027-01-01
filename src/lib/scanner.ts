import { normalizeStudentNumber } from './normalize';
import type { AttendeeRecord } from '../types/models';

const JSON_ID_KEYS = [
  'studentNumber',
  'student_number',
  'studentId',
  'student_id',
  'regNo',
  'reg_no',
  'indexNo',
  'index_no',
  'id',
];

const URL_ID_PARAMS = [
  'studentNumber',
  'student_number',
  'studentId',
  'student_id',
  'student',
  'regNo',
  'index',
  'id',
];

const LABEL_PREFIX_RE =
  /^(?:student\s*(?:id|no\.?|number)|reg\.?\s*no\.?|index\s*(?:no\.?|number)|id)\s*[:#-]\s*/i;

/**
 * Extracts the most likely student identifier from a scanned QR code or 1D barcode.
 * Handles plain IDs ("CS2024001", "PS/2023/117"), labeled strings ("ID: CS2024001"),
 * JSON objects ({"studentNumber":"CS2024001"}), and URLs with student query params.
 */
export function extractScanCandidate(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';

  // 1. JSON payload
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      const parsed = JSON.parse(trimmed) as Record<string, unknown>;
      if (parsed && typeof parsed === 'object') {
        for (const key of JSON_ID_KEYS) {
          const val = parsed[key];
          if (typeof val === 'string' && val.trim()) {
            return val.trim();
          }
          if (typeof val === 'number') {
            return String(val);
          }
        }
      }
    } catch {
      // Fall through to plain text handling
    }
  }

  // 2. URL payload
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const url = new URL(trimmed);
      for (const param of URL_ID_PARAMS) {
        const val = url.searchParams.get(param);
        if (val && val.trim()) {
          return val.trim();
        }
      }
      const segments = url.pathname
        .split('/')
        .map((s) => decodeURIComponent(s).trim())
        .filter(Boolean);
      const last = segments[segments.length - 1];
      if (last && /\d/.test(last)) {
        return last;
      }
    } catch {
      // Fall through
    }
  }

  // 3. Multi-line or labeled text (e.g. "Student ID: PS/2023/117\nName: Asha")
  const lines = trimmed
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  for (const line of lines) {
    if (LABEL_PREFIX_RE.test(line)) {
      const stripped = line.replace(LABEL_PREFIX_RE, '').trim();
      if (stripped) return stripped;
    }
  }

  // 4. Plain single-token or raw string
  return lines[0] ?? trimmed;
}

export interface ScanMatchResult {
  raw: string;
  candidate: string;
  normalized: string;
  match: AttendeeRecord | null;
  ambiguous: boolean;
}

/**
 * Matches a scanned QR/barcode string against the loaded attendee list.
 * Priority:
 *  1. Exact normalized studentNumber match (case-insensitive, trimmed).
 *  2. Exact alphanumeric-only match (handles barcodes that strip "/" or "-").
 *  3. Unique substring match on studentNumber (when candidate >= 4 chars).
 */
export function findAttendeeByScan(
  attendees: AttendeeRecord[],
  raw: string
): ScanMatchResult {
  const candidate = extractScanCandidate(raw);
  const normalized = normalizeStudentNumber(candidate);

  if (!normalized) {
    return { raw, candidate, normalized, match: null, ambiguous: false };
  }

  // 1. Exact normalized match
  const exact = attendees.find(
    (a) => normalizeStudentNumber(a.studentNumber) === normalized
  );
  if (exact) {
    return { raw, candidate, normalized, match: exact, ambiguous: false };
  }

  // 2. Alphanumeric-only match (e.g. barcode "PS2023117" matches "PS/2023/117")
  const compact = normalized.replace(/[^A-Z0-9]/g, '');
  if (compact.length >= 4) {
    const compactMatches = attendees.filter(
      (a) => normalizeStudentNumber(a.studentNumber).replace(/[^A-Z0-9]/g, '') === compact
    );
    if (compactMatches.length === 1) {
      return {
        raw,
        candidate,
        normalized,
        match: compactMatches[0],
        ambiguous: false,
      };
    }
    if (compactMatches.length > 1) {
      return { raw, candidate, normalized, match: null, ambiguous: true };
    }
  }

  // 3. Unique partial match (e.g. short suffix or full string containing ID)
  if (normalized.length >= 4) {
    const partialMatches = attendees.filter((a) => {
      const id = normalizeStudentNumber(a.studentNumber);
      return id.includes(normalized) || normalized.includes(id);
    });
    if (partialMatches.length === 1) {
      return {
        raw,
        candidate,
        normalized,
        match: partialMatches[0],
        ambiguous: false,
      };
    }
    if (partialMatches.length > 1) {
      return { raw, candidate, normalized, match: null, ambiguous: true };
    }
  }

  return { raw, candidate, normalized, match: null, ambiguous: false };
}
