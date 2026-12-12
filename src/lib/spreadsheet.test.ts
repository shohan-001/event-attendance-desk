import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  autoDetectColumns,
  buildExportTable,
  neutralizeExportCell,
  normalizeFoodCategory,
  normalizeRsvp,
  normalizeStudentNumber,
  parseCsvText,
  parseGoogleSheetsUrl,
  prepareImportRows,
  resolveDuplicates,
} from './spreadsheet';
import type { AttendeeContactRecord, AttendeeRecord } from '../types/models';

describe('spreadsheet utilities', () => {
  const sampleCsv = fs.readFileSync(
    path.resolve(process.cwd(), 'sample/sample-registrations.csv'),
    'utf-8'
  );

  it('auto-detects columns including vague Column 2 attendance header', () => {
    const sheet = parseCsvText(sampleCsv);
    const mapping = autoDetectColumns(sheet);
    expect(mapping.fullName).toBe('Full Name');
    expect(mapping.studentNumber).toBe('Student Number');
    expect(mapping.email).toBe('Email Address');
    expect(mapping.phone).toBe('Phone Number');
    expect(mapping.gender).toBe('Gender');
    expect(mapping.rsvp).toBe('Will you attend?');
    expect(mapping.foodPreference).toBe('Food Preference');
    expect(mapping.attendance).toBe('Column 2');
  });

  it('normalizes student numbers, generates IDs when missing, ignores stray totals, and surfaces duplicates', () => {
    const sheet = parseCsvText(sampleCsv);
    const mapping = autoDetectColumns(sheet);
    const prepared = prepareImportRows(sheet, mapping);

    expect(prepared.skippedTotalRows).toBe(1);
    expect(prepared.duplicates).toHaveLength(1);
    expect(prepared.duplicates[0].reason).toBe('studentNumber');
    expect(prepared.duplicates[0].rows).toHaveLength(2);

    const nimal = prepared.validRows.find((r) => r.name === 'Nimal Fernando');
    expect(nimal).toBeDefined();
    expect(nimal?.generatedId).toBe(true);
    expect(nimal?.studentNumber).toMatch(/^GEN-[0-9A-F]{8}$/);

    const kasun = prepared.validRows.find((r) => r.name === 'Kasun Silva');
    expect(kasun?.studentNumber).toBe('CS2024002');
    expect(kasun?.importedPresent).toBe(true);

    const resolvedKeepFirst = resolveDuplicates(prepared, {
      [prepared.duplicates[0].key]: 'keep_first',
    });
    expect(resolvedKeepFirst.filter((r) => r.studentNumber === 'CS2024001')).toHaveLength(1);

    const resolvedKeepAll = resolveDuplicates(prepared, {
      [prepared.duplicates[0].key]: 'keep_all',
    });
    const ashas = resolvedKeepAll.filter((r) => r.name === 'Asha Perera');
    expect(ashas).toHaveLength(2);
    expect(ashas[0].studentNumber).not.toBe(ashas[1].studentNumber);
  });

  it('normalizes RSVP and food categories while keeping original values', () => {
    expect(normalizeRsvp('Yes, I confirm my attendance.')).toEqual({
      value: 'Yes',
      original: 'Yes, I confirm my attendance.',
    });
    expect(normalizeRsvp('Y')).toEqual({ value: 'Yes', original: 'Y' });
    expect(normalizeRsvp('No - have an exam')).toEqual({
      value: 'No',
      original: 'No - have an exam',
    });
    expect(normalizeRsvp('')).toEqual({ value: 'No reply', original: '' });
    expect(normalizeRsvp('Maybe')).toEqual({ value: 'Other', original: 'Maybe' });

    expect(normalizeFoodCategory('Vegetarian')).toBe('Vegetarian');
    expect(normalizeFoodCategory('Non-Veg')).toBe('Non-Vegetarian');
    expect(normalizeFoodCategory('Gluten-free')).toBe('Other');
    expect(normalizeFoodCategory('')).toBe('Unspecified');
  });

  it('trims and uppercases student numbers', () => {
    expect(normalizeStudentNumber('  cs2024001  ')).toBe('CS2024001');
  });

  it('parses Google Sheets URLs with and without gid', () => {
    const withGid = parseGoogleSheetsUrl(
      'https://docs.google.com/spreadsheets/d/abc123_XYZ/edit#gid=456789'
    );
    expect(withGid?.csvUrl).toBe(
      'https://docs.google.com/spreadsheets/d/abc123_XYZ/export?format=csv&gid=456789'
    );

    const withoutGid = parseGoogleSheetsUrl(
      'https://docs.google.com/spreadsheets/d/abc123_XYZ/edit?usp=sharing'
    );
    expect(withoutGid?.csvUrl).toBe(
      'https://docs.google.com/spreadsheets/d/abc123_XYZ/export?format=csv'
    );
  });

  it('neutralises exported cells starting with =, +, -, or @', () => {
    expect(neutralizeExportCell('=SUM(A1:A5)')).toBe("'=SUM(A1:A5)");
    expect(neutralizeExportCell('+9477000006')).toBe("'+9477000006");
    expect(neutralizeExportCell('-100')).toBe("'-100");
    expect(neutralizeExportCell('@cmd')).toBe("'@cmd");
    expect(neutralizeExportCell('Normal text')).toBe('Normal text');

    const attendees: AttendeeRecord[] = [
      {
        eventId: 'ev1',
        studentNumber: 'CS2024006',
        name: '=SUM(A1:A5) Formula Name',
        present: true,
        checkedInAt: '2026-10-01T10:00:00Z',
        checkedInBy: 'Volunteer 1',
        walkIn: false,
      },
    ];
    const contacts = new Map<string, AttendeeContactRecord>([
      [
        'CS2024006',
        {
          eventId: 'ev1',
          studentNumber: 'CS2024006',
          email: 'formula.example@test.invalid',
          phone: '+9477000006',
          originalRow: {
            'Full Name': '=SUM(A1:A5) Formula Name',
            'Phone Number': '+9477000006',
          },
        },
      ],
    ]);

    const exported = buildExportTable(attendees, contacts, [
      'Full Name',
      'Phone Number',
    ]);
    expect(exported.headers).toEqual([
      'Full Name',
      'Phone Number',
      'Attendance',
      'Check-in Time',
      'Checked In By',
      'Walk-in',
    ]);
    expect(exported.rows[0][0]).toBe("'=SUM(A1:A5) Formula Name");
    expect(exported.rows[0][1]).toBe("'+9477000006");
    expect(exported.rows[0][2]).toBe('Present');
    expect(exported.rows[0][5]).toBe('No');
  });
});
