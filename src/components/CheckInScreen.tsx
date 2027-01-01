import {
  lazy,
  Suspense,
  useCallback,
  useMemo,
  useState,
  type CSSProperties,
  type FormEvent,
} from 'react';
import { getDataClient, getIdToken } from '../lib/amplify';
import {
  normalizeFoodCategory,
  normalizeStudentNumber,
} from '../lib/normalize';
import { useAnimatedNumber } from '../hooks/useAnimatedNumber';
import { useOfflineQueue } from '../hooks/useOfflineQueue';
import { isLikelyNetworkError } from '../lib/offlineQueue';
import { ConfirmDialog } from './ConfirmDialog';
import { Toast } from './Toast';
import type { CheckInActionOutcome } from './ScanDialog';
import {
  DEFAULT_WALKIN_FIELDS,
  type ActiveDrilldownFilter,
  type AttendeeRecord,
  type CheckpointMarkRecord,
  type ConnectionStatus,
  type PresenceFilter,
  type WalkInFieldKey,
} from '../types/models';

const REGISTRATION_CHECKPOINT = '__registration__';

const ScanDialog = lazy(() =>
  import('./ScanDialog').then((m) => ({ default: m.ScanDialog }))
);

interface CheckInScreenProps {
  eventId: string;
  volunteerName: string;
  isAdmin?: boolean;
  attendees: AttendeeRecord[];
  loading: boolean;
  error: string | null;
  connectionStatus?: ConnectionStatus;
  checkpoints?: string[];
  checkpointMarks?: CheckpointMarkRecord[];
  walkInFields?: WalkInFieldKey[];
  drilldownFilter: ActiveDrilldownFilter | null;
  onClearDrilldown: () => void;
  onServerRecord: (record: AttendeeRecord) => void;
  onCheckpointMark?: (record: CheckpointMarkRecord) => void;
  onRefetch: () => Promise<void>;
  onRefetchCheckpoints?: () => Promise<void>;
  onGoToImport?: () => void;
}

