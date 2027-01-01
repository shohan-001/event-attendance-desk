export type OfflineAction =
  | {
      id: string;
      type: 'check_in';
      eventId: string;
      studentNumber: string;
      attendeeName: string;
      queuedAt: string;
    }
  | {
      id: string;
      type: 'undo_check_in';
      eventId: string;
      studentNumber: string;
      attendeeName: string;
      queuedAt: string;
    }
  | {
      id: string;
      type: 'add_walk_in';
      eventId: string;
      name: string;
      studentNumber?: string;
      foodPreference?: string;
      gender?: string;
      email?: string;
      phone?: string;
      queuedAt: string;
    };

const DB_NAME = 'attendance_desk_offline_v1';
const STORE_NAME = 'pending_actions';

const memoryFallback = new Map<string, OfflineAction>();

function hasIndexedDb(): boolean {
  return typeof indexedDB !== 'undefined';
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        store.createIndex('by_event', 'eventId', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Failed to open IndexedDB'));
  });
}

export function createOfflineActionId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `q_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Pure queue reconciliation:
 * - Prevents duplicate check_in or undo_check_in for the same student.
 * - Cancels out opposite pending actions (check_in followed by undo_check_in, or vice versa).
 * - Preserves FIFO order for replay.
 */
export function coalesceOfflineQueue(
  existing: OfflineAction[],
  incoming: OfflineAction
): { next: OfflineAction[]; cancelled: boolean } {
  if (incoming.type === 'add_walk_in') {
    return { next: [...existing, incoming], cancelled: false };
  }

  const sameStudentIdx = existing.findIndex(
    (item) =>
      item.eventId === incoming.eventId &&
      item.type !== 'add_walk_in' &&
      item.studentNumber === incoming.studentNumber
  );

  if (sameStudentIdx === -1) {
    return { next: [...existing, incoming], cancelled: false };
  }

  const current = existing[sameStudentIdx];
  if (current.type === incoming.type) {
    return { next: existing, cancelled: false };
  }

  // Opposite action cancels the queued item cleanly
  const next = existing.filter((_, idx) => idx !== sameStudentIdx);
  return { next, cancelled: true };
}

/**
 * Identifies transport / offline errors that are safe to queue locally.
 * Rejects server-side validation, auth, and conditional-write conflicts.
 */
export function isLikelyNetworkError(err: unknown): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return true;
  }
  const msg =
    err instanceof Error
      ? err.message
      : typeof err === 'string'
        ? err
        : '';
  if (!msg) return false;
  if (/already checked in|unauthorized|forbidden|not authorized/i.test(msg)) {
    return false;
  }
  return /failed to fetch|networkerror|network request failed|load failed|offline|timeout|err_internet_disconnected|econnrefused|fetch failed/i.test(
    msg
  );
}

export async function listQueuedActions(
  eventId: string
): Promise<OfflineAction[]> {
  if (!hasIndexedDb()) {
    return Array.from(memoryFallback.values())
      .filter((a) => a.eventId === eventId)
      .sort((a, b) => a.queuedAt.localeCompare(b.queuedAt));
  }

  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const store = tx.objectStore(STORE_NAME);
    const index = store.index('by_event');
    const req = index.getAll(eventId);
    req.onsuccess = () => {
      const items = (req.result as OfflineAction[] | undefined) ?? [];
      items.sort((a, b) => a.queuedAt.localeCompare(b.queuedAt));
      resolve(items);
    };
    req.onerror = () => reject(req.error ?? new Error('Failed to read queue'));
    tx.oncomplete = () => db.close();
  });
}

async function replaceEventActions(
  eventId: string,
  actions: OfflineAction[]
): Promise<void> {
  if (!hasIndexedDb()) {
    for (const [key, val] of memoryFallback.entries()) {
      if (val.eventId === eventId) memoryFallback.delete(key);
    }
    for (const act of actions) {
      memoryFallback.set(act.id, act);
    }
    return;
  }

  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const index = store.index('by_event');
    const keysReq = index.getAllKeys(eventId);

    keysReq.onsuccess = () => {
      for (const key of keysReq.result) {
        store.delete(key);
      }
      for (const act of actions) {
        store.put(act);
      }
    };

    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error ?? new Error('Failed to update offline queue'));
    };
  });
}

export async function enqueueOfflineAction(
  incoming: OfflineAction
): Promise<{ queue: OfflineAction[]; cancelled: boolean }> {
  const existing = await listQueuedActions(incoming.eventId);
  const { next, cancelled } = coalesceOfflineQueue(existing, incoming);
  await replaceEventActions(incoming.eventId, next);
  return { queue: next, cancelled };
}

export async function removeQueuedAction(
  id: string,
  eventId: string
): Promise<OfflineAction[]> {
  if (!hasIndexedDb()) {
    memoryFallback.delete(id);
    return listQueuedActions(eventId);
  }

  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).delete(id);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error ?? new Error('Failed to delete queued action'));
    };
  });

  return listQueuedActions(eventId);
}
