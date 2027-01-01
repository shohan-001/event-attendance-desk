import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getDataClient, getIdToken } from '../lib/amplify';
import {
  createOfflineActionId,
  enqueueOfflineAction,
  isLikelyNetworkError,
  listQueuedActions,
  removeQueuedAction,
  type OfflineAction,
} from '../lib/offlineQueue';
import type { AttendeeRecord, ConnectionStatus } from '../types/models';

interface UseOfflineQueueOptions {
  eventId: string;
  connectionStatus: ConnectionStatus;
  onServerRecord: (record: AttendeeRecord) => void;
  onRefetch: () => Promise<void>;
}

function toAttendeeRecord(data: {
  eventId: string;
  studentNumber: string;
  name: string;
  gender?: string | null;
  rsvp?: string | null;
  rsvpOriginal?: string | null;
  foodPreference?: string | null;
  present?: boolean | null;
  checkedInAt?: string | null;
  checkedInBy?: string | null;
  walkIn?: boolean | null;
}): AttendeeRecord {
  return {
    eventId: data.eventId,
    studentNumber: data.studentNumber,
    name: data.name,
    gender: data.gender ?? '',
    rsvp: data.rsvp ?? 'No reply',
    rsvpOriginal: data.rsvpOriginal ?? '',
    foodPreference: data.foodPreference ?? '',
    present: Boolean(data.present),
    checkedInAt: data.checkedInAt ?? null,
    checkedInBy: data.checkedInBy ?? null,
    walkIn: Boolean(data.walkIn),
  };
}

