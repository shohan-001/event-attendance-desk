import Papa from 'papaparse';
import * as XLSX from 'xlsx';
import type { AttendeeContactRecord, AttendeeRecord } from '../types/models';

export interface ColumnMapping {
  fullName: string;
  studentNumber: string;
  email: string;
  phone: string;
  gender: string;
  rsvp: string;
  foodPreference: string;
  attendance: string;
}

export interface ParsedSheet {
  headers: string[];
  rows: Record<string, string>[];
}

export interface ParsedWorkbook {
  sheetNames: string[];
  getSheet: (sheetName: string) => ParsedSheet;
}

export interface MappedRow {
  rowIndex: number;
  studentNumber: string;
  generatedId: boolean;
  name: string;
  email: string;
  phone: string;
  gender: string;
  rsvp: 'Yes' | 'No' | 'No reply' | 'Other';
  rsvpOriginal: string;
  foodPreference: string;
  importedPresent: boolean;
  originalRow: Record<string, string>;
}

export interface DuplicateGroup {
  key: string;
  reason: 'studentNumber' | 'name';
  rows: MappedRow[];
}

export type DuplicateResolution = 'keep_first' | 'keep_last' | 'merge' | 'keep_all';

export interface PreparedImport {
  validRows: MappedRow[];
  duplicates: DuplicateGroup[];
  skippedTotalRows: number;
  skippedBlankRows: number;
}

export function normalizeStudentNumber(raw: string | null | undefined): string {
  return (raw ?? '').trim().toUpperCase();
}

export function normalizeNameKey(raw: string): string {
  return raw.trim().toLowerCase().replace(/\s+/g, ' ');
}

function stableHash(input: string): string {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).toUpperCase().padStart(8, '0');
}

export function generateStudentId(name: string, discriminator = ''): string {
  const base = normalizeNameKey(name) + (discriminator ? `|${discriminator}` : '');
  return `GEN-${stableHash(base)}`;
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
 * Deduplicates blank/duplicate header names cleanly.
 */
function sanitizeHeaders(rawHeaders: string[]): string[] {
  const seen = new Map<string, number>();
  return rawHeaders.map((h, idx) => {
    const base = (h ?? '').trim() || `Column ${idx + 1}`;
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    return count === 0 ? base : `${base} (${count + 1})`;
  });
}

function matrixToParsedSheet(matrix: unknown[][]): ParsedSheet {
  // Find first non-empty row as header
  const headerIdx = matrix.findIndex(
    (row) => Array.isArray(row) && row.some((cell) => String(cell ?? '').trim() !== '')
  );
  if (headerIdx === -1) {
    return { headers: [], rows: [] };
  }

  const rawHeaderRow = matrix[headerIdx].map((cell) => String(cell ?? ''));
  const headers = sanitizeHeaders(rawHeaderRow);
  const rows: Record<string, string>[] = [];

  for (let r = headerIdx + 1; r < matrix.length; r += 1) {
    const rawRow = matrix[r];
    if (!Array.isArray(rawRow)) continue;
    const obj: Record<string, string> = {};
    let hasValue = false;
    for (let c = 0; c < headers.length; c += 1) {
      const value = String(rawRow[c] ?? '').trim();
      if (value !== '') hasValue = true;
      obj[headers[c]] = value;
    }
    if (hasValue) {
      rows.push(obj);
    }
  }

  return { headers, rows };
}

export function parseCsvText(csvText: string): ParsedSheet {
  const parsed = Papa.parse<string[]>(csvText, {
    skipEmptyLines: true,
  });
  return matrixToParsedSheet(parsed.data ?? []);
}

export async function parseXlsxFile(file: File): Promise<ParsedWorkbook> {
  const buffer = await file.arrayBuffer();
  const workbook = XLSX.read(buffer, { type: 'array', cellDates: false });
  return {
    sheetNames: workbook.SheetNames,
    getSheet(sheetName: string): ParsedSheet {
      const sheet = workbook.Sheets[sheetName];
      if (!sheet) return { headers: [], rows: [] };
      const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
        header: 1,
        defval: '',
        raw: false,
      });
      return matrixToParsedSheet(matrix);
    },
  };
}

