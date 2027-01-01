import { useCallback, useEffect, useState } from 'react';
import { getDataClient } from '../lib/amplify';
import type { CheckpointMarkRecord } from '../types/models';

function upsertMark(
  prev: CheckpointMarkRecord[],
  incoming: CheckpointMarkRecord
): CheckpointMarkRecord[] {
  const idx = prev.findIndex(
    (m) => m.eventId === incoming.eventId && m.markKey === incoming.markKey
  );
  if (idx === -1) return [...prev, incoming];
  const next = [...prev];
  next[idx] = incoming;
  return next;
}

export function useEventCheckpoints(eventId: string, enabled: boolean) {
  const [marks, setMarks] = useState<CheckpointMarkRecord[]>([]);

  const fetchMarks = useCallback(async () => {
    if (!enabled) {
      setMarks([]);
      return;
    }
    try {
      const client = getDataClient();
      const collected: CheckpointMarkRecord[] = [];
      let nextToken: string | null | undefined = undefined;

      do {
        const res = (await client.models.CheckpointMark.list({
          eventId,
          limit: 500,
          nextToken: nextToken ?? undefined,
          authMode: 'userPool',
        })) as {
          data?: CheckpointMarkRecord[];
          nextToken?: string | null;
        };

        for (const item of res.data ?? []) {
          if (item) {
            collected.push({
              eventId: item.eventId,
              markKey: item.markKey,
              checkpoint: item.checkpoint,
              studentNumber: item.studentNumber,
              marked: Boolean(item.marked),
              markedAt: item.markedAt ?? null,
              markedBy: item.markedBy ?? null,
            });
          }
        }
        nextToken = res.nextToken;
      } while (nextToken);

      setMarks(collected);
    } catch {
      // Non-fatal if CheckpointMark table is not yet deployed in a local sandbox
    }
  }, [eventId, enabled]);

  useEffect(() => {
    void fetchMarks();
  }, [fetchMarks]);

  useEffect(() => {
    if (!enabled) return;
    const client = getDataClient();
    const sub = client.subscriptions
      .onCheckpointActivity({ eventId }, { authMode: 'userPool' })
      .subscribe({
        next: (item) => {
          if (!item) return;
          setMarks((prev) =>
            upsertMark(prev, {
              eventId: item.eventId,
              markKey: item.markKey,
              checkpoint: item.checkpoint,
              studentNumber: item.studentNumber,
              marked: Boolean(item.marked),
              markedAt: item.markedAt ?? null,
              markedBy: item.markedBy ?? null,
            })
          );
        },
        error: () => {},
      });

    return () => {
      sub.unsubscribe();
    };
  }, [eventId, enabled]);

  const applyMark = useCallback((record: CheckpointMarkRecord) => {
    setMarks((prev) => upsertMark(prev, record));
  }, []);

  return {
    checkpointMarks: marks,
    applyCheckpointMark: applyMark,
    refetchCheckpointMarks: fetchMarks,
  };
}