export function useOfflineQueue({
  eventId,
  connectionStatus,
  onServerRecord,
  onRefetch,
}: UseOfflineQueueOptions) {
  const [queuedActions, setQueuedActions] = useState<OfflineAction[]>([]);
  const [syncing, setSyncing] = useState(false);
  const [syncNotice, setSyncNotice] = useState<{
    type: 'ok' | 'warn' | 'error';
    text: string;
  } | null>(null);
  const syncingRef = useRef(false);

  useEffect(() => {
    let active = true;
    void listQueuedActions(eventId)
      .then((items) => {
        if (active) setQueuedActions(items);
      })
      .catch(() => {
        // Ignore storage read failures
      });
    return () => {
      active = false;
    };
  }, [eventId]);

  const queuedByStudent = useMemo(() => {
    const map = new Map<string, OfflineAction>();
    for (const action of queuedActions) {
      if (action.type !== 'add_walk_in') {
        map.set(action.studentNumber, action);
      }
    }
    return map;
  }, [queuedActions]);

  const queueCheckIn = useCallback(
    async (attendee: AttendeeRecord) => {
      const result = await enqueueOfflineAction({
        id: createOfflineActionId(),
        type: 'check_in',
        eventId,
        studentNumber: attendee.studentNumber,
        attendeeName: attendee.name,
        queuedAt: new Date().toISOString(),
      });
      setQueuedActions(result.queue);
      return result;
    },
    [eventId]
  );

  const queueUndo = useCallback(
    async (attendee: AttendeeRecord) => {
      const result = await enqueueOfflineAction({
        id: createOfflineActionId(),
        type: 'undo_check_in',
        eventId,
        studentNumber: attendee.studentNumber,
        attendeeName: attendee.name,
        queuedAt: new Date().toISOString(),
      });
      setQueuedActions(result.queue);
      return result;
    },
    [eventId]
  );

  const queueWalkIn = useCallback(
    async (payload: {
      name: string;
      studentNumber?: string;
      foodPreference?: string;
      gender?: string;
      email?: string;
      phone?: string;
    }) => {
      const result = await enqueueOfflineAction({
        id: createOfflineActionId(),
        type: 'add_walk_in',
        eventId,
        name: payload.name,
        studentNumber: payload.studentNumber,
        foodPreference: payload.foodPreference,
        gender: payload.gender,
        email: payload.email,
        phone: payload.phone,
        queuedAt: new Date().toISOString(),
      });
      setQueuedActions(result.queue);
      return result;
    },
    [eventId]
  );

  const cancelQueuedAction = useCallback(
    async (id: string) => {
      const next = await removeQueuedAction(id, eventId);
      setQueuedActions(next);
    },
    [eventId]
  );

  const syncNow = useCallback(async () => {
    if (syncingRef.current) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;

    const pending = await listQueuedActions(eventId);
    if (pending.length === 0) {
      setQueuedActions([]);
      return;
    }

    syncingRef.current = true;
    setSyncing(true);

    let syncedCount = 0;
    const conflicts: string[] = [];
    const errors: string[] = [];

    try {
      const client = getDataClient();
      const idToken = await getIdToken();

      for (const action of pending) {
        try {
          if (action.type === 'check_in') {
            const res = await client.mutations.checkInAttendee(
              { eventId: action.eventId, studentNumber: action.studentNumber },
              { authMode: 'userPool', authToken: idToken }
            );
            if (res.errors && res.errors.length > 0) {
              const msg = res.errors[0].message || 'Check-in failed.';
              if (msg.startsWith('Already checked in by')) {
                conflicts.push(`${action.attendeeName}: ${msg}`);
                const next = await removeQueuedAction(action.id, eventId);
                setQueuedActions(next);
              } else {
                errors.push(`${action.attendeeName}: ${msg}`);
                const next = await removeQueuedAction(action.id, eventId);
                setQueuedActions(next);
              }
            } else if (res.data) {
              onServerRecord(toAttendeeRecord(res.data));
              syncedCount += 1;
              const next = await removeQueuedAction(action.id, eventId);
              setQueuedActions(next);
            }
          } else if (action.type === 'undo_check_in') {
            const res = await client.mutations.undoCheckIn(
              { eventId: action.eventId, studentNumber: action.studentNumber },
              { authMode: 'userPool' }
            );
            if (res.errors && res.errors.length > 0) {
              errors.push(
                `${action.attendeeName}: ${res.errors[0].message || 'Undo failed.'}`
              );
              const next = await removeQueuedAction(action.id, eventId);
              setQueuedActions(next);
            } else if (res.data) {
              onServerRecord(toAttendeeRecord(res.data));
              syncedCount += 1;
              const next = await removeQueuedAction(action.id, eventId);
              setQueuedActions(next);
            }
          } else if (action.type === 'add_walk_in') {
            const res = await client.mutations.addWalkIn(
              {
                eventId: action.eventId,
                name: action.name,
                studentNumber: action.studentNumber,
                foodPreference: action.foodPreference,
                gender: action.gender,
              },
              { authMode: 'userPool', authToken: idToken }
            );
            if (res.errors && res.errors.length > 0) {
              errors.push(
                `${action.name}: ${res.errors[0].message || 'Walk-in failed.'}`
              );
              const next = await removeQueuedAction(action.id, eventId);
              setQueuedActions(next);
            } else if (res.data) {
              if (action.email || action.phone) {
                try {
                  await client.mutations.saveWalkInContact(
                    {
                      eventId: res.data.eventId,
                      studentNumber: res.data.studentNumber,
                      email: action.email,
                      phone: action.phone,
                    },
                    { authMode: 'userPool' }
                  );
                } catch {
                  // Non-fatal: attendee row was already saved
                }
              }
              onServerRecord(toAttendeeRecord(res.data));
              syncedCount += 1;
              const next = await removeQueuedAction(action.id, eventId);
              setQueuedActions(next);
            }
          }
        } catch (err) {
          if (isLikelyNetworkError(err)) {
            // Stop replaying and keep remaining actions safely queued
            break;
          }
          errors.push(
            err instanceof Error ? err.message : 'Failed to sync queued action.'
          );
          const next = await removeQueuedAction(action.id, eventId);
          setQueuedActions(next);
        }
      }

      if (syncedCount > 0 || conflicts.length > 0 || errors.length > 0) {
        await onRefetch();
      }

      if (conflicts.length > 0 || errors.length > 0) {
        const parts: string[] = [];
        if (syncedCount > 0) {
          parts.push(`Synced ${syncedCount} queued action${syncedCount === 1 ? '' : 's'}`);
        }
        if (conflicts.length > 0) {
          parts.push(conflicts.join(' · '));
        }
        if (errors.length > 0) {
          parts.push(errors.join(' · '));
        }
        setSyncNotice({
          type: errors.length > 0 ? 'error' : 'warn',
          text: parts.join(' — '),
        });
      } else if (syncedCount > 0) {
        setSyncNotice({
          type: 'ok',
          text: `Synced ${syncedCount} queued offline action${syncedCount === 1 ? '' : 's'} with the server.`,
        });
      }
    } catch (err) {
      if (!isLikelyNetworkError(err)) {
        setSyncNotice({
          type: 'error',
          text:
            err instanceof Error
              ? err.message
              : 'Could not sync queued actions.',
        });
      }
    } finally {
      syncingRef.current = false;
      setSyncing(false);
    }
  }, [eventId, onRefetch, onServerRecord]);

  // Automatically replay queue when connection is restored
  useEffect(() => {
    if (connectionStatus === 'connected' && queuedActions.length > 0) {
      void syncNow();
    }
  }, [connectionStatus, queuedActions.length, syncNow]);

  const clearSyncNotice = useCallback(() => setSyncNotice(null), []);

  return {
    queuedActions,
    queuedByStudent,
    syncing,
    syncNotice,
    clearSyncNotice,
    queueCheckIn,
    queueUndo,
    queueWalkIn,
    cancelQueuedAction,
    syncNow,
  };
}