function formatCheckInTime(iso: string | null | undefined): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function looksLikeStudentId(text: string): boolean {
  const trimmed = text.trim();
  return trimmed.length >= 3 && /\d/.test(trimmed) && !/\s/.test(trimmed);
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '??';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function getDietDotClass(food: string | null | undefined): string {
  const lower = (food ?? '').trim().toLowerCase();
  if (!lower) return '';
  if (lower.includes('vegan')) return 'is-vegan';
  if (lower.includes('non-veg') || lower.includes('non veg') || lower.includes('chicken') || lower.includes('meat')) {
    return 'is-nonveg';
  }
  if (lower.includes('veg')) return 'is-veg';
  if (lower.includes('halal')) return 'is-halal';
  return '';
}

export function CheckInScreen({
  eventId,
  volunteerName,
  isAdmin = false,
  attendees,
  loading,
  error,
  connectionStatus = 'connected',
  checkpoints = [],
  checkpointMarks = [],
  walkInFields = DEFAULT_WALKIN_FIELDS,
  drilldownFilter,
  onClearDrilldown,
  onServerRecord,
  onCheckpointMark,
  onRefetch,
  onRefetchCheckpoints,
  onGoToImport,
}: CheckInScreenProps) {
  const [activeCheckpoint, setActiveCheckpoint] = useState<string>(
    REGISTRATION_CHECKPOINT
  );
  const [query, setQuery] = useState('');
  const [presenceFilter, setPresenceFilter] = useState<PresenceFilter>('all');
  const [pendingKeys, setPendingKeys] = useState<Record<string, boolean>>({});
  const [notice, setNotice] = useState<{
    type: 'ok' | 'warn' | 'error';
    text: string;
  } | null>(null);
  const [toast, setToast] = useState<{
    message: string;
    attendee?: AttendeeRecord;
  } | null>(null);
  const [confirmUndoTarget, setConfirmUndoTarget] =
    useState<AttendeeRecord | null>(null);

  const {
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
  } = useOfflineQueue({
    eventId,
    connectionStatus,
    onServerRecord,
    onRefetch,
  });

  // Walk-in form & scanner state
  const [showScanner, setShowScanner] = useState(false);
  const [showWalkIn, setShowWalkIn] = useState(false);
  const [walkInName, setWalkInName] = useState('');
  const [walkInStudentNumber, setWalkInStudentNumber] = useState('');
  const [walkInFood, setWalkInFood] = useState('');
  const [walkInGender, setWalkInGender] = useState('');
  const [walkInEmail, setWalkInEmail] = useState('');
  const [walkInPhone, setWalkInPhone] = useState('');
  const [savingWalkIn, setSavingWalkIn] = useState(false);

  const showWalkInStudentId = walkInFields.includes('studentNumber');
  const showWalkInFood = walkInFields.includes('foodPreference');
  const showWalkInGender = walkInFields.includes('gender');
  const showWalkInEmail = walkInFields.includes('email');
  const showWalkInPhone = walkInFields.includes('phone');

  const isCustomCheckpoint =
    activeCheckpoint !== REGISTRATION_CHECKPOINT &&
    checkpoints.includes(activeCheckpoint);
  const effectiveCheckpoint = isCustomCheckpoint
    ? activeCheckpoint
    : REGISTRATION_CHECKPOINT;

  const activeCheckpointMarkMap = useMemo(() => {
    const map = new Map<string, CheckpointMarkRecord>();
    if (effectiveCheckpoint === REGISTRATION_CHECKPOINT) return map;
    for (const m of checkpointMarks) {
      if (m.checkpoint === effectiveCheckpoint && m.marked) {
        map.set(m.studentNumber, m);
      }
    }
    return map;
  }, [checkpointMarks, effectiveCheckpoint]);

  const counts = useMemo(() => {
    let present = 0;
    let walkIns = 0;
    const mealMap = new Map<string, { label: string; present: number; total: number }>();

    for (const a of attendees) {
      const isMarkedHere =
        effectiveCheckpoint === REGISTRATION_CHECKPOINT
          ? a.present
          : activeCheckpointMarkMap.has(a.studentNumber);
      if (isMarkedHere) present += 1;
      if (a.walkIn) walkIns += 1;

      const cat = normalizeFoodCategory(a.foodPreference);
      const entry = mealMap.get(cat) ?? { label: cat, present: 0, total: 0 };
      entry.total += 1;
      if (isMarkedHere) entry.present += 1;
      mealMap.set(cat, entry);
    }

    const mealRows = Array.from(mealMap.values()).sort((a, b) => {
      if (a.label === 'Other') return 1;
      if (b.label === 'Other') return -1;
      if (a.label === 'Unspecified') return 1;
      if (b.label === 'Unspecified') return -1;
      return b.total - a.total || a.label.localeCompare(b.label);
    });

    const total = attendees.length;
    const notArrived = total - present;
    const pct = total > 0 ? Math.round((present / total) * 100) : 0;

    return {
      all: total,
      present,
      notArrived,
      registered: total - walkIns,
      walkIns,
      pct,
      remainingPct: total > 0 ? 100 - pct : 0,
      progressRatio: total > 0 ? present / total : 0,
      mealRows,
    };
  }, [attendees, effectiveCheckpoint, activeCheckpointMarkMap]);

  const animatedPresent = useAnimatedNumber(counts.present);
  const animatedNotArrived = useAnimatedNumber(counts.notArrived);
  const animatedPct = useAnimatedNumber(counts.pct);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return attendees.filter((a) => {
      const isMarkedHere =
        effectiveCheckpoint === REGISTRATION_CHECKPOINT
          ? a.present
          : activeCheckpointMarkMap.has(a.studentNumber);
      if (presenceFilter === 'present' && !isMarkedHere) return false;
      if (presenceFilter === 'not_arrived' && isMarkedHere) return false;
      if (drilldownFilter && !drilldownFilter.predicate(a)) return false;
      if (q) {
        const nameMatch = a.name.toLowerCase().includes(q);
        const idMatch = a.studentNumber.toLowerCase().includes(q);
        if (!nameMatch && !idMatch) return false;
      }
      return true;
    });
  }, [
    attendees,
    query,
    presenceFilter,
    drilldownFilter,
    effectiveCheckpoint,
    activeCheckpointMarkMap,
  ]);

  const dismissToast = useCallback(() => setToast(null), []);

  function openWalkInWithPrefill(prefillText?: string) {
    if (prefillText && prefillText.trim()) {
      if (looksLikeStudentId(prefillText)) {
        setWalkInStudentNumber(prefillText.trim().toUpperCase());
        setWalkInName('');
      } else {
        setWalkInName(prefillText.trim());
        setWalkInStudentNumber('');
      }
    }
    setShowWalkIn(true);
  }

  async function handleCheckIn(
    attendee: AttendeeRecord
  ): Promise<CheckInActionOutcome> {
    if (effectiveCheckpoint !== REGISTRATION_CHECKPOINT) {
      return handleMarkCheckpoint(attendee, effectiveCheckpoint);
    }

    const key = attendee.studentNumber;
    setPendingKeys((p) => ({ ...p, [key]: true }));
    setNotice(null);
    clearSyncNotice();

    if (connectionStatus === 'offline' || navigator.onLine === false) {
      try {
        const res = await queueCheckIn(attendee);
        const msg = res.cancelled
          ? `Cancelled queued undo for ${attendee.name}`
          : `Queued check-in offline for ${attendee.name}`;
        setToast({ message: msg });
        return { status: 'checked_in', message: msg };
      } finally {
        setPendingKeys((p) => {
          const next = { ...p };
          delete next[key];
          return next;
        });
      }
    }

    try {
      const client = getDataClient();
      const idToken = await getIdToken();
      const res = await client.mutations.checkInAttendee(
        {
          eventId,
          studentNumber: attendee.studentNumber,
        },
        { authMode: 'userPool', authToken: idToken }
      );

      if (res.errors && res.errors.length > 0) {
        const firstErr = res.errors[0];
        const msg = firstErr.message || 'Check-in failed.';
        if (msg.startsWith('Already checked in by')) {
          setNotice({ type: 'warn', text: msg });
          await onRefetch();
          return { status: 'already_checked_in', message: msg };
        } else {
          setNotice({ type: 'error', text: msg });
          return { status: 'error', message: msg };
        }
      }

      if (res.data) {
        const updated: AttendeeRecord = {
          eventId: res.data.eventId,
          studentNumber: res.data.studentNumber,
          name: res.data.name,
          gender: res.data.gender ?? '',
          rsvp: res.data.rsvp ?? 'No reply',
          rsvpOriginal: res.data.rsvpOriginal ?? '',
          foodPreference: res.data.foodPreference ?? '',
          present: Boolean(res.data.present),
          checkedInAt: res.data.checkedInAt ?? null,
          checkedInBy: res.data.checkedInBy ?? null,
          walkIn: Boolean(res.data.walkIn),
        };
        onServerRecord(updated);
        const msg = `Checked in ${updated.name}`;
        setToast({
          message: msg,
          attendee: updated,
        });
        return { status: 'checked_in', message: msg, attendee: updated };
      }

      return { status: 'error', message: 'Check-in returned no data.' };
    } catch (err) {
      if (isLikelyNetworkError(err)) {
        await queueCheckIn(attendee);
        const msg = `Offline — queued check-in for ${attendee.name}`;
        setToast({ message: msg });
        return { status: 'checked_in', message: msg };
      }
      const msg =
        err instanceof Error
          ? err.message
          : 'Check-in failed. Check your connection and try again.';
      setNotice({
        type: 'error',
        text: msg,
      });
      return { status: 'error', message: msg };
    } finally {
      setPendingKeys((p) => {
        const next = { ...p };
        delete next[key];
        return next;
      });
    }
  }

  async function handleMarkCheckpoint(
    attendee: AttendeeRecord,
    checkpoint: string
  ): Promise<CheckInActionOutcome> {
    const key = attendee.studentNumber;
    setPendingKeys((p) => ({ ...p, [key]: true }));
    setNotice(null);
    clearSyncNotice();

    try {
      const client = getDataClient();
      const idToken = await getIdToken();
      const res = await client.mutations.markCheckpoint(
        {
          eventId,
          checkpoint,
          studentNumber: attendee.studentNumber,
        },
        { authMode: 'userPool', authToken: idToken }
      );

      if (res.errors && res.errors.length > 0) {
        const msg = res.errors[0].message || `Could not mark ${checkpoint}.`;
        if (msg.startsWith('Already marked by')) {
          setNotice({ type: 'warn', text: `${attendee.name}: ${msg}` });
          if (onRefetchCheckpoints) await onRefetchCheckpoints();
          return { status: 'already_checked_in', message: msg };
        }
        setNotice({ type: 'error', text: msg });
        return { status: 'error', message: msg };
      }

      if (res.data) {
        onCheckpointMark?.({
          eventId: res.data.eventId,
          markKey: res.data.markKey,
          checkpoint: res.data.checkpoint,
          studentNumber: res.data.studentNumber,
          marked: Boolean(res.data.marked),
          markedAt: res.data.markedAt ?? null,
          markedBy: res.data.markedBy ?? null,
        });
        const msg = `Marked ${checkpoint} for ${attendee.name}`;
        setToast({ message: msg });
        return { status: 'checked_in', message: msg };
      }

      return { status: 'error', message: 'Mark returned no data.' };
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : `Could not mark ${checkpoint}.`;
      setNotice({ type: 'error', text: msg });
      return { status: 'error', message: msg };
    } finally {
      setPendingKeys((p) => {
        const next = { ...p };
        delete next[key];
        return next;
      });
    }
  }

  async function handleUnmarkCheckpoint(
    attendee: AttendeeRecord,
    checkpoint: string
  ) {
    const key = attendee.studentNumber;
    setPendingKeys((p) => ({ ...p, [key]: true }));
    setNotice(null);
    setToast(null);

    try {
      const client = getDataClient();
      const res = await client.mutations.unmarkCheckpoint(
        {
          eventId,
          checkpoint,
          studentNumber: attendee.studentNumber,
        },
        { authMode: 'userPool' }
      );

      if (res.errors && res.errors.length > 0) {
        setNotice({
          type: 'error',
          text: res.errors[0].message || `Could not undo ${checkpoint}.`,
        });
        if (onRefetchCheckpoints) await onRefetchCheckpoints();
        return;
      }

      if (res.data) {
        onCheckpointMark?.({
          eventId: res.data.eventId,
          markKey: res.data.markKey,
          checkpoint: res.data.checkpoint,
          studentNumber: res.data.studentNumber,
          marked: Boolean(res.data.marked),
          markedAt: res.data.markedAt ?? null,
          markedBy: res.data.markedBy ?? null,
        });
        setToast({ message: `Undid ${checkpoint} for ${attendee.name}` });
      }
    } catch (err) {
      setNotice({
        type: 'error',
        text:
          err instanceof Error ? err.message : `Could not undo ${checkpoint}.`,
      });
    } finally {
      setPendingKeys((p) => {
        const next = { ...p };
        delete next[key];
        return next;
      });
    }
  }

  function requestUndo(attendee: AttendeeRecord) {
    const checkedBy = (attendee.checkedInBy ?? '').trim();
    const isSomeoneElse =
      checkedBy !== '' &&
      checkedBy !== 'Imported' &&
      checkedBy.toLowerCase() !== volunteerName.trim().toLowerCase();

    if (isSomeoneElse) {
      setConfirmUndoTarget(attendee);
      return;
    }
    void executeUndo(attendee);
  }

  async function executeUndo(attendee: AttendeeRecord) {
    const key = attendee.studentNumber;
    setPendingKeys((p) => ({ ...p, [key]: true }));
    setNotice(null);
    clearSyncNotice();
    setToast(null);

    if (connectionStatus === 'offline' || navigator.onLine === false) {
      try {
        const res = await queueUndo(attendee);
        setToast({
          message: res.cancelled
            ? `Cancelled queued check-in for ${attendee.name}`
            : `Queued undo offline for ${attendee.name}`,
        });
      } finally {
        setConfirmUndoTarget(null);
        setPendingKeys((p) => {
          const next = { ...p };
          delete next[key];
          return next;
        });
      }
      return;
    }

    try {
      const client = getDataClient();
      const res = await client.mutations.undoCheckIn(
        {
          eventId,
          studentNumber: attendee.studentNumber,
        },
        { authMode: 'userPool' }
      );

      if (res.errors && res.errors.length > 0) {
        setNotice({
          type: 'error',
          text: res.errors[0].message || 'Undo failed.',
        });
        await onRefetch();
        return;
      }

      if (res.data) {
        onServerRecord({
          eventId: res.data.eventId,
          studentNumber: res.data.studentNumber,
          name: res.data.name,
          gender: res.data.gender ?? '',
          rsvp: res.data.rsvp ?? 'No reply',
          rsvpOriginal: res.data.rsvpOriginal ?? '',
          foodPreference: res.data.foodPreference ?? '',
          present: Boolean(res.data.present),
          checkedInAt: res.data.checkedInAt ?? null,
          checkedInBy: res.data.checkedInBy ?? null,
          walkIn: Boolean(res.data.walkIn),
        });
        setToast({ message: `Undid check-in for ${attendee.name}` });
      }
    } catch (err) {
      if (isLikelyNetworkError(err)) {
        await queueUndo(attendee);
        setToast({ message: `Offline — queued undo for ${attendee.name}` });
      } else {
        setNotice({
          type: 'error',
          text: err instanceof Error ? err.message : 'Undo failed. Try again.',
        });
      }
    } finally {
      setConfirmUndoTarget(null);
      setPendingKeys((p) => {
        const next = { ...p };
        delete next[key];
        return next;
      });
    }
  }

  async function handleAddWalkIn(e: FormEvent) {
    e.preventDefault();
    if (!walkInName.trim()) return;
    setSavingWalkIn(true);
    setNotice(null);
    clearSyncNotice();

    const normalizedId = showWalkInStudentId
      ? normalizeStudentNumber(walkInStudentNumber)
      : '';
    const trimmedEmail = showWalkInEmail ? walkInEmail.trim() : '';
    const trimmedPhone = showWalkInPhone ? walkInPhone.trim() : '';

    if (connectionStatus === 'offline' || navigator.onLine === false) {
      try {
        await queueWalkIn({
          name: walkInName.trim(),
          studentNumber: normalizedId || undefined,
          foodPreference: showWalkInFood ? walkInFood.trim() || undefined : undefined,
          gender: showWalkInGender ? walkInGender.trim() || undefined : undefined,
          email: trimmedEmail || undefined,
          phone: trimmedPhone || undefined,
        });
        setToast({ message: `Queued walk-in offline: ${walkInName.trim()}` });
        setWalkInName('');
        setWalkInStudentNumber('');
        setWalkInFood('');
        setWalkInGender('');
        setWalkInEmail('');
        setWalkInPhone('');
        setQuery('');
        setShowWalkIn(false);
      } finally {
        setSavingWalkIn(false);
      }
      return;
    }

    try {
      const client = getDataClient();
      const idToken = await getIdToken();
      const res = await client.mutations.addWalkIn(
        {
          eventId,
          name: walkInName.trim(),
          studentNumber: normalizedId || undefined,
          foodPreference: showWalkInFood ? walkInFood.trim() || undefined : undefined,
          gender: showWalkInGender ? walkInGender.trim() || undefined : undefined,
        },
        { authMode: 'userPool', authToken: idToken }
      );

      if (res.errors && res.errors.length > 0) {
        setNotice({
          type: 'error',
          text: res.errors[0].message || 'Could not add walk-in.',
        });
        return;
      }

      if (res.data) {
        if (trimmedEmail || trimmedPhone) {
          try {
            await client.mutations.saveWalkInContact(
              {
                eventId: res.data.eventId,
                studentNumber: res.data.studentNumber,
                email: trimmedEmail || undefined,
                phone: trimmedPhone || undefined,
              },
              { authMode: 'userPool' }
            );
          } catch {
            // Non-fatal: attendee is already checked in
          }
        }
        const created: AttendeeRecord = {
          eventId: res.data.eventId,
          studentNumber: res.data.studentNumber,
          name: res.data.name,
          gender: res.data.gender ?? '',
          rsvp: res.data.rsvp ?? 'No reply',
          rsvpOriginal: res.data.rsvpOriginal ?? '',
          foodPreference: res.data.foodPreference ?? '',
          present: Boolean(res.data.present),
          checkedInAt: res.data.checkedInAt ?? null,
          checkedInBy: res.data.checkedInBy ?? null,
          walkIn: Boolean(res.data.walkIn),
        };
        onServerRecord(created);
        setToast({ message: `Walk-in checked in: ${created.name}` });
        setWalkInName('');
        setWalkInStudentNumber('');
        setWalkInFood('');
        setWalkInGender('');
        setWalkInEmail('');
        setWalkInPhone('');
        setQuery('');
        setShowWalkIn(false);
      }
    } catch (err) {
      if (isLikelyNetworkError(err)) {
        await queueWalkIn({
          name: walkInName.trim(),
          studentNumber: normalizedId || undefined,
          foodPreference: showWalkInFood ? walkInFood.trim() || undefined : undefined,
          gender: showWalkInGender ? walkInGender.trim() || undefined : undefined,
          email: trimmedEmail || undefined,
          phone: trimmedPhone || undefined,
        });
        setToast({ message: `Offline — queued walk-in: ${walkInName.trim()}` });
        setWalkInName('');
        setWalkInStudentNumber('');
        setWalkInFood('');
        setWalkInGender('');
        setWalkInEmail('');
        setWalkInPhone('');
        setQuery('');
        setShowWalkIn(false);
      } else {
        setNotice({
          type: 'error',
          text: err instanceof Error ? err.message : 'Could not add walk-in.',
        });
      }
    } finally {
      setSavingWalkIn(false);
    }
  }

  return (
    <div className="checkin-desk-grid">
      <div className="checkin-primary-col">
        {error && (
          <div className="banner banner-error" role="alert" style={{ marginBottom: 0 }}>
            {error}
          </div>
        )}

        {(notice || syncNotice) && (
          <div
            className={`banner ${
              (notice ?? syncNotice)!.type === 'ok'
                ? 'banner-ok'
                : (notice ?? syncNotice)!.type === 'warn'
                  ? 'banner-warn'
                  : 'banner-error'
            }`}
            role="status"
            style={{ marginBottom: 0 }}
          >
            {(notice ?? syncNotice)!.text}
          </div>
        )}

        {queuedActions.length > 0 && (
          <div className="queue-bar" role="status" aria-live="polite">
            <span>
              <strong>
                {queuedActions.length} queued offline
              </strong>{' '}
              — waiting for server confirmation
            </span>
            <button
              type="button"
              className="btn-quiet"
              style={{ minHeight: '36px', padding: '0 12px' }}
              disabled={syncing || connectionStatus === 'offline'}
              onClick={() => void syncNow()}
            >
              {syncing ? 'Syncing...' : 'Sync now'}
            </button>
          </div>
        )}

        {drilldownFilter && (
          <div className="active-filter-bar" style={{ marginBottom: 0 }}>
            <span>
              Filter: <strong>{drilldownFilter.label}</strong>
            </span>
            <button type="button" onClick={onClearDrilldown}>
              Clear filter
            </button>
          </div>
        )}

        <section className="desk-controls-card" aria-label="Check-in controls">
          {checkpoints.length > 0 && (
            <div
              className="checkpoint-bar"
              role="tablist"
              aria-label="Session checkpoint"
            >
              <button
                type="button"
                role="tab"
                className="checkpoint-btn"
                aria-selected={effectiveCheckpoint === REGISTRATION_CHECKPOINT}
                onClick={() => setActiveCheckpoint(REGISTRATION_CHECKPOINT)}
              >
                Registration
              </button>
              {checkpoints.map((cp) => (
                <button
                  key={cp}
                  type="button"
                  role="tab"
                  className="checkpoint-btn"
                  aria-selected={effectiveCheckpoint === cp}
                  onClick={() => setActiveCheckpoint(cp)}
                >
                  {cp}
                </button>
              ))}
            </div>
          )}

          <div className="progress-header">
            <div className="progress-figures">
              <span className="progress-ratio">
                {animatedPresent}
                <span className="progress-ratio-sep">/</span>
                {counts.all}
              </span>
              <span className="progress-pct">
                {animatedPct}%{' '}
                {effectiveCheckpoint === REGISTRATION_CHECKPOINT
                  ? 'present'
                  : effectiveCheckpoint.toLowerCase()}
              </span>
            </div>
            <div className="progress-actions">
              <button
                type="button"
                className="btn-quiet"
                style={{ minHeight: '38px', padding: '0 12px' }}
                onClick={() => setShowScanner(true)}
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                  <path
                    d="M4 7V5a1 1 0 0 1 1-1h2M17 4h2a1 1 0 0 1 1 1v2M20 17v2a1 1 0 0 1-1 1h-2M7 20H5a1 1 0 0 1-1-1v-2M7 12h10"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                  />
                </svg>
                <span>Scan</span>
              </button>
              <button
                type="button"
                className="btn-quiet"
                style={{ minHeight: '38px', padding: '0 12px' }}
                onClick={() =>
                  showWalkIn ? setShowWalkIn(false) : openWalkInWithPrefill()
                }
                aria-expanded={showWalkIn}
              >
                {showWalkIn ? 'Close walk-in' : 'Walk-in'}
              </button>
            </div>
          </div>

          <div
            className="progress-track"
            role="progressbar"
            aria-valuenow={counts.present}
            aria-valuemin={0}
            aria-valuemax={counts.all}
            aria-label="Attendance progress"
          >
            <div
              className="progress-fill"
              style={{ '--progress': counts.progressRatio } as CSSProperties}
            />
          </div>

          <div className="controls-bar">
            <div className="search-wrap">
              <span className="search-icon" aria-hidden="true">
                <svg width="16" height="16" viewBox="0 0 20 20" fill="none">
                  <circle cx="9" cy="9" r="6" stroke="currentColor" strokeWidth="1.5" />
                  <path
                    d="M13.5 13.5L17.5 17.5"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                  />
                </svg>
              </span>
              <input
                id="attendee-search"
                type="search"
                className={query ? 'has-value' : undefined}
                aria-label="Search name or student number"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Name or student no."
                autoComplete="off"
              />
              {query && (
                <button
                  type="button"
                  className="search-clear"
                  onClick={() => setQuery('')}
                >
                  Clear
                </button>
              )}
            </div>

            <div className="segmented" role="group" aria-label="Attendance filter">
              <button
                type="button"
                aria-pressed={presenceFilter === 'all'}
                onClick={() => setPresenceFilter('all')}
              >
                All {counts.all}
              </button>
              <button
                type="button"
                aria-pressed={presenceFilter === 'not_arrived'}
                onClick={() => setPresenceFilter('not_arrived')}
              >
                Not arrived {counts.notArrived}
              </button>
              <button
                type="button"
                aria-pressed={presenceFilter === 'present'}
                onClick={() => setPresenceFilter('present')}
              >
                Present {counts.present}
              </button>
            </div>
          </div>
        </section>

        {showWalkIn && (
          <section className="section" style={{ marginBottom: 0 }}>
            <h2>Add walk-in</h2>
            <form onSubmit={handleAddWalkIn} className="stack">
              <div className="field" style={{ marginBottom: 0 }}>
                <label htmlFor="walkin-name">Full name (required)</label>
                <input
                  id="walkin-name"
                  type="text"
                  required
                  value={walkInName}
                  onChange={(e) => setWalkInName(e.target.value)}
                />
              </div>

              {showWalkInStudentId && (
                <div className="field" style={{ marginBottom: 0 }}>
                  <label htmlFor="walkin-id">Student number (optional)</label>
                  <input
                    id="walkin-id"
                    type="text"
                    value={walkInStudentNumber}
                    onChange={(e) => setWalkInStudentNumber(e.target.value)}
                    placeholder="Generated if left blank"
                  />
                </div>
              )}

              {showWalkInEmail && (
                <div className="field" style={{ marginBottom: 0 }}>
                  <label htmlFor="walkin-email">Email (optional)</label>
                  <input
                    id="walkin-email"
                    type="email"
                    value={walkInEmail}
                    onChange={(e) => setWalkInEmail(e.target.value)}
                    placeholder="student@uni.edu"
                  />
                </div>
              )}

              {showWalkInPhone && (
                <div className="field" style={{ marginBottom: 0 }}>
                  <label htmlFor="walkin-phone">Phone number (optional)</label>
                  <input
                    id="walkin-phone"
                    type="text"
                    inputMode="tel"
                    value={walkInPhone}
                    onChange={(e) => setWalkInPhone(e.target.value)}
                    placeholder="+94 77 123 4567"
                  />
                </div>
              )}

              {showWalkInFood && (
                <div className="field" style={{ marginBottom: 0 }}>
                  <label htmlFor="walkin-food">Food preference (optional)</label>
                  <input
                    id="walkin-food"
                    type="text"
                    value={walkInFood}
                    onChange={(e) => setWalkInFood(e.target.value)}
                    placeholder="Vegetarian, Non-vegetarian, Vegan"
                  />
                </div>
              )}

              {showWalkInGender && (
                <div className="field" style={{ marginBottom: 0 }}>
                  <label htmlFor="walkin-gender">Gender (optional)</label>
                  <input
                    id="walkin-gender"
                    type="text"
                    value={walkInGender}
                    onChange={(e) => setWalkInGender(e.target.value)}
                  />
                </div>
              )}

              <div className="row">
                <button
                  type="submit"
                  className="btn-present"
                  disabled={savingWalkIn || !walkInName.trim()}
                >
                  {savingWalkIn ? 'Saving...' : 'Save and check in'}
                </button>
                <button type="button" onClick={() => setShowWalkIn(false)}>
                  Cancel
                </button>
              </div>
            </form>
          </section>
        )}

        {loading ? (
          <div className="empty-state">
            <p className="empty-state-title">Loading attendees...</p>
          </div>
        ) : attendees.length === 0 ? (
          <div className="empty-state">
            <p className="empty-state-title">No attendees imported yet</p>
            <p className="empty-state-body">
              {isAdmin
                ? 'Import a registration sheet in Admin, or add a walk-in right now.'
                : 'Ask your event admin to import the list, or add a walk-in below.'}
            </p>
            <div className="row">
              {isAdmin && onGoToImport && (
                <button
                  type="button"
                  className="btn-primary"
                  onClick={onGoToImport}
                >
                  Import attendees
                </button>
              )}
              <button type="button" onClick={() => openWalkInWithPrefill()}>
                Add walk-in
              </button>
            </div>
          </div>
        ) : filtered.length === 0 ? (
          <div className="empty-state">
            <p className="empty-state-title">
              {query.trim()
                ? `No attendee matches "${query.trim()}"`
                : 'No attendees in this view'}
            </p>
            <p className="empty-state-body">
              {query.trim()
                ? 'Check the spelling or add them as a walk-in.'
                : 'Switch the filter above to see the full list.'}
            </p>
            <div className="row">
              {query.trim() && (
                <button
                  type="button"
                  className="btn-present"
                  onClick={() => openWalkInWithPrefill(query)}
                >
                  Add &ldquo;{query.trim()}&rdquo; as walk-in
                </button>
              )}
              {(presenceFilter !== 'all' || drilldownFilter) && (
                <button
                  type="button"
                  onClick={() => {
                    setPresenceFilter('all');
                    onClearDrilldown();
                  }}
                >
                  Show all attendees
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="attendee-list" role="list" aria-label="Attendees">
            {filtered.map((att) => {
              const isSaving = Boolean(pendingKeys[att.studentNumber]);
              const isRegMode = effectiveCheckpoint === REGISTRATION_CHECKPOINT;
              const cpMark = isRegMode
                ? undefined
                : activeCheckpointMarkMap.get(att.studentNumber);
              const isMarked = isRegMode ? att.present : Boolean(cpMark?.marked);
              const queuedAction = isRegMode
                ? queuedByStudent.get(att.studentNumber)
                : undefined;
              const isImportedAttendance =
                isRegMode && att.present && att.checkedInBy === 'Imported';
              const dietDotClass = getDietDotClass(att.foodPreference);

              return (
                <div
                  key={att.studentNumber}
                  role="listitem"
                  className={`attendee-row${isMarked ? ' is-present' : ''}${queuedAction ? ' is-queued' : ''}`}
                >
                  <div className="attendee-left">
                    <div className="attendee-avatar" aria-hidden="true">
                      {getInitials(att.name)}
                    </div>

                    <div className="attendee-main">
                      <div className="attendee-name">
                        <span>{att.name}</span>
                        {att.walkIn && <span className="attendee-tag">Walk-in</span>}
                      </div>

                      <div className="attendee-meta">
                        <span className="attendee-id">{att.studentNumber}</span>
                        {att.foodPreference && (
                          <span className="diet-meta">
                            <span
                              className={`diet-dot${dietDotClass ? ` ${dietDotClass}` : ''}`}
                              aria-hidden="true"
                            />
                            <span>{att.foodPreference}</span>
                          </span>
                        )}
                      </div>

                      {queuedAction ? (
                        <div className="attendee-status is-queued">
                          <span>
                            {queuedAction.type === 'check_in'
                              ? 'Queued offline · check-in pending sync'
                              : 'Queued offline · undo pending sync'}
                          </span>
                        </div>
                      ) : isMarked ? (
                        <div className="attendee-status">
                          <span>
                            {!isRegMode
                              ? `${effectiveCheckpoint}${
                                  cpMark?.markedAt
                                    ? ` · ${formatCheckInTime(cpMark.markedAt)}`
                                    : ''
                                }${cpMark?.markedBy ? ` · ${cpMark.markedBy}` : ''}`
                              : isImportedAttendance
                                ? 'Marked in sheet'
                                : `Present${
                                    att.checkedInAt
                                      ? ` · ${formatCheckInTime(att.checkedInAt)}`
                                      : ''
                                  }${att.checkedInBy ? ` · ${att.checkedInBy}` : ''}`}
                          </span>
                        </div>
                      ) : null}
                    </div>
                  </div>

                  <div className="attendee-actions">
                    {queuedAction ? (
                      <button
                        type="button"
                        className="btn-quiet"
                        onClick={() => void cancelQueuedAction(queuedAction.id)}
                      >
                        Cancel
                      </button>
                    ) : !isMarked ? (
                      <button
                        type="button"
                        className="btn-present checkin-action-btn"
                        disabled={isSaving}
                        onClick={() => void handleCheckIn(att)}
                      >
                        {isSaving
                          ? 'Saving...'
                          : isRegMode
                            ? 'Check in'
                            : `Mark`}
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="btn-quiet"
                        disabled={isSaving}
                        onClick={() =>
                          isRegMode
                            ? requestUndo(att)
                            : void handleUnmarkCheckpoint(
                                att,
                                effectiveCheckpoint
                              )
                        }
                      >
                        {isSaving ? 'Saving...' : 'Undo'}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Desktop right rail: Live overview + Meal counts */}
      <aside className="checkin-rail" aria-label="Live event overview">
        <section className="rail-card">
          <div className="rail-card-header">
            <h2 className="rail-card-title">Live overview</h2>
          </div>

          <div className="kpi-pair">
            <div className="kpi-tile">
              <span className="kpi-tile-label">Present</span>
              <span className="kpi-tile-value is-present">{animatedPresent}</span>
              <span className="kpi-tile-sub">
                {animatedPct}% of {counts.all} total
              </span>
            </div>

            <div className="kpi-tile">
              <span className="kpi-tile-label">Not arrived</span>
              <span className="kpi-tile-value">{animatedNotArrived}</span>
              <span className="kpi-tile-sub">{counts.remainingPct}% remaining</span>
            </div>
          </div>

          <div className="rail-meta-list">
            <div className="rail-meta-row">
              <span>Registered from sheet</span>
              <span className="rail-meta-value">{counts.registered}</span>
            </div>
            <div className="rail-meta-row">
              <span>Walk-ins added at desk</span>
              <span className="rail-meta-value">{counts.walkIns}</span>
            </div>
          </div>
        </section>

        {counts.mealRows.length > 0 && (
          <section className="rail-card">
            <div className="rail-card-header">
              <h2 className="rail-card-title">Meal counts</h2>
              <span className="rail-card-sub">Present / total</span>
            </div>

            <div className="meal-list">
              {counts.mealRows.map((meal, index) => {
                const ratio = meal.total > 0 ? meal.present / meal.total : 0;
                return (
                  <div key={meal.label} className="meal-row">
                    <div className="meal-row-top">
                      <span className="meal-row-label">{meal.label}</span>
                      <span className="meal-row-count">
                        {meal.present} <span>/ {meal.total}</span>
                      </span>
                    </div>
                    <div className="meal-bar-track" aria-hidden="true">
                      <div
                        className={`meal-bar-fill${index === 0 ? ' is-lead' : ''}`}
                        style={{ '--progress': ratio } as CSSProperties}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        )}
      </aside>

      {showScanner && (
        <Suspense fallback={null}>
          <ScanDialog
            attendees={attendees}
            onCheckIn={handleCheckIn}
            onSearchWithQuery={(q) => setQuery(q)}
            onAddWalkIn={(studentNum) => openWalkInWithPrefill(studentNum)}
            onClose={() => setShowScanner(false)}
          />
        </Suspense>
      )}

      {toast && (
        <Toast
          message={toast.message}
          actionLabel={toast.attendee ? 'Undo' : undefined}
          onAction={
            toast.attendee ? () => requestUndo(toast.attendee!) : undefined
          }
          onDismiss={dismissToast}
        />
      )}

      {confirmUndoTarget && (
        <ConfirmDialog
          title="Undo another volunteer's check-in?"
          body={`${confirmUndoTarget.name} was checked in by ${
            confirmUndoTarget.checkedInBy
          }${
            confirmUndoTarget.checkedInAt
              ? ` at ${formatCheckInTime(confirmUndoTarget.checkedInAt)}`
              : ''
          }. Are you sure you want to mark them not arrived?`}
          confirmLabel="Undo check-in"
          cancelLabel="Keep present"
          destructive
          busy={Boolean(pendingKeys[confirmUndoTarget.studentNumber])}
          onConfirm={() => void executeUndo(confirmUndoTarget)}
          onCancel={() => setConfirmUndoTarget(null)}
        />
      )}
    </div>
  );
}
