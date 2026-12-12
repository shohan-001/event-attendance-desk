import { useCallback, useMemo, useState, type FormEvent } from 'react';
import { getDataClient, getIdToken } from '../lib/amplify';
import { normalizeStudentNumber } from '../lib/normalize';
import { ConfirmDialog } from './ConfirmDialog';
import { Toast } from './Toast';
import type {
  ActiveDrilldownFilter,
  AttendeeRecord,
  PresenceFilter,
} from '../types/models';

interface CheckInScreenProps {
  eventId: string;
  volunteerName: string;
  isAdmin?: boolean;
  attendees: AttendeeRecord[];
  loading: boolean;
  error: string | null;
  drilldownFilter: ActiveDrilldownFilter | null;
  onClearDrilldown: () => void;
  onServerRecord: (record: AttendeeRecord) => void;
  onRefetch: () => Promise<void>;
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

export function CheckInScreen({
  eventId,
  volunteerName,
  isAdmin = false,
  attendees,
  loading,
  error,
  drilldownFilter,
  onClearDrilldown,
  onServerRecord,
  onRefetch,
  onGoToImport,
}: CheckInScreenProps) {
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

  // Walk-in form state
  const [showWalkIn, setShowWalkIn] = useState(false);
  const [walkInName, setWalkInName] = useState('');
  const [walkInStudentNumber, setWalkInStudentNumber] = useState('');
  const [walkInFood, setWalkInFood] = useState('');
  const [walkInGender, setWalkInGender] = useState('');
  const [savingWalkIn, setSavingWalkIn] = useState(false);

  const counts = useMemo(() => {
    let present = 0;
    for (const a of attendees) {
      if (a.present) present += 1;
    }
    return {
      all: attendees.length,
      present,
      notArrived: attendees.length - present,
      pct: attendees.length > 0 ? Math.round((present / attendees.length) * 100) : 0,
    };
  }, [attendees]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return attendees.filter((a) => {
      if (presenceFilter === 'present' && !a.present) return false;
      if (presenceFilter === 'not_arrived' && a.present) return false;
      if (drilldownFilter && !drilldownFilter.predicate(a)) return false;
      if (q) {
        const nameMatch = a.name.toLowerCase().includes(q);
        const idMatch = a.studentNumber.toLowerCase().includes(q);
        if (!nameMatch && !idMatch) return false;
      }
      return true;
    });
  }, [attendees, query, presenceFilter, drilldownFilter]);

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

