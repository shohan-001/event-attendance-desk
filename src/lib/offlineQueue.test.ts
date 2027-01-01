import { describe, expect, it } from 'vitest';
import {
  coalesceOfflineQueue,
  enqueueOfflineAction,
  isLikelyNetworkError,
  listQueuedActions,
  removeQueuedAction,
  type OfflineAction,
} from './offlineQueue';

describe('coalesceOfflineQueue', () => {
  it('appends new check_in actions in FIFO order', () => {
    const a1: OfflineAction = {
      id: '1',
      type: 'check_in',
      eventId: 'ev-1',
      studentNumber: 'CS2024001',
      attendeeName: 'Asha Perera',
      queuedAt: '2026-12-12T09:00:00.000Z',
    };
    const a2: OfflineAction = {
      id: '2',
      type: 'check_in',
      eventId: 'ev-1',
      studentNumber: 'CS2024002',
      attendeeName: 'Kasun Silva',
      queuedAt: '2026-12-12T09:01:00.000Z',
    };

    const r1 = coalesceOfflineQueue([], a1);
    const r2 = coalesceOfflineQueue(r1.next, a2);
    expect(r2.cancelled).toBe(false);
    expect(r2.next.map((x) => x.id)).toEqual(['1', '2']);
  });

  it('deduplicates repeated check_in for the same student', () => {
    const a1: OfflineAction = {
      id: '1',
      type: 'check_in',
      eventId: 'ev-1',
      studentNumber: 'CS2024001',
      attendeeName: 'Asha Perera',
      queuedAt: '2026-12-12T09:00:00.000Z',
    };
    const a1Dup: OfflineAction = { ...a1, id: '2' };
    const res = coalesceOfflineQueue([a1], a1Dup);
    expect(res.next).toHaveLength(1);
    expect(res.next[0].id).toBe('1');
  });

  it('cancels a pending check_in when undo_check_in is queued offline', () => {
    const checkIn: OfflineAction = {
      id: '1',
      type: 'check_in',
      eventId: 'ev-1',
      studentNumber: 'CS2024001',
      attendeeName: 'Asha Perera',
      queuedAt: '2026-12-12T09:00:00.000Z',
    };
    const undo: OfflineAction = {
      id: '2',
      type: 'undo_check_in',
      eventId: 'ev-1',
      studentNumber: 'CS2024001',
      attendeeName: 'Asha Perera',
      queuedAt: '2026-12-12T09:01:00.000Z',
    };

    const res = coalesceOfflineQueue([checkIn], undo);
    expect(res.cancelled).toBe(true);
    expect(res.next).toHaveLength(0);
  });
});

describe('isLikelyNetworkError', () => {
  it('returns true for transport failures', () => {
    expect(isLikelyNetworkError(new TypeError('Failed to fetch'))).toBe(true);
    expect(isLikelyNetworkError(new Error('NetworkError when attempting to fetch'))).toBe(true);
  });

  it('returns false for DynamoDB conditional conflicts and auth errors', () => {
    expect(
      isLikelyNetworkError(new Error('Already checked in by Dinithi'))
    ).toBe(false);
    expect(isLikelyNetworkError(new Error('Unauthorized'))).toBe(false);
  });
});

describe('offlineQueue storage fallback', () => {
  it('persists, lists, and removes queued actions per event', async () => {
    const ev = 'ev-test-queue';
    const act: OfflineAction = {
      id: 'q-100',
      type: 'add_walk_in',
      eventId: ev,
      name: 'Sithumi Jayawardena',
      foodPreference: 'Vegetarian',
      queuedAt: '2026-12-12T09:10:00.000Z',
    };

    await enqueueOfflineAction(act);
    const listed = await listQueuedActions(ev);
    expect(listed).toHaveLength(1);
    expect(listed[0].id).toBe('q-100');

    const remaining = await removeQueuedAction('q-100', ev);
    expect(remaining).toHaveLength(0);
  });
});
