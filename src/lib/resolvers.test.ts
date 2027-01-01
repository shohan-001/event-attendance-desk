import { describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

vi.mock('@aws-appsync/utils', () => ({
  util: {
    dynamodb: {
      toMapValues: (obj: Record<string, unknown>) => obj,
    },
    time: {
      nowISO8601: () => '2026-12-12T10:00:00.000Z',
    },
    autoId: () => '12345678-aaaa-bbbb-cccc-1234567890ab',
    error: (msg: string, type: string) => {
      const err = new Error(msg) as Error & { errorType?: string };
      err.errorType = type;
      throw err;
    },
    unauthorized: () => {
      const err = new Error('Unauthorized') as Error & { errorType?: string };
      err.errorType = 'Unauthorized';
      throw err;
    },
  },
}));

// @ts-expect-error Plain JS AppSync resolver
import { request as checkInRequest } from '../../amplify/data/resolvers/checkInAttendee.js';
// @ts-expect-error Plain JS AppSync resolver
import { request as addWalkInRequest } from '../../amplify/data/resolvers/addWalkIn.js';
// @ts-expect-error Plain JS AppSync resolver
import { request as markCheckpointRequest } from '../../amplify/data/resolvers/markCheckpoint.js';
// @ts-expect-error Plain JS AppSync resolver
import { request as saveWalkInContactRequest } from '../../amplify/data/resolvers/saveWalkInContact.js';

describe('AppSync resolver identity integrity (forged name prevention)', () => {
  it('schema does not accept volunteerName on checkInAttendee or addWalkIn', () => {
    const schemaSource = fs.readFileSync(
      path.resolve(process.cwd(), 'amplify/data/resource.ts'),
      'utf-8'
    );
    expect(schemaSource).not.toContain('volunteerName');
  });

  it('checkInAttendee ignores forged client arguments and uses verified ID token claims.name', () => {
    const ddbReq = checkInRequest({
      args: {
        eventId: 'ev-1',
        studentNumber: ' cs2024001 ',
        volunteerName: 'Forged Admin',
        checkedInBy: 'Spoofed Name',
      },
      identity: {
        username: 'uuid-1234',
        groups: ['Volunteer'],
        claims: {
          name: 'Kasun Perera',
          email: 'kasun@example.invalid',
        },
      },
    });

    expect(ddbReq.key).toEqual({ eventId: 'ev-1', studentNumber: 'CS2024001' });
    expect(ddbReq.update.expressionValues[':volunteer']).toBe('Kasun Perera');
    expect(ddbReq.condition.expression).toContain('attribute_exists(#eventId)');
  });

  it('checkInAttendee falls back to claims.email then identity.username when claims.name is absent', () => {
    const withEmail = checkInRequest({
      args: { eventId: 'ev-1', studentNumber: 'CS2024001', volunteerName: 'Forged' },
      identity: {
        username: 'uuid-1234',
        groups: ['Volunteer'],
        claims: { email: 'kasun@example.invalid' },
      },
    });
    expect(withEmail.update.expressionValues[':volunteer']).toBe('kasun@example.invalid');

    const withUsernameOnly = checkInRequest({
      args: { eventId: 'ev-1', studentNumber: 'CS2024001', volunteerName: 'Forged' },
      identity: {
        username: 'uuid-1234',
        groups: ['Volunteer'],
        claims: {},
      },
    });
    expect(withUsernameOnly.update.expressionValues[':volunteer']).toBe('uuid-1234');
  });

  it('addWalkIn ignores forged client arguments and uses verified ID token claims', () => {
    const ddbReq = addWalkInRequest({
      args: {
        eventId: 'ev-1',
        name: 'Walk-in Student',
        studentNumber: '  wi001 ',
        volunteerName: 'Forged Volunteer',
        checkedInBy: 'Spoofed Admin',
      },
      identity: {
        username: 'uuid-5678',
        groups: ['Volunteer'],
        claims: {
          name: 'Nimal Silva',
          email: 'nimal@example.invalid',
        },
      },
    });

    expect(ddbReq.key).toEqual({ eventId: 'ev-1', studentNumber: 'WI001' });
    expect(ddbReq.attributeValues.checkedInBy).toBe('Nimal Silva');
    expect(ddbReq.attributeValues.createdAt).toBe('2026-12-12T10:00:00.000Z');
    expect(ddbReq.attributeValues.updatedAt).toBe('2026-12-12T10:00:00.000Z');
    expect(ddbReq.attributeValues.__typename).toBe('Attendee');
  });

  it('markCheckpoint ignores forged names, normalizes studentNumber, and uses conditional PutItem', () => {
    const ddbReq = markCheckpointRequest({
      args: {
        eventId: 'ev-1',
        checkpoint: ' Lunch ',
        studentNumber: ' cs2024001 ',
        markedBy: 'Forged Name',
      },
      identity: {
        username: 'uuid-9999',
        groups: ['Volunteer'],
        claims: {
          name: 'Dinithi Perera',
          email: 'dinithi@example.invalid',
        },
      },
    });

    expect(ddbReq.key).toEqual({
      eventId: 'ev-1',
      markKey: 'Lunch#CS2024001',
    });
    expect(ddbReq.attributeValues.markedBy).toBe('Dinithi Perera');
    expect(ddbReq.attributeValues.marked).toBe(true);
    expect(ddbReq.attributeValues.__typename).toBe('CheckpointMark');
    expect(ddbReq.condition.expression).toContain('attribute_not_exists(#eventId)');
  });

  it('multi-tenant org volunteer is scoped by #orgId condition and rejected when ungrouped', () => {
    const orgReq = checkInRequest({
      args: { eventId: 'ev-club-a', studentNumber: 'CS2024001' },
      identity: {
        username: 'uuid-org-a',
        groups: ['org_cluba_volunteer'],
        claims: { name: 'Club A Vol' },
      },
    });
    expect(orgReq.condition.expression).toContain('#orgId = :callerOrgId');
    expect(orgReq.condition.expressionValues[':callerOrgId']).toBe('cluba');

    expect(() =>
      checkInRequest({
        args: { eventId: 'ev-club-a', studentNumber: 'CS2024001' },
        identity: {
          username: 'uuid-nogroup',
          groups: [],
          claims: { name: 'Random User' },
        },
      })
    ).toThrow('Unauthorized');
  });

  it('saveWalkInContact writes admin-only contact once with org stamping and attribute_not_exists', () => {
    const req = saveWalkInContactRequest({
      args: {
        eventId: 'ev-club-a',
        studentNumber: ' walkin-1234 ',
        email: ' walkin@uni.edu ',
        phone: ' +94771234567 ',
      },
      identity: {
        username: 'uuid-org-a',
        groups: ['org_cluba_volunteer'],
        claims: { name: 'Club A Vol' },
      },
    });
    expect(req.key).toEqual({ eventId: 'ev-club-a', studentNumber: 'WALKIN-1234' });
    expect(req.attributeValues.email).toBe('walkin@uni.edu');
    expect(req.attributeValues.phone).toBe('+94771234567');
    expect(req.attributeValues.orgId).toBe('cluba');
    expect(req.attributeValues.adminGroup).toBe('org_cluba_admin');
    expect(req.condition.expression).toContain('attribute_not_exists(#eventId)');
  });
});
