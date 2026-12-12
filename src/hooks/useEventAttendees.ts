import { useCallback, useEffect, useRef, useState } from 'react';
import { Hub } from 'aws-amplify/utils';
import { CONNECTION_STATE_CHANGE, ConnectionState } from 'aws-amplify/data';
import { getDataClient } from '../lib/amplify';
import type { AttendeeRecord, ConnectionStatus } from '../types/models';

function sortAttendees(list: AttendeeRecord[]): AttendeeRecord[] {
  return [...list].sort((a, b) => a.name.localeCompare(b.name));
}

function upsertAttendee(
  prev: AttendeeRecord[],
  incoming: AttendeeRecord
): AttendeeRecord[] {
  const idx = prev.findIndex(
    (item) =>
      item.eventId === incoming.eventId &&
      item.studentNumber === incoming.studentNumber
  );
  if (idx === -1) {
    return sortAttendees([...prev, incoming]);
  }
  const next = [...prev];
  next[idx] = incoming;
  return sortAttendees(next);
}

function removeAttendee(
  prev: AttendeeRecord[],
  eventId: string,
  studentNumber: string
): AttendeeRecord[] {
  return prev.filter(
    (item) => !(item.eventId === eventId && item.studentNumber === studentNumber)
  );
}

export function useEventAttendees(eventId: string) {
  const [attendees, setAttendees] = useState<AttendeeRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [connectionStatus, setConnectionStatus] = useState<ConnectionStatus>(
    navigator.onLine ? 'connected' : 'offline'
  );
  const wasDisconnectedRef = useRef(false);

  const fetchAll = useCallback(async () => {
    setError(null);
    try {
      const client = getDataClient();
      const collected: AttendeeRecord[] = [];
      let nextToken: string | null | undefined = undefined;

      do {
        const res = (await client.models.Attendee.list({
          eventId,
          limit: 500,
          nextToken: nextToken ?? undefined,
          authMode: 'userPool',
        })) as {
          data?: AttendeeRecord[];
          nextToken?: string | null;
          errors?: { message: string }[];
        };

        if (res.errors && res.errors.length > 0) {
          throw new Error(res.errors[0].message);
        }

        for (const item of res.data ?? []) {
          if (item) {
            collected.push({
              eventId: item.eventId,
              studentNumber: item.studentNumber,
              name: item.name,
              gender: item.gender ?? '',
              rsvp: item.rsvp ?? 'No reply',
              rsvpOriginal: item.rsvpOriginal ?? '',
              foodPreference: item.foodPreference ?? '',
              present: Boolean(item.present),
              checkedInAt: item.checkedInAt ?? null,
              checkedInBy: item.checkedInBy ?? null,
              walkIn: Boolean(item.walkIn),
              createdAt: item.createdAt,
              updatedAt: item.updatedAt,
            });
          }
        }
        nextToken = res.nextToken;
      } while (nextToken);

      setAttendees(sortAttendees(collected));
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to load attendees.'
      );
    } finally {
      setLoading(false);
    }
  }, [eventId]);

  useEffect(() => {
    setLoading(true);
    void fetchAll();
  }, [fetchAll]);

  // Browser online/offline + Amplify Data connection state
  useEffect(() => {
    const handleOffline = () => {
      wasDisconnectedRef.current = true;
      setConnectionStatus('offline');
    };

    const handleOnline = () => {
      setConnectionStatus('reconnecting');
      void fetchAll().then(() => {
        if (navigator.onLine) {
          setConnectionStatus('connected');
          wasDisconnectedRef.current = false;
        }
      });
    };

    window.addEventListener('offline', handleOffline);
    window.addEventListener('online', handleOnline);

    const stopHub = Hub.listen('api', (capsule) => {
      const { payload } = capsule;
      if (payload.event !== CONNECTION_STATE_CHANGE) return;
      const state = (payload.data as { connectionState?: ConnectionState })
        ?.connectionState;

      if (state === ConnectionState.Connected) {
        setConnectionStatus('connected');
        if (wasDisconnectedRef.current) {
          wasDisconnectedRef.current = false;
          void fetchAll();
        }
      } else if (
        state === ConnectionState.Connecting ||
        state === ConnectionState.ConnectionDisrupted ||
        state === ConnectionState.ConnectedPendingDisconnect ||
        state === ConnectionState.ConnectedPendingKeepAlive
      ) {
        wasDisconnectedRef.current = true;
        setConnectionStatus(navigator.onLine ? 'reconnecting' : 'offline');
      } else if (state === ConnectionState.Disconnected) {
        wasDisconnectedRef.current = true;
        setConnectionStatus(navigator.onLine ? 'reconnecting' : 'offline');
      }
    });

    return () => {
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('online', handleOnline);
      stopHub();
    };
  }, [fetchAll]);

  // Live subscriptions: custom activity + model CRUD for admin imports/edits
  useEffect(() => {
    const client = getDataClient();

    const activitySub = client.subscriptions
      .onAttendeeActivity({ eventId }, { authMode: 'userPool' })
      .subscribe({
        next: (item) => {
          if (!item) return;
          setAttendees((prev) =>
            upsertAttendee(prev, {
              eventId: item.eventId,
              studentNumber: item.studentNumber,
              name: item.name,
              gender: item.gender ?? '',
              rsvp: item.rsvp ?? 'No reply',
              rsvpOriginal: item.rsvpOriginal ?? '',
              foodPreference: item.foodPreference ?? '',
              present: Boolean(item.present),
              checkedInAt: item.checkedInAt ?? null,
              checkedInBy: item.checkedInBy ?? null,
              walkIn: Boolean(item.walkIn),
              createdAt: item.createdAt,
              updatedAt: item.updatedAt,
            })
          );
        },
        error: () => {
          wasDisconnectedRef.current = true;
          setConnectionStatus(navigator.onLine ? 'reconnecting' : 'offline');
        },
      });

    const onCreateSub = client.models.Attendee.onCreate({
      filter: { eventId: { eq: eventId } },
      authMode: 'userPool',
    }).subscribe({
      next: (item) => {
        if (!item) return;
        setAttendees((prev) =>
          upsertAttendee(prev, {
            eventId: item.eventId,
            studentNumber: item.studentNumber,
            name: item.name,
            gender: item.gender ?? '',
            rsvp: item.rsvp ?? 'No reply',
            rsvpOriginal: item.rsvpOriginal ?? '',
            foodPreference: item.foodPreference ?? '',
            present: Boolean(item.present),
            checkedInAt: item.checkedInAt ?? null,
            checkedInBy: item.checkedInBy ?? null,
            walkIn: Boolean(item.walkIn),
            createdAt: item.createdAt,
            updatedAt: item.updatedAt,
          })
        );
      },
      error: () => {},
    });

    const onUpdateSub = client.models.Attendee.onUpdate({
      filter: { eventId: { eq: eventId } },
      authMode: 'userPool',
    }).subscribe({
      next: (item) => {
        if (!item) return;
        setAttendees((prev) =>
          upsertAttendee(prev, {
            eventId: item.eventId,
            studentNumber: item.studentNumber,
            name: item.name,
            gender: item.gender ?? '',
            rsvp: item.rsvp ?? 'No reply',
            rsvpOriginal: item.rsvpOriginal ?? '',
            foodPreference: item.foodPreference ?? '',
            present: Boolean(item.present),
            checkedInAt: item.checkedInAt ?? null,
            checkedInBy: item.checkedInBy ?? null,
            walkIn: Boolean(item.walkIn),
            createdAt: item.createdAt,
            updatedAt: item.updatedAt,
          })
        );
      },
      error: () => {},
    });

    const onDeleteSub = client.models.Attendee.onDelete({
      filter: { eventId: { eq: eventId } },
      authMode: 'userPool',
    }).subscribe({
      next: (item) => {
        if (!item) return;
        setAttendees((prev) =>
          removeAttendee(prev, item.eventId, item.studentNumber)
        );
      },
      error: () => {},
    });

    return () => {
      activitySub.unsubscribe();
      onCreateSub.unsubscribe();
      onUpdateSub.unsubscribe();
      onDeleteSub.unsubscribe();
    };
  }, [eventId]);

  const applyServerRecord = useCallback((record: AttendeeRecord) => {
    setAttendees((prev) => upsertAttendee(prev, record));
  }, []);

  return {
    attendees,
    loading,
    error,
    connectionStatus,
    refetch: fetchAll,
    applyServerRecord,
  };
}
