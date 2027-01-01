import { describe, expect, it } from 'vitest';
import { extractScanCandidate, findAttendeeByScan } from './scanner';
import type { AttendeeRecord } from '../types/models';

const FIXTURE: AttendeeRecord[] = [
  {
    eventId: 'ev-1',
    studentNumber: 'CS2024001',
    name: 'Asha Perera',
    gender: 'Female',
    rsvp: 'Yes',
    rsvpOriginal: 'Yes',
    foodPreference: 'Vegetarian',
    present: false,
    checkedInAt: null,
    checkedInBy: null,
    walkIn: false,
  },
  {
    eventId: 'ev-1',
    studentNumber: 'PS/2023/117',
    name: 'Kasun Silva',
    gender: 'Male',
    rsvp: 'Yes',
    rsvpOriginal: 'Yes',
    foodPreference: 'Non-Vegetarian',
    present: true,
    checkedInAt: '2026-12-12T08:30:00.000Z',
    checkedInBy: 'Dinithi',
    walkIn: false,
  },
  {
    eventId: 'ev-1',
    studentNumber: 'CS2024002',
    name: 'Nimal Fernando',
    gender: 'Male',
    rsvp: 'Yes',
    rsvpOriginal: 'Yes',
    foodPreference: 'Vegan',
    present: false,
    checkedInAt: null,
    checkedInBy: null,
    walkIn: false,
  },
];

describe('extractScanCandidate', () => {
  it('handles plain student numbers and trims whitespace', () => {
    expect(extractScanCandidate('  cs2024001 \n')).toBe('cs2024001');
  });

  it('extracts studentNumber from JSON QR payloads', () => {
    expect(
      extractScanCandidate('{"studentNumber":"PS/2023/117","name":"Kasun"}')
    ).toBe('PS/2023/117');
  });

  it('extracts student ID from URL query params', () => {
    expect(
      extractScanCandidate('https://uni.edu/verify?studentId=CS2024001')
    ).toBe('CS2024001');
  });

  it('extracts student ID from labeled multi-line text', () => {
    expect(
      extractScanCandidate('University Card\nStudent No: PS/2023/117\nFaculty of Science')
    ).toBe('PS/2023/117');
  });
});

describe('findAttendeeByScan', () => {
  it('matches exact normalized student numbers', () => {
    const res = findAttendeeByScan(FIXTURE, '  cs2024001 ');
    expect(res.match?.name).toBe('Asha Perera');
    expect(res.ambiguous).toBe(false);
  });

  it('matches punctuation-stripped 1D barcodes against slash IDs', () => {
    const res = findAttendeeByScan(FIXTURE, 'PS2023117');
    expect(res.match?.name).toBe('Kasun Silva');
  });

  it('marks ambiguous partial codes instead of guessing the wrong student', () => {
    const res = findAttendeeByScan(FIXTURE, 'CS2024');
    expect(res.match).toBeNull();
    expect(res.ambiguous).toBe(true);
  });

  it('returns null match when student ID is not on the roster', () => {
    const res = findAttendeeByScan(FIXTURE, 'CS2024999');
    expect(res.match).toBeNull();
    expect(res.ambiguous).toBe(false);
    expect(res.normalized).toBe('CS2024999');
  });
});