export function parseGoogleSheetsUrl(
  urlInput: string
): { csvUrl: string; sheetId: string; gid: string | null } | null {
  const trimmed = urlInput.trim();
  const idMatch = trimmed.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
  if (!idMatch) return null;
  const sheetId = idMatch[1];
  const gidMatch = trimmed.match(/[?&#]gid=([0-9]+)/);
  const gid = gidMatch ? gidMatch[1] : null;
  const csvUrl = gid
    ? `https://docs.google.com/spreadsheets/d/${sheetId}/export?format=csv&gid=${gid}`
    : `https://docs.google.com/spreadsheets/d/${sheetId}/export?format=csv`;
  return { csvUrl, sheetId, gid };
}

export async function fetchGoogleSheetAsCsv(urlInput: string): Promise<ParsedSheet> {
  const parsed = parseGoogleSheetsUrl(urlInput);
  if (!parsed) {
    throw new Error('Not a valid Google Sheets link.');
  }

  let response: Response;
  try {
    response = await fetch(parsed.csvUrl, { cache: 'no-store' });
  } catch {
    throw new Error(
      'Could not fetch sheet (network or sharing restriction). Download as CSV/XLSX and upload instead.'
    );
  }

  if (!response.ok) {
    throw new Error(
      `Sheet fetch failed (HTTP ${response.status}). Make sure it is shared as "Anyone with the link" or upload a file instead.`
    );
  }

  const text = await response.text();
  if (text.trim().startsWith('<!DOCTYPE html') || text.trim().startsWith('<html')) {
    throw new Error(
      'Google Sheets returned a sign-in page instead of CSV. Upload a downloaded CSV/XLSX file instead.'
    );
  }

  const sheet = parseCsvText(text);
  if (sheet.headers.length === 0) {
    throw new Error('The sheet appears to be empty.');
  }
  return sheet;
}

export function autoDetectColumns(sheet: ParsedSheet): ColumnMapping {
  const { headers, rows } = sheet;
  const used = new Set<string>();

  const findHeader = (patterns: RegExp[]): string => {
    for (const pattern of patterns) {
      const match = headers.find((h) => !used.has(h) && pattern.test(h.trim().toLowerCase()));
      if (match) {
        used.add(match);
        return match;
      }
    }
    return '';
  };

  const fullName = findHeader([
    /^full\s*name$/,
    /^student\s*name$/,
    /^attendee\s*name$/,
    /^participant\s*name$/,
    /^name$/,
    /full\s*name/,
    /\bname\b/,
  ]);

  const studentNumber = findHeader([
    /^student\s*(number|no\.?|id)$/,
    /^reg(istration)?\s*(number|no\.?|id)$/,
    /^index\s*(number|no\.?)$/,
    /^matric/,
    /student\s*(number|no|id)/,
    /\b(reg\s*no|index\s*no|student\s*id)\b/,
  ]);

  const email = findHeader([/^e-?mail(\s*address)?$/, /e-?mail/]);

  const phone = findHeader([
    /^(phone|mobile|whatsapp|contact|tel)(\s*(number|no\.?))?$/,
    /(phone|mobile|whatsapp|contact\s*no|telephone)/,
  ]);

  const gender = findHeader([/^gender$/, /^sex$/, /\bgender\b/]);

  const rsvp = findHeader([
    /^rsvp$/,
    /confirm.*attendance/,
    /will\s+you\s+attend/,
    /\brsvp\b/,
    /attending/,
    /confirmation/,
  ]);

  const foodPreference = findHeader([
    /^food\s*preference$/,
    /^diet(ary)?(\s*preference)?$/,
    /^meal(\s*preference)?$/,
    /(food|diet|meal|veg)/,
  ]);

  let attendance = findHeader([
    /^attendance$/,
    /^present$/,
    /^checked\s*in$/,
    /\battendance\b/,
  ]);

  // Fallback for vague attendance headers like "Column 2" containing mostly "yes" values
  if (!attendance && rows.length > 0) {
    for (const header of headers) {
      if (used.has(header)) continue;
      const nonEmpty = rows
        .map((r) => (r[header] ?? '').trim().toLowerCase())
        .filter((v) => v !== '');
      if (nonEmpty.length === 0) continue;
      const yesLikeCount = nonEmpty.filter(
        (v) => v === 'yes' || v === 'y' || v === 'present' || v === 'no' || v === 'n'
      ).length;
      if (yesLikeCount / nonEmpty.length >= 0.7 && nonEmpty.some((v) => v === 'yes' || v === 'y' || v === 'present')) {
        attendance = header;
        used.add(header);
        break;
      }
    }
  }

  return {
    fullName,
    studentNumber,
    email,
    phone,
    gender,
    rsvp,
    foodPreference,
    attendance,
  };
}

function isStrayTotalRow(
  row: Record<string, string>,
  mapping: ColumnMapping
): boolean {
  const values = Object.values(row)
    .map((v) => v.trim())
    .filter(Boolean);
  if (values.length === 0) return false;

  const first = values[0].toLowerCase();
  if (
    first === 'total' ||
    first.startsWith('total:') ||
    first.startsWith('total ') ||
    first === 'grand total' ||
    first === 'sum' ||
    first === 'count' ||
    first.startsWith('=sum(') ||
    first.startsWith('=count')
  ) {
    return true;
  }

  const nameVal = (row[mapping.fullName] ?? '').trim();
  if (!nameVal) {
    // If name is blank and remaining cells are numeric counts or totals
    const numericOrLabel = values.every(
      (v) =>
        /^-?\d+(\.\d+)?%?$/.test(v) ||
        /^(total|sum|count|yes|no|veg|non-veg|male|female)/i.test(v)
    );
    if (numericOrLabel) return true;
  }

  if (nameVal && /^(total|grand total|sum|count)\b/i.test(nameVal)) {
    return true;
  }

  return false;
}

export function prepareImportRows(
  sheet: ParsedSheet,
  mapping: ColumnMapping
): PreparedImport {
  const mapped: MappedRow[] = [];
  let skippedTotalRows = 0;
  let skippedBlankRows = 0;

  sheet.rows.forEach((row, index) => {
    if (isStrayTotalRow(row, mapping)) {
      skippedTotalRows += 1;
      return;
    }

    const name = (mapping.fullName ? row[mapping.fullName] : '')?.trim() ?? '';
    if (!name) {
      skippedBlankRows += 1;
      return;
    }

    const rawStudentNo = mapping.studentNumber ? row[mapping.studentNumber] : '';
    const normalizedId = normalizeStudentNumber(rawStudentNo);
    const generatedId = !normalizedId;
    const studentNumber = generatedId ? generateStudentId(name) : normalizedId;

    const rsvpParsed = normalizeRsvp(mapping.rsvp ? row[mapping.rsvp] : '');

    mapped.push({
      rowIndex: index + 2, // 1-based sheet row including header
      studentNumber,
      generatedId,
      name,
      email: (mapping.email ? row[mapping.email] : '')?.trim() ?? '',
      phone: (mapping.phone ? row[mapping.phone] : '')?.trim() ?? '',
      gender: (mapping.gender ? row[mapping.gender] : '')?.trim() ?? '',
      rsvp: rsvpParsed.value,
      rsvpOriginal: rsvpParsed.original,
      foodPreference: (mapping.foodPreference ? row[mapping.foodPreference] : '')?.trim() ?? '',
      importedPresent: isTruthyAttendance(mapping.attendance ? row[mapping.attendance] : ''),
      originalRow: { ...row },
    });
  });

  // Detect possible duplicates by studentNumber or normalized name
  const byId = new Map<string, MappedRow[]>();
  const byName = new Map<string, MappedRow[]>();

  for (const row of mapped) {
    if (!row.generatedId) {
      const list = byId.get(row.studentNumber) ?? [];
      list.push(row);
      byId.set(row.studentNumber, list);
    }
    const nameKey = normalizeNameKey(row.name);
    const nList = byName.get(nameKey) ?? [];
    nList.push(row);
    byName.set(nameKey, nList);
  }

  const duplicateRowIndices = new Set<number>();
  const duplicates: DuplicateGroup[] = [];

  for (const [id, group] of byId.entries()) {
    if (group.length > 1) {
      group.forEach((r) => duplicateRowIndices.add(r.rowIndex));
      duplicates.push({
        key: `id:${id}`,
        reason: 'studentNumber',
        rows: group,
      });
    }
  }

  for (const [nameKey, group] of byName.entries()) {
    const remaining = group.filter((r) => !duplicateRowIndices.has(r.rowIndex));
    if (remaining.length > 1) {
      remaining.forEach((r) => duplicateRowIndices.add(r.rowIndex));
      duplicates.push({
        key: `name:${nameKey}`,
        reason: 'name',
        rows: remaining,
      });
    }
  }

  const validRows = mapped.filter((r) => !duplicateRowIndices.has(r.rowIndex));

  return {
    validRows,
    duplicates,
    skippedTotalRows,
    skippedBlankRows,
  };
}

export function resolveDuplicates(
  prepared: PreparedImport,
  resolutions: Record<string, DuplicateResolution>
): MappedRow[] {
  const result: MappedRow[] = [...prepared.validRows];
  const usedIds = new Set(result.map((r) => r.studentNumber));

  for (const group of prepared.duplicates) {
    const choice = resolutions[group.key] ?? 'keep_first';
    if (choice === 'keep_first') {
      const first = group.rows[0];
      result.push(ensureUniqueId(first, usedIds));
    } else if (choice === 'keep_last') {
      const last = group.rows[group.rows.length - 1];
      result.push(ensureUniqueId(last, usedIds));
    } else if (choice === 'merge') {
      const merged = group.rows.reduce<MappedRow>((acc, curr) => ({
        ...acc,
        studentNumber: !acc.generatedId
          ? acc.studentNumber
          : !curr.generatedId
            ? curr.studentNumber
            : acc.studentNumber,
        generatedId: acc.generatedId && curr.generatedId,
        email: acc.email || curr.email,
        phone: acc.phone || curr.phone,
        gender: acc.gender || curr.gender,
        rsvp: acc.rsvp !== 'No reply' ? acc.rsvp : curr.rsvp,
        rsvpOriginal: acc.rsvpOriginal || curr.rsvpOriginal,
        foodPreference: acc.foodPreference || curr.foodPreference,
        importedPresent: acc.importedPresent || curr.importedPresent,
        originalRow: { ...curr.originalRow, ...acc.originalRow },
      }), { ...group.rows[0] });
      result.push(ensureUniqueId(merged, usedIds));
    } else {
      // keep_all: ensure distinct student numbers so DB composite key doesn't collide
      group.rows.forEach((row) => {
        result.push(ensureUniqueId(row, usedIds));
      });
    }
  }

  return result;
}

function ensureUniqueId(row: MappedRow, usedIds: Set<string>): MappedRow {
  let candidate = row.studentNumber;
  let suffix = 2;
  while (usedIds.has(candidate)) {
    candidate = `${row.studentNumber}-${suffix}`;
    suffix += 1;
  }
  usedIds.add(candidate);
  return { ...row, studentNumber: candidate };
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

export function buildExportTable(
  attendees: AttendeeRecord[],
  contactsByStudentNumber: Map<string, AttendeeContactRecord>,
  originalHeaders: string[]
): { headers: string[]; rows: string[][] } {
  const baseHeaders =
    originalHeaders.length > 0
      ? [...originalHeaders]
      : ['Full Name', 'Student Number', 'Email', 'Phone', 'Gender', 'RSVP', 'Food Preference'];

  const appendedHeaders = ['Attendance', 'Check-in Time', 'Checked In By', 'Walk-in'];
  const headers = [...baseHeaders, ...appendedHeaders];

  const sorted = [...attendees].sort((a, b) => a.name.localeCompare(b.name));

  const rows = sorted.map((att) => {
    const contact = contactsByStudentNumber.get(att.studentNumber);
    let orig: Record<string, string> = {};
    if (contact?.originalRow) {
      if (typeof contact.originalRow === 'string') {
        try {
          orig = JSON.parse(contact.originalRow) as Record<string, string>;
        } catch {
          orig = {};
        }
      } else {
        orig = contact.originalRow;
      }
    }

    const baseCells =
      originalHeaders.length > 0
        ? originalHeaders.map((h) => {
            if (orig[h] !== undefined) return neutralizeExportCell(orig[h]);
            // Fallback for walk-ins that have no original row
            const lower = h.toLowerCase();
            if (lower.includes('name')) return neutralizeExportCell(att.name);
            if (lower.includes('student') || lower.includes('reg') || lower.includes('id')) {
              return neutralizeExportCell(att.studentNumber);
            }
            if (lower.includes('food') || lower.includes('diet') || lower.includes('meal')) {
              return neutralizeExportCell(att.foodPreference ?? '');
            }
            if (lower.includes('gender')) return neutralizeExportCell(att.gender ?? '');
            if (lower.includes('rsvp')) return neutralizeExportCell(att.rsvpOriginal || att.rsvp || '');
            return '';
          })
        : [
            neutralizeExportCell(att.name),
            neutralizeExportCell(att.studentNumber),
            neutralizeExportCell(contact?.email ?? ''),
            neutralizeExportCell(contact?.phone ?? ''),
            neutralizeExportCell(att.gender ?? ''),
            neutralizeExportCell(att.rsvpOriginal || att.rsvp || ''),
            neutralizeExportCell(att.foodPreference ?? ''),
          ];

    const extraCells = [
      att.present ? 'Present' : 'Not arrived',
      neutralizeExportCell(att.checkedInAt ?? ''),
      neutralizeExportCell(att.checkedInBy ?? ''),
      att.walkIn ? 'Yes' : 'No',
    ];

    return [...baseCells, ...extraCells];
  });

  return { headers, rows };
}

export function downloadCsvExport(
  filename: string,
  headers: string[],
  rows: string[][]
): void {
  const csv = Papa.unparse({ fields: headers, data: rows });
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  triggerDownload(blob, filename.endsWith('.csv') ? filename : `${filename}.csv`);
}

export function downloadXlsxExport(
  filename: string,
  headers: string[],
  rows: string[][]
): void {
  const aoa = [headers, ...rows];
  const worksheet = XLSX.utils.aoa_to_sheet(aoa);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'Attendance');
  XLSX.writeFile(workbook, filename.endsWith('.xlsx') ? filename : `${filename}.xlsx`);
}

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