  async function handleCheckIn(attendee: AttendeeRecord) {
    const key = attendee.studentNumber;
    setPendingKeys((p) => ({ ...p, [key]: true }));
    setNotice(null);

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
        } else {
          setNotice({ type: 'error', text: msg });
        }
        return;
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
        setToast({
          message: `Checked in ${updated.name}`,
          attendee: updated,
        });
      }
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Check-in failed. Check your connection and try again.',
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
    setToast(null);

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
      setNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Undo failed. Try again.',
      });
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

    try {
      const client = getDataClient();
      const idToken = await getIdToken();
      const normalizedId = normalizeStudentNumber(walkInStudentNumber);
      const res = await client.mutations.addWalkIn(
        {
          eventId,
          name: walkInName.trim(),
          studentNumber: normalizedId || undefined,
          foodPreference: walkInFood.trim() || undefined,
          gender: walkInGender.trim() || undefined,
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
        setQuery('');
        setShowWalkIn(false);
      }
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Could not add walk-in.',
      });
    } finally {
      setSavingWalkIn(false);
    }
  }

  return (
    <div>
      {error && (
        <div className="banner banner-error" role="alert">
          {error}
        </div>
      )}

      {notice && (
        <div
          className={`banner ${
            notice.type === 'ok'
              ? 'banner-ok'
              : notice.type === 'warn'
                ? 'banner-warn'
                : 'banner-error'
          }`}
          role="status"
        >
          {notice.text}
        </div>
      )}

      {drilldownFilter && (
        <div className="active-filter-bar">
          <span>
            Filter: <strong>{drilldownFilter.label}</strong>
          </span>
          <button type="button" onClick={onClearDrilldown}>
            Clear filter
          </button>
        </div>
      )}

      <div className="checkin-sticky">
        <div className="progress-header">
          <span className="progress-text">
            {counts.present} of {counts.all} present
          </span>
          <button
            type="button"
            className="btn-quiet"
            style={{ minHeight: '36px', padding: '0 12px' }}
            onClick={() =>
              showWalkIn ? setShowWalkIn(false) : openWalkInWithPrefill()
            }
            aria-expanded={showWalkIn}
          >
            {showWalkIn ? 'Close walk-in' : 'Add walk-in'}
          </button>
        </div>

        <div
          className="progress-track"
          role="progressbar"
          aria-valuenow={counts.present}
          aria-valuemin={0}
          aria-valuemax={counts.all}
          aria-label="Attendance progress"
        >
          <div className="progress-fill" style={{ width: `${counts.pct}%` }} />
        </div>

        <div className="search-wrap">
          <span className="search-icon" aria-hidden="true">
            <svg width="18" height="18" viewBox="0 0 20 20" fill="none">
              <circle cx="9" cy="9" r="6" stroke="currentColor" strokeWidth="1.75" />
              <path
                d="M13.5 13.5L17.5 17.5"
                stroke="currentColor"
                strokeWidth="1.75"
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
            All ({counts.all})
          </button>
          <button
            type="button"
            aria-pressed={presenceFilter === 'not_arrived'}
            onClick={() => setPresenceFilter('not_arrived')}
          >
            Not arrived ({counts.notArrived})
          </button>
          <button
            type="button"
            aria-pressed={presenceFilter === 'present'}
            onClick={() => setPresenceFilter('present')}
          >
            Present ({counts.present})
          </button>
        </div>
      </div>

      {showWalkIn && (
        <section className="section">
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

            <div className="field" style={{ marginBottom: 0 }}>
              <label htmlFor="walkin-food">Food preference (optional)</label>
              <input
                id="walkin-food"
                type="text"
                value={walkInFood}
                onChange={(e) => setWalkInFood(e.target.value)}
                placeholder="Vegetarian, Non-Vegetarian, Vegan"
              />
            </div>

            <div className="field" style={{ marginBottom: 0 }}>
              <label htmlFor="walkin-gender">Gender (optional)</label>
              <input
                id="walkin-gender"
                type="text"
                value={walkInGender}
                onChange={(e) => setWalkInGender(e.target.value)}
              />
            </div>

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
            const isImportedAttendance =
              att.present && att.checkedInBy === 'Imported';

            return (
              <div
                key={att.studentNumber}
                role="listitem"
                className={`attendee-row${att.present ? ' is-present' : ''}`}
              >
                <div className="attendee-main">
                  <div className="attendee-name">
                    {att.name}
                    {att.walkIn && <span className="attendee-tag">Walk-in</span>}
                  </div>
                  <div className="attendee-meta">
                    <span>{att.studentNumber}</span>
                    {att.foodPreference && <span>{att.foodPreference}</span>}
                  </div>
                  {att.present && (
                    <div className="attendee-status">
                      <svg
                        width="14"
                        height="14"
                        viewBox="0 0 16 16"
                        fill="none"
                        aria-hidden="true"
                      >
                        <path
                          d="M3 8.5L6.5 12L13 4.5"
                          stroke="currentColor"
                          strokeWidth="2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </svg>
                      <span>
                        {isImportedAttendance
                          ? 'Marked in sheet'
                          : `Present${
                              att.checkedInAt
                                ? ` · ${formatCheckInTime(att.checkedInAt)}`
                                : ''
                            }${att.checkedInBy ? ` · ${att.checkedInBy}` : ''}`}
                      </span>
                    </div>
                  )}
                </div>

                <div className="attendee-actions">
                  {!att.present ? (
                    <button
                      type="button"
                      className="btn-present checkin-action-btn"
                      disabled={isSaving}
                      onClick={() => void handleCheckIn(att)}
                    >
                      {isSaving ? 'Saving...' : 'Check in'}
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="btn-quiet"
                      disabled={isSaving}
                      onClick={() => requestUndo(att)}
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
